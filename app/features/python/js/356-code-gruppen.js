"use strict";

/* ================= Geteilte Python-Blöcke =================
   Schreibt man in Codia in einem Python-Block aus Skriva ein # an den Anfang einer leeren Zeile, entsteht dort ein
   Textblock wie in Skriva. In der Mitschrift wird der Code an diesen Texten in Teile geteilt: Code, Text, Code …
   Alle Teile tragen dieselbe Gruppe (data-cg) und bleiben ein Programm: sie laufen zusammen, die Zeilennummern zählen
   weiter, die Ausgabe steht unter dem letzten Teil, und ein durchgehender Rahmen zeigt, dass es ein Block ist.
   Im gemeinsamen Programm steht jeder Text als Kommentarzeile „#⟦t:id⟧“ – so bleiben die Zeilen in Codia und Skriva gleich. */
const CodeGroup = (() => {
  const RX = /^\s*#⟦t:([a-z0-9]{3,16})⟧\s*$/;
  const marker = tid => "#⟦t:" + tid + "⟧";
  const newId = p => p + Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, "x");
  const isCode = b => !!(b && b.classList && b.classList.contains("code-block"));
  const isText = b => !!(b && b.classList && b.classList.contains("text-block"));
  const grouped = el => !!(el && el.dataset && el.dataset.cg);
  // zusammenhängende Blöcke derselben Gruppe rund um el
  function members(el) {
    if (!grouped(el)) return [el];
    const g = el.dataset.cg, out = [el];
    for (let p = el.previousElementSibling; p && p.dataset && p.dataset.cg === g; p = p.previousElementSibling) out.unshift(p);
    for (let n = el.nextElementSibling; n && n.dataset && n.dataset.cg === g; n = n.nextElementSibling) out.push(n);
    return out;
  }
  const leader = el => members(el).find(isCode) || el;
  const textHtml = t => { const c = t.querySelector(".text-content"); return c ? c.innerHTML : ""; };
  // ganzes Programm: Code der Teile, dazwischen die Merkzeilen der Texte; map: wo jeder Teil beginnt
  function full(el) {
    const lines = [], texts = {}, map = [];
    for (const m of members(el)) {
      if (isCode(m)) { const ls = m._src().split("\n"); map.push({ el: m, start: lines.length + 1, n: ls.length }); lines.push(...ls); }
      else if (isText(m)) { if (!m.dataset.tid) m.dataset.tid = newId("t"); texts[m.dataset.tid] = textHtml(m); lines.push(marker(m.dataset.tid)); }
    }
    return { src: lines.join("\n"), texts, map };
  }
  // Fehler im Teil markieren, in dem die Zeile liegt (Zeilennummer im ganzen Programm)
  function markErr(el, a) {
    const ms = members(el).filter(isCode);
    ms.forEach(m => m._markErr && m._markErr(null));
    if (!a || !a.line) return;
    if (!grouped(el)) { el._markErr(a); return; }
    const part = full(el).map.find(p => a.line >= p.start && a.line < p.start + p.n);
    if (part) part.el._markErr(Object.assign({}, a, { line: a.line - part.start + 1 }));
  }
  // Text-Blöcke einer Gruppe melden Änderungen an Codia
  function hookText(t) {
    if (t._cgHooked) return;
    t._cgHooked = true;
    const c = t.querySelector(".text-content");
    if (c) c.addEventListener("input", () => { if (!grouped(t)) return; const l = leader(t); if (l._codia) l._codia(); });
  }
  function sanitize(html) {
    const t = document.createElement("template");
    t.innerHTML = String(html || "");
    t.content.querySelectorAll("script,style,iframe,object,embed,link,meta").forEach(n => n.remove());
    t.content.querySelectorAll("*").forEach(n => [...n.attributes].forEach(a => { if (/^on/i.test(a.name) || /javascript:/i.test(a.value)) n.removeAttribute(a.name); }));
    return t.innerHTML;
  }
  // Programm (mit Merkzeilen) auf die Blöcke verteilen: vorhandene Teile weiterverwenden, fehlende anlegen, übrige entfernen
  function apply(el, src, texts) {
    texts = texts || {};
    const segs = [];
    let cur = null;
    String(src).split("\n").forEach(line => {
      const m = RX.exec(line);
      if (m) { cur = null; segs.push({ text: m[1] }); }
      else { if (!cur) { cur = { code: [] }; segs.push(cur); } cur.code.push(line); }
    });
    const hasText = segs.some(s => s.text);
    if (!hasText && !grouped(el)) { el._setSrc(String(src)); return el; }
    if (!segs.some(s => s.code)) segs.push({ code: [""] });
    const old = members(el), parent = el.parentNode, after = old[old.length - 1].nextSibling;
    const codes = old.filter(isCode), byTid = {};
    old.filter(isText).forEach(t => { if (t.dataset.tid) byTid[t.dataset.tid] = t; });
    const g = el.dataset.cg || newId("g");
    const want = [];
    let ci = 0;
    for (const s of segs) {
      if (s.code) {
        const c = codes[ci++] || makeBlock({ type: "code", lang: "python", src: "" });
        c._setSrc(s.code.join("\n"));
        want.push(c);
      } else {
        let t = byTid[s.text];
        const html = sanitize(texts[s.text] || "");
        if (!t) { t = makeBlock({ type: "text", html }); t.dataset.tid = s.text; }
        else if (s.text in texts) { const c = t.querySelector(".text-content"); if (c && document.activeElement !== c && c.innerHTML !== html) c.innerHTML = html; }
        delete byTid[s.text];
        want.push(t);
      }
    }
    // nur umstellen, wenn sich die Reihenfolge wirklich ändert (sonst springt nichts)
    const same = want.length === old.length && want.every((w, i) => w === old[i]);
    if (!same) {
      old.forEach(o => { if (!want.includes(o)) o.remove(); });
      want.forEach(w => parent.insertBefore(w, after));
    }
    if (hasText) want.forEach(w => { w.dataset.cg = g; if (isText(w)) hookText(w); });
    else want.forEach(w => { delete w.dataset.cg; delete w.dataset.tid; });
    layout();
    scheduleSave();
    return want.find(isCode);
  }
  // Fix aus der Fehleranalyse: ganzes Programm neu verteilen, Texte bleiben
  function setProgram(el, src) { const l = leader(el); apply(l, src, full(l).texts); }
  // Aussehen: durchgehender Rahmen, Zeilennummern zählen weiter, Ausgabe unter dem letzten Code-Teil
  function layout() {
    const seen = new Set();
    document.querySelectorAll(".block[data-cg]").forEach(b => {
      if (seen.has(b)) return;
      const ms = members(b);
      ms.forEach(m => seen.add(m));
      const codes = ms.filter(isCode);
      // Gruppe ohne Text oder ohne Code: auflösen
      if (!codes.length || !ms.some(isText)) {
        ms.forEach(m => { delete m.dataset.cg; m.classList.remove("cg", "cg-first", "cg-last", "cg-lead", "cg-follow"); if (isCode(m)) { m._lineOff = 0; m._paint && m._paint(); if (m._tail) m.querySelector(".block-body").append(...m._tail); } });
        return;
      }
      // dieselbe Gruppe noch einmal weiter unten (Block dazwischen geschoben): eigene Gruppe daraus machen
      const g = b.dataset.cg;
      ms.forEach((m, i) => {
        m.classList.add("cg");
        m.classList.toggle("cg-first", i === 0);
        m.classList.toggle("cg-last", i === ms.length - 1);
        m.classList.toggle("cg-lead", m === codes[0]);
        m.classList.toggle("cg-follow", isCode(m) && m !== codes[0]);
        if (isText(m)) { hookText(m); if (!m.dataset.tid) m.dataset.tid = newId("t"); }
      });
      let off = 0;
      for (const m of ms) if (isCode(m)) { if (m._lineOff !== off) { m._lineOff = off; m._paint && m._paint(); } off += m._src().split("\n").length; } else off += 1;
      const lead = codes[0], last = codes[codes.length - 1];
      if (lead._tail) { const body = last.querySelector(".block-body") || last; if (lead._tail[0].parentNode !== body) body.append(...lead._tail); }
      codes.forEach(c => { if (c !== lead && c._tail) c._tail.forEach(t => { t.hidden = true; }); });
      lead._syncIn && lead._syncIn();
      document.querySelectorAll('.block[data-cg="' + g + '"]').forEach(x => { if (!ms.includes(x) && !seen.has(x)) x.dataset.cg = newId("g"); });
    });
    // Blöcke, die nicht mehr zu einer Gruppe gehören
    document.querySelectorAll(".block.cg:not([data-cg])").forEach(m => { m.classList.remove("cg", "cg-first", "cg-last", "cg-lead", "cg-follow"); if (isCode(m)) { m._lineOff = 0; m._paint && m._paint(); if (m._tail && m._tail[0].parentNode !== m.querySelector(".block-body")) m.querySelector(".block-body").append(...m._tail); } });
  }
  let t = 0;
  const soon = () => { clearTimeout(t); t = setTimeout(layout, 30); };
  new MutationObserver(recs => { if (recs.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.nodeType === 1 && n.classList.contains("block")))) soon(); })
    .observe(document.body, { childList: true, subtree: true });
  // ganzes Programm zum Kopieren: Texte als normale Kommentare
  function plain(el) {
    if (!grouped(el)) return el._src();
    return members(el).map(m => {
      if (isCode(m)) return m._src();
      const d = document.createElement("div"); d.innerHTML = textHtml(m);
      d.querySelectorAll("p,div,h3,li,br").forEach(n => n.before("\n"));
      const ls = d.textContent.split("\n").map(x => x.trim()).filter(Boolean);
      return ls.length ? ls.map(x => "# " + x).join("\n") : "#";
    }).join("\n");
  }
  return { plain, grouped, members, leader, full, apply, setProgram, markErr, layout, has: src => String(src).split("\n").some(l => RX.test(l)) };
})();
