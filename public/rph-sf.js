/*
 * Salesforce bridge: when the app runs inside Salesforce (the Renewals HQ Visualforce tab), record links
 * open as Salesforce workspace tabs instead of new browser tabs.
 *
 * Handshake: the app posts {type:"rph.ping"} to each enclosing window (Salesforce can place an
 * intermediate Canvas frame between the Visualforce page and the app). The Renewals_HQ Visualforce page
 * (see salesforce/Renewals_HQ.page) answers {type:"rph.pong"}. Only after that answer are clicks on
 * Salesforce record links sent to the page as {type:"rph.openRecord", id}, which calls
 * sforce.one.navigateToSObject(id). Without the answer (standalone link, or an older Visualforce page)
 * links keep their normal new-tab behaviour. Ctrl/Cmd/Shift-click and middle-click always open a browser tab.
 */
(function () {
  "use strict";
  if (window.parent === window) return;

  const PARENT_ORIGIN = /^https:\/\/[a-z0-9.-]+\.(force\.com|salesforce\.com|visualforce\.com)$/i;
  const RECORD_LINK = /\/lightning\/r\/([A-Za-z0-9_]+)\/([a-zA-Z0-9]{15,18})\/view/;
  let host = null; // { win, origin } once the Visualforce page has answered

  // Every enclosing window, nearest first (parent, grandparent, ... top).
  const ancestors = [];
  for (let w = window; w !== w.parent && ancestors.length < 6; ) { w = w.parent; ancestors.push(w); }

  window.addEventListener("message", (e) => {
    if (!PARENT_ORIGIN.test(e.origin) || ancestors.indexOf(e.source) < 0) return;
    if (e.data && e.data.type === "rph.pong" && !host) {
      host = { win: e.source, origin: e.origin, nav: e.data.nav };
      document.documentElement.classList.add("rph-in-salesforce");
      showStatus();
    }
  });

  // Ask a few times: the Visualforce listener may not be ready when the app first loads.
  [0, 800, 2500, 6000].forEach((ms) => setTimeout(() => {
    if (host) return;
    ancestors.forEach((w) => { try { w.postMessage({ type: "rph.ping" }, "*"); } catch (err) { /* ignore */ } });
    if (ms === 6000) setTimeout(showStatus, 500);
  }, ms));

  // Status line in the account menu, so it is easy to see whether record links open as Salesforce tabs.
  function showStatus() {
    const menu = document.querySelector(".rph-menu");
    if (!menu) { setTimeout(showStatus, 500); return; }
    let el = menu.querySelector(".rph-sf-status");
    if (!el) {
      el = document.createElement("div");
      el.className = "rph-sf-status";
      menu.appendChild(el);
    }
    if (!host) el.textContent = "Record links open in a new browser tab";
    else if (host.nav === false) el.textContent = "Connected to Salesforce, but its navigation is unavailable on this page";
    else el.textContent = "Record links open as Salesforce tabs";
    el.dataset.state = host ? (host.nav === false ? "warn" : "on") : "off";
  }

  document.addEventListener("click", (e) => {
    if (!host || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    const m = a.href.match(RECORD_LINK);
    if (!m) return;
    e.preventDefault();
    host.win.postMessage({ type: "rph.openRecord", object: m[1], id: m[2] }, host.origin);
  }); // bubble phase, so a click swallowed at the end of a column/row drag never opens a record

})();
