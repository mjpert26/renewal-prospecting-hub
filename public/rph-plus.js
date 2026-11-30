/*
 * Renewals HQ upgrades, layered on the unmodified page:
 *   1. Clickable leaderboard: managers click a rep on the dashboard to switch to that rep's view.
 *   2. Stage pipeline: the Closing Hub stage buttons become a pipeline with proportional bars.
 *   3. Loading skeletons: placeholder rows and cards while Salesforce answers.
 *   4. Funded celebration: confetti when the viewed person's funded count goes up this month.
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
  };
  function ready(fn) { if (document.readyState !== "loading") fn(); else document.addEventListener("DOMContentLoaded", fn); }
  const viewAs = () => $("viewAs");

  // ---------- 1. clickable leaderboard ----------
  function leaderboard(me) {
    const T = $("dTeam");
    if (!T) return;
    const repName = (tr) => {
      const c = tr.cells[0];
      if (!c) return "";
      const rk = c.querySelector(".rk");
      return c.textContent.replace(rk ? rk.textContent : "", "").trim();
    };
    const canSwitch = (name) => {
      const sel = viewAs();
      return !!(me.manager && sel && name && Array.from(sel.options).some((o) => o.value === name));
    };
    const mark = () => {
      if (!T.tBodies[0]) return;
      Array.from(T.tBodies[0].rows).forEach((tr) => {
        const ok = !tr.classList.contains("tot") && canSwitch(repName(tr));
        tr.classList.toggle("rph-rep-row", ok);
        if (ok) { tr.title = "View " + repName(tr) + "’s month"; tr.tabIndex = 0; }
      });
    };
    const go = (tr) => {
      const name = repName(tr), sel = viewAs();
      if (!canSwitch(name) || sel.value === name) return;
      sel.value = name;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      const scroller = document.querySelector(".dash .dscroll");
      if (scroller) scroller.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    };
    T.addEventListener("click", (e) => { const tr = e.target.closest("tr.rph-rep-row"); if (tr && !e.target.closest(".rph-col-grip")) go(tr); });
    T.addEventListener("keydown", (e) => { if (e.key === "Enter") { const tr = e.target.closest("tr.rph-rep-row"); if (tr) go(tr); } });
    new MutationObserver(mark).observe(T, { childList: true, subtree: true });
    mark();

    // "Viewing <rep>" bar with a way back, shown on the dashboard when a manager is looking at someone else.
    const bar = document.createElement("div");
    bar.className = "rph-viewing";
    bar.hidden = true;
    bar.innerHTML = '<span>Viewing <b></b>’s numbers</span><button type="button">Back to team view</button>';
    const kpis = $("dKpis");
    if (kpis && kpis.parentNode) kpis.parentNode.insertBefore(bar, kpis);
    bar.querySelector("button").addEventListener("click", () => {
      const sel = viewAs();
      if (!sel) return;
      sel.value = Array.from(sel.options).some((o) => o.value === me.name) ? me.name : sel.options[0].value;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const sync = () => {
      const sel = viewAs();
      const other = !!(me.manager && sel && sel.value && sel.value !== me.name);
      bar.hidden = !other;
      if (other) bar.querySelector("b").textContent = sel.value;
    };
    const sel = viewAs();
    if (sel) sel.addEventListener("change", sync);
    sync();
  }

  // ---------- 2. stage pipeline ----------
  function pipeline() {
    const P = $("chPills");
    if (!P) return;
    P.classList.add("rph-pipeline");
    const paint = () => {
      const stages = Array.from(P.querySelectorAll(".pill-f")).filter((b, i) => i > 0 && !b.classList.contains("due"));
      const counts = stages.map((b) => parseInt((b.querySelector("b") || {}).textContent, 10) || 0);
      const max = Math.max(1, ...counts);
      stages.forEach((b, i) => { b.classList.add("rph-stage"); b.style.setProperty("--share", (counts[i] / max).toFixed(3)); });
      const all = P.querySelector(".pill-f");
      if (all) all.classList.add("rph-stage-all");
    };
    new MutationObserver(paint).observe(P, { childList: true });
    paint();
  }

  // ---------- 3. loading skeletons ----------
  function skeletonRows(n) {
    const d = document.createElement("div");
    d.className = "rph-skel";
    d.setAttribute("aria-hidden", "true");
    let h = "";
    for (let i = 0; i < n; i++) {
      h += '<div class="rph-skel-row"><i style="width:9%"></i><i style="width:13%"></i><i style="width:22%"></i><i style="width:10%"></i><i style="width:12%"></i><i style="width:8%"></i><i style="width:14%"></i></div>';
    }
    d.innerHTML = h;
    return d;
  }
  function skeletons() {
    const watch = (statusEl, cls, isLoading) => {
      if (!statusEl) return;
      const upd = () => root.classList.toggle(cls, isLoading());
      new MutationObserver(upd).observe(statusEl, { childList: true, characterData: true, subtree: true });
      upd();
    };
    // Prospecting Hub
    const wrap = $("wrap");
    if (wrap) wrap.prepend(Object.assign(skeletonRows(12), { id: "rphSkelHub" }));
    watch($("status"), "rph-loading-hub", () => /^Loading/.test($("status").textContent) && ($("tbl") || {}).style.display === "none");
    // Closing Hub
    const chWrap = $("chEmpty") && $("chEmpty").parentNode;
    if (chWrap) chWrap.prepend(Object.assign(skeletonRows(10), { id: "rphSkelClose" }));
    watch($("chStatus"), "rph-loading-close", () => /^Loading/.test($("chStatus").textContent) && ($("chTbl") || {}).style.display === "none");
    // Dashboard KPI cards
    const kpis = $("dKpis");
    if (kpis) {
      const k = document.createElement("div");
      k.className = "rph-skel-kpis";
      k.setAttribute("aria-hidden", "true");
      k.innerHTML = "<div><i></i><b></b><i></i></div>".repeat(6);
      kpis.after(k);
    }
    watch($("dUpdated"), "rph-loading-dash", () => /^Loading/.test($("dUpdated").textContent));
  }

  // ---------- 4. funded celebration ----------
  function celebrate() {
    const kpis = $("dKpis");
    if (!kpis) return;
    let timer = null;
    const check = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { // wait for the count-up animation to finish
        const card = Array.from(kpis.querySelectorAll(".kpi")).find((k) => /funded deals/i.test((k.querySelector(".l") || {}).textContent || ""));
        if (!card) return;
        const v = card.querySelector(".v");
        const n = parseInt(((v && (v.dataset.rphCounted || v.textContent)) || "").replace(/[^\d]/g, ""), 10);
        if (!isFinite(n)) return;
        const who = (viewAs() && viewAs().value) || "me";
        const d = new Date(), key = "rph.funded." + who + "." + d.getFullYear() + "-" + (d.getMonth() + 1);
        const prev = store.get(key);
        store.set(key, String(n));
        if (prev !== null && n > parseInt(prev, 10)) confetti(card, n - parseInt(prev, 10));
      }, 1100);
    };
    new MutationObserver(check).observe(kpis, { childList: true });
  }

  function confetti(anchor, gained) {
    if (reduce) return;
    const c = document.createElement("canvas");
    c.className = "rph-confetti";
    const W = (c.width = innerWidth * devicePixelRatio), H = (c.height = innerHeight * devicePixelRatio);
    document.body.appendChild(c);
    const x0 = anchor.getBoundingClientRect(), cx = (x0.left + x0.width / 2) * devicePixelRatio, cy = (x0.top + x0.height / 2) * devicePixelRatio;
    const colors = ["#27a0e6", "#1068a8", "#f2c14e", "#ffdf8a", "#2fbf71", "#ffffff"];
    const parts = Array.from({ length: Math.min(220, 90 + gained * 40) }, () => {
      const a = Math.random() * Math.PI * 2, s = (6 + Math.random() * 10) * devicePixelRatio;
      return { x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 8 * devicePixelRatio, r: (3 + Math.random() * 4) * devicePixelRatio, c: colors[(Math.random() * colors.length) | 0], rot: Math.random() * 6, vr: Math.random() * 0.3 - 0.15 };
    });
    const ctx = c.getContext("2d"), t0 = performance.now();
    (function frame(t) {
      const k = (t - t0) / 2200;
      ctx.clearRect(0, 0, W, H);
      parts.forEach((p) => {
        p.vy += 0.45 * devicePixelRatio; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - k); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.c; ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); ctx.restore();
      });
      if (k < 1) requestAnimationFrame(frame); else c.remove();
    })(t0);
  }

  ready(function () {
    pipeline();
    skeletons();
    celebrate();
    if (window.__rphMe) window.__rphMe.then(leaderboard, () => {});
  });
})();
