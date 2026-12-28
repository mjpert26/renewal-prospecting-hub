import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SESSION_SECRET = "s".repeat(40);
process.env.KV_REST_API_URL = "https://redis.test";
process.env.KV_REST_API_TOKEN = "t";
process.env.MANAGER_EMAILS = "boss@example.com";
process.env.SCORECARD_KEY = "k".repeat(32);
process.env.SCORECARD_VIEWERS = "viewer@x.com";

// Minimal Redis REST stand-in: strings and lists.
const strings = new Map(), lists = new Map();
const profiles = { "005ADMIN0000001": "System Administrator", "005Vy00000TFdMv": "Renewals Rep" };
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith("https://sf.test/")) {
    const id = (decodeURIComponent(String(url)).match(/Id = '(\w+)'/) || [])[1];
    const records = profiles[id] ? [{ Profile: { Name: profiles[id] } }] : [];
    return new Response(JSON.stringify({ totalSize: records.length, done: true, records }));
  }
  const [cmd, key, ...a] = JSON.parse(opts.body);
  let result = null;
  if (cmd === "SET") { strings.set(key, a[0]); result = "OK"; }
  if (cmd === "GET") result = strings.get(key) ?? null;
  if (cmd === "LPUSH") { const l = lists.get(key) || []; l.unshift(a[0]); lists.set(key, l); result = l.length; }
  if (cmd === "LTRIM") { lists.set(key, (lists.get(key) || []).slice(+a[0], +a[1] + 1)); result = "OK"; }
  if (cmd === "LRANGE") result = (lists.get(key) || []).slice(+a[0], +a[1] + 1);
  return new Response(JSON.stringify({ result }));
};

const { seal } = await import("../lib/session.js");
const handler = (await import("../api/scorecards.js")).default;

function call(method, { headers = {}, body, query = {}, session } = {}) {
  return new Promise((resolve) => {
    const req = { method, headers: { ...headers }, body, query };
    if (session) req.headers.cookie = "rph_session=" + seal({ inst: "https://sf.test", at: "x", ...session, exp: Date.now() + 60000 });
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, json(o) { resolve({ status: this.statusCode, body: o }); } };
    handler(req, res);
  });
}

const card = (rep, repId, email, role = "Closer") => ({ rep, repId, email, role, text: "t", blocks: [{ type: "header", text: { type: "plain_text", text: rep } }], stats: { rank: 1, total: 2, leads: 3, subs: 2, funded: 1, comm: 500 } });

test("rejects posts without the right key", async () => {
  assert.equal((await call("POST", { body: { cards: [card("A", "005A00000000001", "a@x.com")] } })).status, 401);
  assert.equal((await call("POST", { headers: { "x-scorecard-key": "wrong" }, body: { cards: [card("A", "005A00000000001", "a@x.com")] } })).status, 401);
});

test("stores a run and filters by viewer", async () => {
  const r = await call("POST", { headers: { "x-scorecard-key": "k".repeat(32) }, body: { eod: false, cards: [card("Nicole Rice", "005Vy00000TFdMvIAL", "nicole@x.com"), card("Vito Ricca", "005Hp00000jGsUpIAK", "vito@x.com")] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.stored, 2);

  const rep = await call("GET", { session: { uid: "005Vy00000TFdMv", email: "nicole@x.com" } });
  assert.equal(rep.body.manager, false);
  assert.deepEqual(rep.body.run.cards.map((c) => c.rep), ["Nicole Rice"]);

  const byEmail = await call("GET", { session: { uid: "005000000000999", email: "VITO@x.com" } });
  assert.deepEqual(byEmail.body.run.cards.map((c) => c.rep), ["Vito Ricca"]);

  const other = await call("GET", { session: { uid: "005000000000888", email: "nobody@x.com" } });
  assert.equal(other.body.run.cards.length, 0);

  const boss = await call("GET", { session: { uid: "005000000000777", email: "boss@example.com" } });
  assert.equal(boss.body.manager, false);
  assert.equal(boss.body.run.cards.length, 0);

  const admin = await call("GET", { session: { uid: "005ADMIN0000001", email: "admin@x.com" } });
  assert.equal(admin.body.manager, true);
  assert.equal(admin.body.run.cards.length, 2);

  const listed = await call("GET", { session: { uid: "005000000000666", email: "Viewer@x.com" } });
  assert.equal(listed.body.manager, true);
  assert.equal(listed.body.run.cards.length, 2);

  assert.equal((await call("GET", {})).status, 401);
});
