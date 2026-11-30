// Direct Salesforce REST API access using the signed-in user's own OAuth token,
// so Salesforce sharing rules and field-level security apply to every query.
import { setSession } from "./session.js";

export const API_VERSION = process.env.SF_API_VERSION || "v62.0";
export const LOGIN_URL = () => (process.env.SF_LOGIN_URL || "https://login.salesforce.com").replace(/\/$/, "");

export class SfError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function refreshToken(session) {
  if (!session.rt) return null;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: session.rt,
    client_id: process.env.SF_CLIENT_ID,
    client_secret: process.env.SF_CLIENT_SECRET,
  });
  const r = await fetch(`${LOGIN_URL()}/services/oauth2/token`, { method: "POST", body });
  if (!r.ok) return null;
  const j = await r.json();
  return { ...session, at: j.access_token, inst: j.instance_url || session.inst };
}

function stripAttributes(v) {
  if (Array.isArray(v)) return v.map(stripAttributes);
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, val] of Object.entries(v)) if (k !== "attributes") out[k] = stripAttributes(val);
    return out;
  }
  return v;
}

async function sfGet(session, path, headers) {
  return fetch(session.inst + path, { headers: { Authorization: `Bearer ${session.at}`, Accept: "application/json", ...(headers || {}) } });
}

const NEXT_PATH = /^\/services\/data\/v\d+\.\d+\/query\/[A-Za-z0-9-]+$/;

// Runs a read-only SOQL query.
//   Default:      follows pagination until `limit` records are collected.
//   opts.cursor:  returns whole Salesforce batches (sized to `limit`) plus `next`, Salesforce's query
//                 locator for the following batch. Fetching the locator continues the same query
//                 without running it again, which is much faster than re-querying.
//   opts.next:    continues a query from a locator returned earlier.
// Returns { records, next, ms }. `ms` is the time spent waiting on Salesforce.
export async function query(session, soql, limit, res, opts = {}) {
  let path;
  if (opts.next) {
    if (!NEXT_PATH.test(opts.next)) throw new SfError("tool_error", "Invalid continuation.");
    path = opts.next;
  } else {
    if (!/^\s*select\s/i.test(soql)) throw new SfError("tool_error", "Only SELECT queries are allowed.");
    path = `/services/data/${API_VERSION}/query?q=${encodeURIComponent(soql)}`;
  }
  const cursor = !!(opts.cursor || opts.next);
  const headers = cursor ? { "Sforce-Query-Options": `batchSize=${Math.min(2000, Math.max(200, limit))}` } : null;
  let current = session;
  const records = [];
  let refreshed = false, ms = 0, next = null;
  while (path && records.length < limit) {
    const t0 = Date.now();
    let r = await sfGet(current, path, headers);
    if (r.status === 401 && !refreshed) {
      refreshed = true;
      const renewed = await refreshToken(current);
      if (!renewed) throw new SfError("needs_reauth", "Your Salesforce session expired. Sign in again.", 401);
      current = renewed;
      if (res) setSession(res, renewed);
      r = await sfGet(current, path, headers);
    }
    if (r.status === 401) throw new SfError("needs_reauth", "Your Salesforce session expired. Sign in again.", 401);
    const j = await r.json().catch(() => null);
    ms += Date.now() - t0;
    if (!r.ok) {
      const code = Array.isArray(j) && j[0] && j[0].errorCode;
      if (code === "INVALID_QUERY_LOCATOR") throw new SfError("locator_expired", "The query continuation expired.", 410);
      const msg = Array.isArray(j) && j[0] ? `${code}: ${j[0].message}` : `HTTP ${r.status}`;
      throw new SfError("tool_error", msg, 400);
    }
    records.push(...j.records);
    path = j.done ? null : j.nextRecordsUrl;
    if (cursor) { next = path; if (records.length >= limit) break; }
  }
  return { records: stripAttributes(cursor ? records : records.slice(0, limit)), next: cursor ? next : null, ms };
}

export async function userInfo(inst, accessToken) {
  const r = await fetch(`${inst}/services/oauth2/userinfo`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`userinfo failed: HTTP ${r.status}`);
  return r.json();
}
