/*
 * Scorecards tab. Shows the rep scorecards that the n8n workflow
 * "Marketing Renewal Rep Scorecards (Slack)" sends each weekday (9:45 AM and 4:45 PM ET).
 * The workflow also posts each run to /api/scorecards; this tab renders those same Slack
 * Block Kit messages. Reps see only their own scorecard; scorecard viewers (admins and SCORECARD_VIEWERS) see everyone's.
 * When a scorecard viewer picks a rep in "Viewing as", the tab shows only that rep's scorecard, as the rep sees it.
 * The server alone decides which scorecards are sent.
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const P = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  const ICON = '<svg viewBox="0 0 24 24" ' + P + '><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>';
  const PAGE_VIEWS = ["navDash", "navHub", "navClose", "navHit"];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const usd = (v) => "$" + Math.round(Number(v || 0)).toLocaleString("en-US");
  const medal = (n) => ({ 1: "🥇", 2: "🥈", 3: "🥉" }[n] || n);

  // ---------- Slack mrkdwn / Block Kit rendering ----------
  const unslack = (s) => String(s || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  function md(text) {
    const parts = String(text || "").split(/(<https?:\/\/[^|>\s]+\|[^>]*>)/g);
    return parts.map((part) => {
      const m = part.match(/^<(https?:\/\/[^|>\s]+)\|([^>]*)>$/);
      if (m) {
        const url = /^https:\/\//.test(m[1]) ? m[1] : "#";
        return '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(unslack(m[2])) + "</a>";
      }
      return esc(unslack(part))
        .replace(/\*([^*\n]+)\*/g, "<b>$1</b>")
        .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?]|$)/g, "$1<i>$2</i>")
        .replace(/\n/g, "<br>");
    }).join("");
  }
  function renderBlocks(blocks) {
    return (blocks || []).map((b) => {
      if (!b || typeof b !== "object") return "";
      if (b.type === "header") return '<div class="sc-h">' + esc(b.text && b.text.text) + "</div>";
      if (b.type === "divider") return '<hr class="sc-hr">';
      if (b.type === "context") return '<div class="sc-ctx">' + (b.elements || []).map((e) => md(e.text)).join(" ") + "</div>";
      if (b.type === "section") {
        let h = "";
        if (b.text) h += '<div class="sc-sec">' + md(b.text.text) + "</div>";
        if (Array.isArray(b.fields)) h += '<div class="sc-fields">' + b.fields.map((f) => {
          // Slack stat fields read "📥 *Leads*\n21": label on the first line, value after it.
          const i = String(f.text || "").indexOf("\n");
          if (i < 0) return '<div class="sc-field">' + md(f.text) + "</div>";
          return '<div class="sc-field"><div class="sc-field-l">' + md(f.text.slice(0, i)) + '</div><div class="sc-field-v">' + md(f.text.slice(i + 1)) + "</div></div>";
        }).join("") + "</div>";
        return h;
      }
      return "";
    }).join("");
  }

  // ---------- data ----------
  let state = { manager: false, runs: [], run: null, selected: null, loading: false, error: "" };
  // The rep chosen in "Viewing as", or null. `home` is the picker's value before anyone changes it.
  let home = null, viewing = null;
  const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  function select() {
    const cards = (state.run && state.run.cards) || [];
    if (viewing) {
      const c = cards.find((x) => norm(x.rep) === norm(viewing));
      state.selected = c ? c.rep : null;
    } else if (!cards.some((c) => c.rep === state.selected)) state.selected = cards[0] ? cards[0].rep : null;
  }
  async function load(runId) {
    state.loading = true; state.error = ""; render();
    try {
      const r = await fetch("/api/scorecards" + (runId ? "?run=" + encodeURIComponent(runId) : ""), { credentials: "same-origin" });
      if (r.status === 401) { state.error = "Your session has ended. Refresh the page to sign in again."; return; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      state.manager = !!j.manager; state.runs = j.runs || []; state.run = j.run;
      select();
    } catch (e) {
      state.error = "Couldn't load scorecards. Try again in a moment.";
    } finally {
      state.loading = false; render();
    }
  }

  const runLabel = (id, eod) => {
    const d = new Date(id);
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" }) + " · " +
      d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + (eod ? " · End of day" : "");
  };

  // ---------- view ----------
  function render() {
    const box = $("scBody");
    if (!box) return;
    const sel = $("scRun");
    if (sel) {
      sel.innerHTML = state.runs.map((id) => '<option value="' + esc(id) + '">' + esc(runLabel(id, state.run && state.run.runAt === id && state.run.eod)) + "</option>").join("");
      if (state.run) sel.value = state.run.runAt;
      sel.disabled = !state.runs.length;
    }
    $("scStatus").textContent = state.loading ? "Loading…" : state.run ? "Sent " + runLabel(state.run.runAt, state.run.eod) : "";
    if (state.error) { box.innerHTML = '<div class="sc-empty"><b>' + esc(state.error) + "</b></div>"; return; }
    if (state.loading && !state.run) { box.innerHTML = '<div class="sc-empty">Loading scorecards…</div>'; return; }
    const cards = (state.run && state.run.cards) || [];
    if (!state.runs.length || !state.run) {
      box.innerHTML = '<div class="sc-empty"><b>No scorecards yet</b>They appear here after the next scheduled run, weekdays at 9:45 AM and 4:45 PM ET.</div>';
      return;
    }
    // Someone who can switch "Viewing as" but is not a scorecard viewer would otherwise see an unexplained result.
    const notice = !state.manager && viewing
      ? '<div class="sc-note"><b>You can only see your own scorecard</b>&ldquo;Viewing as ' + esc(viewing) + '&rdquo; does not change this tab. Ask an admin for scorecard access to see other reps.</div>' : "";
    if (!cards.length && notice) { box.innerHTML = notice; return; }
    if (!cards.length) {
      box.innerHTML = '<div class="sc-empty"><b>No scorecard for you in this run</b>Scorecards cover marketing-assisted renewals for the reps on the scorecard list. Ask your manager if you think you should be on it.</div>';
      return;
    }
    const missing = state.manager && viewing && !state.selected;
    const card = missing ? null : cards.find((c) => c.rep === state.selected) || cards[0];
    const cardHtml = card
      ? '<article class="sc-card rph-spot">' + renderBlocks(card.blocks) + "</article>"
      : '<div class="sc-empty"><b>No scorecard for ' + esc(viewing) + " in this run</b>Choose another run, or go back to all scorecards.</div>";
    if (state.manager && viewing) {
      box.innerHTML = '<div class="sc-solo"><div class="sc-viewing"><span>Viewing as <b>' + esc(viewing) + '</b></span><button type="button" id="scBack">Back to all scorecards</button></div>' + cardHtml + "</div>";
      $("scBack").onclick = () => { const v = $("viewAs"); v.value = home; v.dispatchEvent(new Event("change", { bubbles: true })); };
      return;
    }
    if (!state.manager) { box.innerHTML = notice + '<div class="sc-solo">' + cardHtml + "</div>"; return; }

    const table = (role) => {
      const list = cards.filter((c) => c.role === role).sort((a, b) => (a.stats.rank || 99) - (b.stats.rank || 99));
      if (!list.length) return "";
      return '<div class="sc-board"><div class="sc-board-h">' + role + "s</div><table><thead><tr><th></th><th>Rep</th><th class=\"num\">Leads</th><th class=\"num\">Subs</th><th class=\"num\">Funded</th><th class=\"num\">Commission</th></tr></thead><tbody>" +
        list.map((c) => '<tr data-rep="' + esc(c.rep) + '" class="' + (c.rep === card.rep ? "on" : "") + '" tabindex="0"><td class="sc-rank">' + medal(c.stats.rank) + "</td><td>" + esc(c.rep) + '</td><td class="num">' + c.stats.leads + '</td><td class="num">' + c.stats.subs + '</td><td class="num">' + c.stats.funded + '</td><td class="num">' + usd(c.stats.comm) + "</td></tr>").join("") +
        "</tbody></table></div>";
    };
    box.innerHTML = '<div class="sc-grid"><div class="sc-side">' + table("Closer") + table("Opener") + "</div><div class=\"sc-main\">" + cardHtml + "</div></div>";
  }

  function choose(rep) { state.selected = rep; render(); }

  function build() {
    const nav = document.querySelector(".topnav"), header = document.querySelector("header");
    if (!nav || !header) return null;
    // nav button
    const btn = document.createElement("button");
    btn.id = "navScore";
    btn.innerHTML = '<span class="rph-ico" aria-hidden="true">' + ICON + "</span>Scorecards";
    nav.appendChild(btn);
    // subtitle
    const subHit = $("subHit");
    const sub = document.createElement("div");
    sub.className = "sub"; sub.id = "subScore"; sub.style.display = "none";
    sub.textContent = "Marketing renewal scorecards · the same scorecards sent in Slack weekdays at 9:45 AM and 4:45 PM";
    if (subHit && subHit.parentNode) subHit.parentNode.appendChild(sub);
    // section
    const sec = document.createElement("section");
    sec.id = "scView"; sec.className = "hitview"; sec.style.display = "none";
    sec.innerHTML = '<div class="toolbar"><div class="sc-title">Scorecards</div><select id="scRun" aria-label="Scorecard run" style="width:auto"></select><div class="spacer" style="flex:1"></div><span class="status" id="scStatus"></span><button class="btn" id="scRefresh">Refresh</button></div><div class="sc-scroll"><div id="scBody"></div></div>';
    const hit = $("hitView");
    (hit && hit.parentNode ? hit.parentNode : document.body).insertBefore(sec, hit ? hit.nextSibling : null);

    const show = () => {
      document.querySelector("main").style.display = "none";
      ["dashView", "closeView", "hitView"].forEach((id) => { if ($(id)) $(id).style.display = "none"; });
      ["subDash", "subHub", "subClose", "subHit"].forEach((id) => { if ($(id)) $(id).style.display = "none"; });
      PAGE_VIEWS.forEach((id) => $(id) && $(id).classList.remove("on"));
      const picker = document.querySelector(".viewas");
      if (picker) picker.style.display = ""; // the Hitlist page hides it
      btn.classList.add("on"); sub.style.display = ""; sec.style.display = "";
      // Update the address without a hashchange event: the page's own hash handler does not know this tab.
      try { if (location.hash !== "#scorecards") history.replaceState(null, "", location.pathname + location.search + "#scorecards"); } catch (e) { /* ignore */ }
      load(state.run ? state.run.runAt : null);
    };
    const hide = () => { btn.classList.remove("on"); sub.style.display = "none"; sec.style.display = "none"; };
    btn.addEventListener("click", show);
    PAGE_VIEWS.forEach((id) => $(id) && $(id).addEventListener("click", hide, true));
    $("scRun").addEventListener("change", (e) => load(e.target.value));
    $("scRefresh").addEventListener("click", () => load(null));
    $("scBody").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-rep]"); if (tr) choose(tr.dataset.rep); });
    $("scBody").addEventListener("keydown", (e) => { if (e.key === "Enter") { const tr = e.target.closest("tr[data-rep]"); if (tr) choose(tr.dataset.rep); } });
    const viewAs = $("viewAs");
    if (viewAs) {
      (window.__rphReady || Promise.resolve()).then(() => { home = viewAs.value; });
      viewAs.addEventListener("change", () => {
        viewing = viewAs.value && viewAs.value !== home ? viewAs.value : null;
        select(); render();
      });
    }
    return show;
  }

  function init() {
    const show = build();
    if (!show) return;
    window.__rphShowScorecards = show;
    if (location.hash === "#scorecards") (window.__rphReady || Promise.resolve()).then(() => setTimeout(show, 0));
    // A #scorecards link followed while the app is open (the page's handler runs first and shows the dashboard).
    // Read the target from the event: the page's handler may already have rewritten location.hash.
    window.addEventListener("hashchange", (e) => { if (/#scorecards$/.test(e.newURL || "")) setTimeout(show, 0); });
  }
  if (document.readyState !== "loading") init(); else document.addEventListener("DOMContentLoaded", init);
})();
