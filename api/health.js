// Storage health check for signed-in users. Reports the connection type and whether it answers;
// never returns connection strings or tokens.
import { getSession } from "../lib/session.js";
import { storageMode, ping } from "../lib/store.js";

export default async function handler(req, res) {
  if (!getSession(req)) {
    res.statusCode = 401;
    return res.json({ code: "needs_reauth" });
  }
  const mode = storageMode();
  const out = { storage: mode, reachable: false };
  if (mode !== "none") {
    try {
      out.reachable = (await ping()) === "PONG";
    } catch (e) {
      out.error = String(e.message || e).replace(/(redis|rediss|https?):\/\/[^\s]+/gi, "[url]").slice(0, 200);
    }
  } else {
    out.error = "No storage connection is configured for this deployment.";
  }
  res.statusCode = out.reachable ? 200 : 503;
  res.json(out);
}
