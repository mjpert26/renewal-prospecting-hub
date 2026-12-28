// Rep scorecards.
//   POST (from the n8n "Marketing Renewal Rep Scorecards (Slack)" workflow): stores one run of
//        scorecards. Authenticated with the X-Scorecard-Key header, which must equal SCORECARD_KEY.
//   GET  (signed-in users): returns the list of runs and one run's scorecards. Users receive only
//        their own scorecard, except scorecard viewers, who receive everyone's: Salesforce users on
//        the System Administrator profile and the emails listed in SCORECARD_VIEWERS.
import crypto from "node:crypto";
import { getSession, canonicalId } from "../lib/session.js";
import { kv, AccessError } from "../lib/store.js";
import { query } from "../lib/salesforce.js";

const RUNS = "sc:runs";
const KEEP_RUNS = 60;           // about six weeks of morning and end-of-day runs
const RUN_TTL = 60 * 60 * 24 * 60; // 60 days
const MAX_BYTES = 900 * 1024;
const RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

function keyOk(given) {
  const want = process.env.SCORECARD_KEY || "";
  if (want.length < 24 || typeof given !== "string") return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

function cleanCard(c) {
  if (!c || typeof c !== "object" || typeof c.rep !== "string") return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const st = c.stats || {};
  return {
    rep: String(c.rep).slice(0, 120),
    role: c.role === "Opener" ? "Opener" : "Closer",
    repId: canonicalId(c.repId || ""),
    email: String(c.email || "").toLowerCase().slice(0, 200),
    text: String(c.text || "").slice(0, 2000),
    blocks: Array.isArray(c.blocks) ? c.blocks.slice(0, 50) : [],
    stats: { rank: num(st.rank), total: num(st.total), leads: num(st.leads), subs: num(st.subs), funded: num(st.funded), comm: num(st.comm) },
  };
}

async function receive(req, res) {
  if (!keyOk(req.headers["x-scorecard-key"])) {
    res.statusCode = 401;
    return res.json({ error: "Invalid scorecard key." });
  }
  const body = req.body || {};
  const cards = (Array.isArray(body.cards) ? body.cards : []).map(cleanCard).filter(Boolean);
  if (!cards.length) {
    res.statusCode = 400;
    return res.json({ error: "No scorecards in request." });
  }
  const runAt = new Date().toISOString();
  const run = { runAt, eod: !!body.eod, label: String(body.label || "").slice(0, 120), cards };
  const json = JSON.stringify(run);
  if (json.length > MAX_BYTES) {
    res.statusCode = 413;
    return res.json({ error: "Scorecard run too large." });
  }
  await kv(["SET", "sc:run:" + runAt, json, "EX", String(RUN_TTL)]);
  await kv(["LPUSH", RUNS, runAt]);
  await kv(["LTRIM", RUNS, "0", String(KEEP_RUNS - 1)]);
  res.json({ ok: true, runAt, stored: cards.length });
}

const ADMIN_PROFILES = ["system administrator"];

// True when the user may see every rep's scorecard. The profile is read live from Salesforce with
// the user's own token, so a profile change takes effect on the next visit.
async function isScorecardViewer(s, res) {
  const listed = (process.env.SCORECARD_VIEWERS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (s.email && listed.includes(String(s.email).toLowerCase())) return true;
  if (!/^[a-zA-Z0-9]{15}$/.test(s.uid || "")) return false;
  try {
    const out = await query(s, `SELECT Profile.Name FROM User WHERE Id = '${s.uid}' LIMIT 1`, 1, res);
    const name = out.records && out.records[0] && out.records[0].Profile && out.records[0].Profile.Name;
    return !!name && ADMIN_PROFILES.includes(String(name).toLowerCase());
  } catch {
    return false;
  }
}

async function read(req, res) {
  const s = getSession(req);
  if (!s) {
    res.statusCode = 401;
    return res.json({ code: "needs_reauth" });
  }
  const viewer = await isScorecardViewer(s, res);
  const runs = (await kv(["LRANGE", RUNS, "0", String(KEEP_RUNS - 1)])) || [];
  const wanted = req.query.run && RUN_ID.test(req.query.run) ? req.query.run : runs[0];
  let run = null;
  if (wanted && runs.includes(wanted)) {
    const raw = await kv(["GET", "sc:run:" + wanted]);
    if (raw) run = JSON.parse(raw);
  }
  if (run && !viewer) {
    const me = canonicalId(s.uid), email = String(s.email || "").toLowerCase();
    run.cards = run.cards.filter((c) => (c.repId && c.repId === me) || (email && c.email === email));
  }
  res.json({ manager: viewer, runs, run });
}

export default async function handler(req, res) {
  try {
    if (req.method === "POST") return await receive(req, res);
    if (req.method === "GET") return await read(req, res);
    res.statusCode = 405;
    res.json({ error: "Method not allowed" });
  } catch (e) {
    if (e instanceof AccessError) {
      res.statusCode = e.status;
      return res.json({ error: e.message });
    }
    console.error("scorecards error", e);
    res.statusCode = 500;
    res.json({ error: "Scorecard storage error" });
  }
}
