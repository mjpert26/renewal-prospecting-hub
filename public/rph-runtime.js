/*
 * Runtime adapter for the Renewal Prospecting Hub.
 *
 * The page was built as a claude.ai artifact and calls window.claude.use("mcp" | "db" | "user").
 * This file provides the same interface backed by this deployment's own API:
 *   mcp.callTool(..., {soql, limit})  -> POST /api/soql   (Salesforce REST API, viewer's own token)
 *   db.collection / db.doc            -> /api/db           (Upstash Redis, per-user access rules)
 *   user.id / name / isOwner          -> /api/me           (Salesforce identity)
 */
(function () {
  "use strict";

  const inFrame = window.top !== window.self;
  const POLL_MS = 20000;

  function signIn() {
    if (inFrame) {
      document.body.innerHTML =
        '<p style="font-family:system-ui,sans-serif;padding:32px">Your session has ended. Reload this Salesforce tab, or <a href="/api/auth/login" target="_blank" rel="noopener">open the hub in a new tab</a>.</p>';
    } else {
      window.location.href = "/api/auth/login";
    }
  }

  async function api(method, url, body) {
    const r = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) {
      signIn();
      throw { code: "needs_reauth", message: "Sign in with Salesforce." };
    }
    if (!r.ok) throw { code: j.code || "tool_error", message: j.message || j.error || "HTTP " + r.status, status: r.status };
    return j;
  }

  // ---- user ----
  const meP = api("GET", "/api/me");
  const user = {
    id: () => meP.then((m) => m.id),
    name: () => meP.then((m) => m.name),
    isOwner: () => meP.then((m) => !!m.manager),
  };

  // ---- mcp (Salesforce) ----
  const mcp = {
    async callTool(_server, _tool, args) {
      const j = await api("POST", "/api/soql", { soql: args.soql, limit: args.limit });
      return { payload: { records: j.records } };
    },
  };

  // ---- db ----
  // Subscribers keyed by collection path, refreshed on a timer and after every local write.
  const subs = new Map();

  function snapshot(docs) {
    return { docs: docs.map((d) => ({ id: d.id, exists: true, data: () => d.data })) };
  }

  // Storage that is missing or refuses access is reported to the page (which then keeps data in the
  // browser). Anything else, such as a dropped connection or a slow response, is retried quietly so a
  // brief hiccup never switches people to browser-only saving.
  const permanent = (e) => e && (e.status === 503 || e.status === 403 || e.status === 404 || e.status === 400);

  async function refresh(path, attempt) {
    const entry = subs.get(path);
    if (!entry || !entry.listeners.size) return;
    try {
      const j = await api("GET", "/api/db?path=" + encodeURIComponent(path));
      entry.ok = true;
      const snap = snapshot(j.docs);
      entry.listeners.forEach((l) => l.next(snap));
      if (!entry.migrated) { entry.migrated = true; migrateLocalHits(path, j.docs); }
    } catch (e) {
      if (permanent(e)) {
        console.error("Renewals HQ storage unavailable:", e.message);
        entry.listeners.forEach((l) => l.error && l.error(e));
      } else if (!entry.ok && (attempt || 0) < 4) {
        setTimeout(() => refresh(path, (attempt || 0) + 1), 1500 * Math.pow(2, attempt || 0));
      }
    }
  }

  // Writes retry a few times before reporting failure to the page.
  async function write(method, path, body) {
    let last;
    for (let i = 0; i < 4; i++) {
      try { return await api(method, "/api/db?path=" + encodeURIComponent(path), body); }
      catch (e) { last = e; if (permanent(e) || e.code === "needs_reauth") break; await new Promise((r) => setTimeout(r, 600 * Math.pow(2, i))); }
    }
    throw last;
  }

  // Hitlist entries saved in this browser while storage was unavailable are uploaded once it works.
  // The browser copy is kept under a backup key, so nothing is deleted.
  const HKEY = "rph_hits_v1";
  async function migrateLocalHits(path, serverDocs) {
    const m = /^hitlists\/([A-Za-z0-9]{15})\/items$/.exec(path);
    if (!m) return;
    let local = {};
    try { local = JSON.parse(localStorage.getItem(HKEY) || "{}") || {}; } catch (e) { return; }
    const have = new Set(serverDocs.map((d) => d.id));
    const todo = Object.keys(local).filter((acct) => /^[a-zA-Z0-9]{15,18}$/.test(acct) && !have.has("hit_" + acct) && local[acct]);
    if (!todo.length) return;
    let uploaded = 0;
    for (const acct of todo) {
      try { await write("PUT", path + "/hit_" + acct, local[acct]); uploaded++; } catch (e) { break; }
    }
    if (uploaded === todo.length) {
      try { localStorage.setItem(HKEY + "_uploaded", localStorage.getItem(HKEY)); localStorage.removeItem(HKEY); } catch (e) { /* ignore */ }
      try { await write("PUT", "hitlists/" + m[1], { owner: m[1], count: have.size + uploaded, updatedAt: new Date().toISOString() }); } catch (e) { /* ignore */ }
    }
    refresh(path);
  }

  function collection(path) {
    return {
      path,
      doc: (id) => doc(path + "/" + id),
      onSnapshot(next, error) {
        let entry = subs.get(path);
        if (!entry) {
          entry = { listeners: new Set(), timer: null };
          subs.set(path, entry);
        }
        const l = { next, error };
        entry.listeners.add(l);
        if (!entry.timer) entry.timer = setInterval(() => refresh(path), POLL_MS);
        refresh(path);
        return function unsubscribe() {
          entry.listeners.delete(l);
          if (!entry.listeners.size) {
            clearInterval(entry.timer);
            entry.timer = null;
          }
        };
      },
    };
  }

  function parentOf(docPath) {
    return docPath.slice(0, docPath.lastIndexOf("/"));
  }

  function doc(path) {
    return {
      path,
      collection: (name) => collection(path + "/" + name),
      async set(data) {
        await write("PUT", path, data);
        refresh(parentOf(path));
      },
      async delete() {
        await write("DELETE", path);
        refresh(parentOf(path));
      },
    };
  }

  const db = { collection, doc };

  const caps = { mcp, db, user };
  window.__rphMe = meP; // used by rph-theme.js for the account menu
  window.claude = {
    use: (name) => meP.then(() => caps[name] || null, () => null),
  };

  // ---- production identity lock ----
  // The prototype's "Viewing as" selector lets anyone simulate any rep. Here it is set to the
  // signed-in Salesforce user, and only managers can change it.
  window.__rphReady = meP.then(
    (m) => {
      const sel = document.getElementById("viewAs");
      const book = document.getElementById("book");
      const proto = document.querySelector(".proto");
      if (proto) proto.remove();
      if (!sel) return;
      const onRoster = Array.from(sel.options).some((o) => o.value === m.name);
      if (m.manager) {
        if (onRoster) sel.value = m.name;
        return;
      }
      if (!onRoster) {
        document.querySelector("main") && (document.querySelector("main").innerHTML =
          '<div style="padding:40px;font-family:inherit">Your Salesforce user (' + escapeHtml(m.name) +
          ") is not on the Renewals team roster. Ask your manager to add you.</div>");
        return new Promise(() => {}); // never start the app for users off the roster
      }
      sel.value = m.name;
      sel.disabled = true;
      // Book follows the person. The roster option label reads "... (Book 1 + House)" or "... (all books)".
      if (book) {
        const label = sel.options[sel.selectedIndex].textContent;
        const mm = label.match(/\((Book \d+) \+ House\)/);
        book.value = mm ? mm[1] : "ALL";
      }
    },
    () => new Promise(() => {}) // not signed in: signIn() already redirected
  );

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
})();
