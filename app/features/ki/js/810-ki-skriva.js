"use strict";

/* ================= KI-Assistent in Skriva: Mitschriften lesen, Blöcke einfügen und ändern, Ordner ================= */
(() => {
  const strip = html => { const x = document.createElement("div"); x.innerHTML = html || ""; return x.textContent; };
  const inDoc = () => document.body.dataset.mode === "doc" && current;
  const need = () => { if (!inDoc()) throw new Error("Es ist keine Mitschrift geöffnet."); collect(); return current; };
  function blockForAi(b) {
    const o = Object.assign({}, b);
    delete o.margin; delete o.id; delete o.cg;
    if (b.margin) o.randnotiz = strip(b.margin);
    if (b.type === "image") return { type: "image", bildunterschrift: strip(b.caption), hinweis: "Bild, Inhalt für dich nicht sichtbar" };
    if (b.type === "draw") return { type: "draw", hinweis: "Zeichnung mit " + (b.shapes || []).length + " Formen (bearbeitbar in Diaplot)" };
    if (b.type === "logic") return { type: "logic", src: b.logic && b.logic.src, vars: b.logic && b.logic.vars, out: b.logic && b.logic.out };
    if (b.type === "code") return { type: "code", src: b.src, ausgabe: (b.out || []).map(x => x.t).join("").slice(0, 2000) || undefined };
    if (b.type === "asm") return { type: "asm", src: b.src, bauteile: b.circuit ? (b.circuit.parts || []).filter(p => p.t !== "uno" && p.t !== "bb").length : undefined };
    if (b.type === "graph") { const q = b.graph || {}; return { type: "graph", hinweis: "Funktionsgrafik (Grafik-Werkzeug)", titel: q.title || undefined, funktionen: (q.fns || []).map(f => (f.label ? f.label + ": " : "") + f.src) }; }
    if (b.type === "plot") { const q = b.plot || {}; return { type: "plot", fns: q.fns, points: q.pts || undefined, range: [q.x0, q.x1, q.y0, q.y1], special: q.special, title: q.title || undefined }; }
    if (b.type === "chart") { const q = b.chart || {}; return { type: "chart", chart_kind: q.kind, rows: q.src === "own" ? q.rows : undefined, datenquelle: q.src !== "own" ? "Tabelle in dieser Mitschrift" : undefined, title: q.title || undefined, xlabel: q.xlabel || undefined, ylabel: q.ylabel || undefined }; }
    if (b.type === "file") return { type: "file", name: b.name, text: (b.text || "").length > 20000 ? b.text.slice(0, 20000) + "\n… (gekürzt)" : b.text };
    if (b.type === "zahlen") return { type: "zahlen", hinweis: "Zahlensysteme-Block (Rechenblätter)" };
    return o;
  }
  const docText = () => {
    const c = need();
    return "Mitschrift „" + (c.titel || "ohne Überschrift") + "“, Fach: " + (c.fach || "–") + ", Datum: " + c.datum + ", Datei: " + c.path.join("/") + "\n" +
      "Blöcke (Index in eckigen Klammern):\n" + (c.blocks.map((b, i) => "[" + i + "] " + JSON.stringify(blockForAi(b))).join("\n") || "(leer)");
  };
  const outline = () => current.blocks.map((b, i) => "[" + i + "] " + b.type + ": " + JSON.stringify(blockForAi(b)).slice(0, 90)).join("\n");

  /* ---------- Blöcke aus Angaben der KI ---------- */
  const OK_TAGS = new Set(["B", "STRONG", "I", "EM", "U", "S", "H3", "H4", "P", "DIV", "BR", "UL", "OL", "LI", "SUB", "SUP", "MARK", "CODE", "SPAN", "PRE"]);
  function cleanStyle(st) {
    const tmp = document.createElement("span"); tmp.setAttribute("style", st);
    const s = tmp.style, out = [], col = v => v && CSS.supports("color", v) && !/url|expression/i.test(v);
    if (col(s.color)) out.push("color: " + s.color);
    if (col(s.backgroundColor)) out.push("background-color: " + s.backgroundColor);
    const fs = s.fontSize;
    if (/^(small|medium|large|x-large|xx-large|x-small|smaller|larger)$/.test(fs)) out.push("font-size: " + fs);
    else { const m = fs.match(/^(\d+(?:\.\d+)?)(px|pt|em|rem|%)$/); if (m) { const px = +m[1] * ({ px: 1, pt: 1.33, em: 16, rem: 16, "%": 0.16 })[m[2]]; if (px >= 8 && px <= 64) out.push("font-size: " + fs); } }
    if (s.fontFamily && /^[\w\s,'"-]+$/.test(s.fontFamily)) out.push("font-family: " + s.fontFamily);
    if (/^(bold|[5-9]00)$/.test(s.fontWeight)) out.push("font-weight: bold");
    if (s.fontStyle === "italic") out.push("font-style: italic");
    if (/underline|line-through/.test(s.textDecorationLine || s.textDecoration)) out.push("text-decoration: " + (s.textDecorationLine || s.textDecoration));
    return out.join("; ");
  }
  function sanitize(html) {
    const t = document.createElement("template");
    t.innerHTML = String(html || "");
    (function clean(n) {
      [...n.childNodes].forEach(c => {
        if (c.nodeType === 3) return;
        if (c.nodeType !== 1 || /^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|LINK|META)$/.test(c.tagName)) { c.remove(); return; }
        clean(c);
        if (!OK_TAGS.has(c.tagName)) { c.replaceWith(...c.childNodes); return; }
        const st = c.getAttribute("style");
        [...c.attributes].forEach(a => c.removeAttribute(a.name));
        if (st) { const ok = cleanStyle(st); if (ok) c.setAttribute("style", ok); }
        if (c.tagName === "H4") { const h = document.createElement("h3"); h.append(...c.childNodes); c.replaceWith(h); }
      });
    })(t.content);
    return t.innerHTML;
  }
  function normBlock(b) {
    if (!b || typeof b !== "object") throw new Error("Block fehlt");
    const s = v => v == null ? "" : String(v);
    const fb = FEATURE_BLOCKS[b.type];
    if (fb && !feat(fb[1])) throw new Error("Für Blöcke vom Typ „" + b.type + "“ fehlt das Feature „" + (FEATURE_NAMES[fb[0]] || fb[0]) + "“. Es lässt sich im HUB installieren.");
    switch (b.type) {
      case "text": return { type: "text", html: sanitize(b.html || (b.src ? esc(b.src).replace(/\n/g, "<br>") : "")) };
      case "math": return { type: "math", src: s(b.src).replace(/^\s*\$+|\$+\s*$/g, "") };
      case "table": {
        const rows = Array.isArray(b.rows) && b.rows.length ? b.rows.map(r => (Array.isArray(r) ? r : [r]).map(c => sanitize(s(c)))) : [["", ""], ["", ""]];
        const w = Math.max(...rows.map(r => r.length)); rows.forEach(r => { while (r.length < w) r.push(""); });
        return { type: "table", rows, header: b.header !== false };
      }
      case "code": return { type: "code", lang: "python", src: s(b.src) };
      case "asm": return { type: "asm", src: s(b.src) };
      case "define": return { type: "define", kind: DEF_KINDS.some(k => k[0] === b.kind) ? b.kind : "def", term: s(b.term), html: sanitize(b.html) };
      case "logic": return { type: "logic", logic: Object.assign({ mode: "formula", src: s(b.src) }, b.vars ? { vars: s(b.vars) } : {}, b.out ? { out: s(b.out) } : {}) };
      case "file": return { type: "file", name: cleanFileName(b.name), text: s(b.text != null ? b.text : b.src) };
      case "plot": {
        const fns = (Array.isArray(b.fns) ? b.fns : b.src ? [b.src] : []).map(s).slice(0, 8);
        const r = Array.isArray(b.range) && b.range.length === 4 && b.range.every(v => isFinite(+v)) && +b.range[1] > +b.range[0] && +b.range[3] > +b.range[2] ? b.range.map(Number) : [-5, 5, -4, 6];
        return { type: "plot", plot: { fns, pts: s(b.points), x0: r[0], x1: r[1], y0: r[2], y1: r[3], grid: true, special: !!b.special, h: 360, title: s(b.title) } };
      }
      case "chart": {
        const rows = Array.isArray(b.rows) && b.rows.length ? b.rows.map(r => (Array.isArray(r) ? r : [r]).map(c => s(c).replace(/<[^>]*>/g, ""))) : [["", "Reihe 1"], ["A", "1"]];
        const kind = ["col", "bar", "line", "pie", "scatter"].includes(b.chart_kind) ? b.chart_kind : "col";
        return { type: "chart", chart: { kind, src: "own", rows, title: s(b.title), xlabel: s(b.xlabel), ylabel: s(b.ylabel), stacked: false, h: 320 } };
      }
      case "pagebreak": return { type: "pagebreak" };
    }
    throw new Error("Unbekannter Blocktyp „" + b.type + "“");
  }
  const BLOCK = { type: "object", properties: {
    type: { type: "string", enum: ["text", "math", "table", "define", "code", "file", "asm", "logic", "plot", "chart", "pagebreak"] },
    html: { type: "string", description: "text/define: einfaches HTML (b, i, u, s, h3, p, div, br, ul, ol, li, sub, sup, mark, code, span). Textstil mit <span style=\"…\">: color, background-color (Markierung, z. B. #fff176), font-size, font-family, font-weight, font-style, text-decoration" },
    src: { type: "string", description: "math: LaTeX, eine Formel pro Zeile, ohne $; code: Python; asm: AVR-Assembler für den Arduino Uno; logic: Funktionsgleichung, z. B. Y = (A ∧ B) ∨ ¬C" },
    rows: { type: "array", items: { type: "array", items: { type: "string" } }, description: "table: Zeilen mit Zellen (einfaches HTML); chart: erste Zeile Reihennamen (erste Zelle leer), danach Kategorie und Zahlen" },
    header: { type: "boolean", description: "table: erste Zeile ist Kopfzeile (Standard ja)" },
    kind: { type: "string", enum: ["def", "merke", "bsp", "wichtig", "gesetz"], description: "define: Art der Box" },
    term: { type: "string", description: "define: Begriff/Überschrift der Box" },
    name: { type: "string", description: "file: Dateiname, z. B. daten.txt (Python-Blöcke lesen sie mit open())" },
    text: { type: "string", description: "file: Inhalt" },
    vars: { type: "string", description: "logic: Eingangsvariablen, z. B. \"A B C\"" }, out: { type: "string", description: "logic: Name des Ausgangs" },
    fns: { type: "array", items: { type: "string" }, description: "plot: Funktionsterme, z. B. \"f(x) = 0.5x^2 - 2\", \"sin(x)\"" },
    points: { type: "string", description: "plot: Punkte, z. B. \"A(1|2); B(-3|0,5)\"" },
    range: { type: "array", items: { type: "number" }, description: "plot: [xmin, xmax, ymin, ymax]" },
    special: { type: "boolean", description: "plot: Nullstellen und Extrempunkte markieren" },
    chart_kind: { type: "string", enum: ["col", "bar", "line", "pie", "scatter"] },
    title: { type: "string" }, xlabel: { type: "string" }, ylabel: { type: "string" }
  }, required: ["type"] };
  function rerender(blocks, focus) {
    blocksEl.innerHTML = "";
    lastTextEl = null;
    blocks.forEach(b => blocksEl.appendChild(makeBlock(b)));
    scheduleSave(); updatePageMarks();
    const els = [...blocksEl.children];
    (focus || []).forEach((i, k) => { const el = els[i]; if (!el) return; el.classList.remove("ki-flash"); void el.offsetWidth; el.classList.add("ki-flash"); if (!k) el.scrollIntoView({ behavior: "smooth", block: "center" }); });
    collect();
  }
  function edit(fn) {
    const c = need(), n = c.blocks.length;
    const idx = i => { if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error("Index " + i + " gibt es nicht (0 bis " + (n - 1) + ")."); return i; };
    const r = fn(c.blocks, idx);
    rerender(c.blocks, r.focus);
    KI.note(r.msg);
    return "Erledigt: " + r.msg + ". Aktuelle Blockliste:\n" + outline();
  }

  const T = [];
  const tool = (level, name, description, properties, required, run) => T.push({ level, name, description, schema: { type: "object", properties: properties || {}, required: required || [] }, run });
  tool("sehen", "mitschrift_lesen", "Liest die geöffnete Mitschrift mit allen Blöcken (Index, Typ, Inhalt).", {}, [], docText);
  tool("dokument", "bloecke_einfuegen", "Fügt neue Blöcke in die geöffnete Mitschrift ein.", { nach: { type: "integer", description: "Index des Blocks, nach dem eingefügt wird. -1 = ganz an den Anfang. Weglassen = ans Ende." }, bloecke: { type: "array", items: BLOCK } }, ["bloecke"], a => edit(blocks => {
    const list = (a.bloecke || []).map(normBlock); if (!list.length) throw new Error("Keine Blöcke angegeben.");
    const at = a.nach == null ? blocks.length : a.nach < 0 ? 0 : Math.min(blocks.length, a.nach + 1);
    blocks.splice(at, 0, ...list);
    return { focus: list.map((_, k) => at + k), msg: list.length + (list.length > 1 ? " Blöcke" : " Block") + " eingefügt" };
  }));
  tool("dokument", "block_ersetzen", "Ersetzt einen Block (Index aus der Blockliste) durch neuen Inhalt. Für Textstil oder kleine Änderungen den vorhandenen Inhalt übernehmen und nur das Nötige ändern.", { index: { type: "integer" }, block: BLOCK }, ["index", "block"], a => edit((blocks, idx) => {
    const i = idx(a.index); blocks[i] = Object.assign(normBlock(a.block), blocks[i].margin ? { margin: blocks[i].margin } : {});
    return { focus: [i], msg: "Block " + (i + 1) + " geändert" };
  }));
  tool("dokument", "bloecke_loeschen", "Löscht Blöcke anhand ihrer Indizes.", { indizes: { type: "array", items: { type: "integer" } } }, ["indizes"], a => edit((blocks, idx) => {
    const list = [...new Set((a.indizes || []).map(idx))].sort((x, y) => y - x);
    list.forEach(i => blocks.splice(i, 1)); if (!blocks.length) blocks.push({ type: "text", html: "" });
    return { focus: [], msg: list.length + (list.length > 1 ? " Blöcke" : " Block") + " gelöscht" };
  }));
  tool("dokument", "bloecke_verschieben", "Verschiebt einen Block an eine neue Stelle.", { von: { type: "integer" }, nach: { type: "integer", description: "neuer Index" } }, ["von", "nach"], a => edit((blocks, idx) => {
    const i = idx(a.von), [b] = blocks.splice(i, 1), to = Math.max(0, Math.min(blocks.length, a.nach)); blocks.splice(to, 0, b);
    return { focus: [to], msg: "Block verschoben" };
  }));
  tool("dokument", "randnotiz_setzen", "Setzt oder entfernt (leerer Text) die Randnotiz eines Blocks.", { index: { type: "integer" }, text: { type: "string" } }, ["index", "text"], a => edit((blocks, idx) => {
    const i = idx(a.index); if (a.text) blocks[i].margin = sanitize(esc(a.text).replace(/\n/g, "<br>")); else delete blocks[i].margin;
    return { focus: [i], msg: "Randnotiz geändert" };
  }));
  tool("dokument", "kopf_aendern", "Ändert Fach, Überschrift und/oder Datum (JJJJ-MM-TT) der Mitschrift.", { fach: { type: "string" }, titel: { type: "string" }, datum: { type: "string" } }, [], a => {
    need();
    if (a.fach != null) document.getElementById("fach").value = current.fach = String(a.fach);
    if (a.titel != null) document.getElementById("titel").value = current.titel = String(a.titel);
    if (a.datum != null && /^\d{4}-\d{2}-\d{2}$/.test(a.datum)) document.getElementById("datum").value = current.datum = a.datum;
    scheduleSave(); KI.note("Kopf geändert"); return "Fach: " + current.fach + ", Überschrift: " + current.titel + ", Datum: " + current.datum;
  });
  tool("ordner", "mitschrift_oeffnen", "Öffnet eine Mitschrift (.mitschrift) aus dem Ordner. Danach beziehen sich die Block-Werkzeuge auf sie.", { pfad: { type: "string" } }, ["pfad"], async a => {
    const p = String(a.pfad || "").split(/[\\/]+/).filter(Boolean);
    await openPath(p); KI.docChanged(); return inDoc() ? docText() : "Konnte „" + a.pfad + "“ nicht öffnen.";
  });
  tool("ordner", "neue_mitschrift", "Legt eine neue Mitschrift im Ordner an (Unterordner optional, z. B. das Fach) und öffnet sie.", { ordner: { type: "string" }, titel: { type: "string" }, fach: { type: "string" }, bloecke: { type: "array", items: BLOCK } }, [], async a => {
    const dir = String(a.ordner || "").split(/[\\/]+/).map(cleanName).filter(Boolean);
    if (dir.length) await ensureDir(dir);
    const n = newNote(a.fach != null ? String(a.fach) : dir.length ? dir[dir.length - 1] : "");
    n.titel = String(a.titel || "");
    if (Array.isArray(a.bloecke) && a.bloecke.length) n.blocks = a.bloecke.map(normBlock);
    await flushSave();
    const name = await uniqueName(dir, (cleanName(n.titel) || "Neue Mitschrift") + EXT);
    await writeFile([...dir, name], JSON.stringify({ app: "mitschriften", version: 2, ...n }));
    createdFiles.push([...dir, name]);
    await refreshAll(); await openPath([...dir, name]);
    KI.note("Mitschrift „" + name + "“ angelegt"); KI.docChanged();
    return "Angelegt und geöffnet: " + [...dir, name].join("/");
  });
  let createdFiles = [];

  KI.register({
    app: "Skriva", key: "skriva",
    about: "Skriva ist ein Programm für Vorlesungs-Mitschriften. Eine Mitschrift besteht aus Blöcken: text (HTML), math (LaTeX), table, define (Erklärungsbox: Definition, Merke, Beispiel, Wichtig, Gesetz), code (Python, läuft im Block), file (Textdatei für Python-Blöcke), asm (AVR-Assembler mit Arduino-Simulation), " +
      "logic (Wahrheitstabelle), plot (Koordinatensystem), chart (Diagramm), pagebreak. Bilder und Zeichnungen kannst du nicht erzeugen (Zeichnungen macht Diaplot). " +
      "Bei Aufgaben aus dem Stoff des Nutzers hilfst du beim Verstehen: erkläre Schritt für Schritt statt nur Ergebnisse zu liefern, wenn er lernen will. Um die geöffnete Mitschrift zu ändern, benutze die Block-Werkzeuge, nicht datei_schreiben.",
    hint: "Frag etwas zu deinem Stoff oder lass dir beim Schreiben helfen: zusammenfassen, erklären, Formeln, Tabellen, Lernkarten-Texte.",
    doc: () => inDoc() ? (current.titel || current.path.join("/")) : null,
    view: () => inDoc() ? docText() : "Gerade ist keine Mitschrift geöffnet.",
    tools: T,
    snapshot() { createdFiles = []; if (!inDoc()) return null; collect(); return { path: current.path.slice(), blocks: JSON.parse(JSON.stringify(current.blocks)), fach: current.fach, titel: current.titel, datum: current.datum }; },
    async restore(u) {
      for (const p of createdFiles) { try { await removeEntry(p); } catch (e) {} }
      if (createdFiles.length) { createdFiles = []; await refreshAll(); }
      if (!u) return;
      if (!inDoc() || pkey(current.path) !== pkey(u.path)) await openPath(u.path);
      if (!inDoc()) throw new Error("Die Mitschrift ist nicht mehr da.");
      current.fach = u.fach; current.titel = u.titel; current.datum = u.datum;
      document.getElementById("fach").value = u.fach; document.getElementById("titel").value = u.titel; document.getElementById("datum").value = u.datum;
      current.blocks = JSON.parse(JSON.stringify(u.blocks));
      rerender(current.blocks);
    },
    files: {
      list: async p => { if (!Drive.kind) throw new Error("Es ist kein Ordner geöffnet."); return (await listDir(p)).map(e => ({ name: e.name, kind: e.kind })); },
      read: async p => { let t; try { t = await readText(p); } catch (e) { if (/NotFound|not found|nicht gefunden/i.test(e.name + e.message) || !e.name || e.name === "TypeError") { const er = new Error("Nicht gefunden."); er.name = "NotFoundError"; throw er; } throw e; }
        if (t.slice(0, 8000).includes("\u0000") || (t.slice(0, 8000).match(/\uFFFD/g) || []).length > 20) throw new Error("Das ist keine Textdatei.");
        return t; },
      write: async (p, t) => { if (current && pkey(current.path) === pkey(p)) throw new Error("Das ist die geöffnete Mitschrift. Ändere sie mit den Block-Werkzeugen."); await writeFile(p, t); },
      remove: async p => { if (current && pkey(current.path) === pkey(p)) throw new Error("Die geöffnete Mitschrift kann die KI nicht löschen."); await removeEntry(p); },
      mkdir: p => ensureDir(p),
      changed: () => refreshAll()
    }
  });
})();
