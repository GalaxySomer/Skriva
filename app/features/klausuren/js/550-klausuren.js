"use strict";

/* ================= Lernen & Klausuren: Lern-Timer je Fach, Probeklausuren mit Zeitlimit, Statistik ================= */
const Klausuren = (() => {
  const FILE = [".mitschriften-klausuren.json"], OLD_CU = [".mitschriften-catchup.json"], PHOTO_DIR = [".skriva-klausuren"];
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const pd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addD = (s, n) => { const x = pd(s); x.setDate(x.getDate() + n); return iso(x); };
  const DS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const NOFACH = "ohne Fach";
  const minTxt = m => { m = Math.round(m); return m >= 60 ? Math.floor(m / 60) + " Std. " + (m % 60 ? m % 60 + " Min." : "") : m + " Min."; };
  const hhmm = ts => { const d = new Date(ts); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const clockTxt = ms => { ms = Math.max(0, ms); const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600); return (h ? h + ":" : "") + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60); };
  const num = v => { const x = parseFloat(String(v == null ? "" : v).replace(",", ".")); return isFinite(x) ? x : null; };
  const fmt = (x, d = 1) => x == null ? "–" : String(Math.round(x * 10 ** d) / 10 ** d).replace(".", ",");

  /* ---------- Daten ---------- */
  let set = null;
  const blank = () => ({ app: "skriva-klausuren", version: 1, faecher: [], fach: "", block: 45, short: 10, long: 25, every: 3, free: false, total: 0,
    goalWk: 120, goalWe: 150, sessions: [], exams: [] });
  async function load() {
    if (set) return set;
    let d = null;
    try { d = JSON.parse(await readText(FILE)); } catch (e) {}
    if (!d) {
      // Lernzeiten und Timer-Einstellungen aus dem früheren Catch-up übernehmen
      try {
        const cu = JSON.parse(await readText(OLD_CU));
        d = { block: cu.block, short: cu.short, long: cu.long, every: cu.every, goalWk: cu.budWk, goalWe: cu.budWe,
          sessions: (cu.sessions || []).map(s => ({ id: uid(), date: s.date, start: s.start, end: s.end, fach: "", learn: s.learn || 0, pause: s.pause || 0, kind: "lernen" })) };
        Object.keys(d).forEach(k => d[k] == null && delete d[k]);
      } catch (e) {}
    }
    set = Object.assign(blank(), d || {});
    return set;
  }
  let saveT;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(async () => { try { await writeFile(FILE, JSON.stringify(set)); } catch (e) { toastKl("Lernen & Klausuren konnte nicht gespeichert werden: " + e.message); } }, 250);
  }
  async function saveNow() { clearTimeout(saveT); try { await writeFile(FILE, JSON.stringify(set)); } catch (e) { toastKl("Speichern fehlgeschlagen: " + e.message); } }

  // Alle bekannten Fächer: eigene, aus Mitschriften, Stundenplan, Lernzeiten und Klausuren
  function faecher() {
    const s = new Set();
    const add = x => { x = String(x || "").trim(); if (x) s.add(x); };
    (set.faecher || []).forEach(add);
    (notes || []).forEach(n => add(n.fach));
    try { const k = feat("Kalender") && Kalender._data(); if (k) k.lessons.forEach(l => add(l.title)); } catch (e) {}
    set.sessions.forEach(x => add(x.fach));
    set.exams.forEach(x => add(x.fach));
    return [...s].sort((a, b) => a.localeCompare(b, "de"));
  }

  /* ---------- Lern-Timer: läuft im Hintergrund weiter, auch wenn die Ansicht zu ist ---------- */
  const TIPS = ["Steh kurz auf und streck dich.", "Trink ein Glas Wasser.", "Schau 20 Sekunden aus dem Fenster in die Ferne.", "Lüfte kurz den Raum.",
    "Geh ein paar Schritte, am besten ohne Handy.", "Atme ein paar Mal tief durch.", "Lockere Schultern und Nacken.", "Iss etwas Kleines, z. B. Obst oder Nüsse."];
  function beep(f = 660) {
    try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = f; g.gain.value = .06; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .25); setTimeout(() => a.close(), 500); } catch (e) {}
  }
  function notify(text, title) {
    beep();
    try { if (window.Notification && Notification.permission === "granted" && document.hidden) new Notification(title || "Skriva", { body: text }); } catch (e) {}
    const w = document.getElementById("klTimer");
    if (w) { const n = w.querySelector(".klt-msg"); n.textContent = text; n.hidden = false; w.hidden = false; clearTimeout(n._t); n._t = setTimeout(() => { n.hidden = true; drawWidget(); }, 15000); }
  }
  const Timer = (() => {
    let st = null, iv = null, lastNotice = "";
    const key = () => "skriva-lernen-session-" + Drive.kind + "-" + Drive.name;
    const persist = () => lsSet(key(), st ? JSON.stringify(st) : "");
    function restore() {
      st = null;
      try { st = JSON.parse(lsGet(key()) || "null"); } catch (e) {}
      // War das Programm länger zu, wird die Session an der letzten Stelle angehalten statt weiterzuzählen
      if (st && !st.hold && Date.now() - (st.seen || 0) > 10 * 60000) { st.hold = st.seen || Date.now(); persist(); }
      if (st) startTicking(); else draw();
    }
    const lenOf = ph => st.cfg.free ? Infinity : (ph === "learn" ? st.cfg.block : ph === "long" ? st.cfg.long : st.cfg.short) * 60000;
    function start(cfg, fach) {
      st = { start: Date.now(), date: today(), fach: fach || "", phase: "learn", phaseStart: Date.now(), blocks: 0, learned: 0, paused: 0, hold: null, cfg, seen: Date.now() };
      persist(); startTicking();
      try { if (window.Notification && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
    }
    function startTicking() { clearInterval(iv); iv = setInterval(tick, 1000); tick(); }
    function learnedMs() { if (!st) return 0; const now = st.hold || Date.now(); return st.learned + (st.phase === "learn" ? Math.max(0, now - st.phaseStart) : 0); }
    function pausedMs() { if (!st) return 0; const now = st.hold || Date.now(); return st.paused + (st.phase !== "learn" ? Math.max(0, now - st.phaseStart) : 0); }
    const nextPhase = () => st.blocks % st.cfg.every === 0 && st.cfg.long ? "long" : st.cfg.short ? "short" : "learn";
    function tick() {
      if (!st) return;
      const now = Date.now();
      if (!st.hold) {
        if (st.cfg.total && learnedMs() >= st.cfg.total * 60000) {
          notify("Geschafft! " + st.cfg.total + " Minuten " + (st.fach ? st.fach + " " : "") + "gelernt. Die Session ist beendet.", "Lern-Timer");
          if (st.phase === "learn") { st.learned = st.cfg.total * 60000; st.phaseStart = now; }
          stop(); return;
        }
        let changed = false;
        for (let k = 0; k < 50 && now - st.phaseStart >= lenOf(st.phase); k++) {
          const len = lenOf(st.phase);
          if (st.phase === "learn") { st.learned += len; st.blocks++; st.phase = nextPhase(); }
          else { st.paused += len; st.phase = "learn"; }
          st.phaseStart += len; changed = true;
        }
        if (changed) {
          persist();
          const t = st.phase === "learn" ? "Pause vorbei, weiter geht’s mit dem nächsten Lernblock (" + st.cfg.block + " Min.)."
            : (st.phase === "long" ? "Lange Pause, " + st.cfg.long : "Kurze Pause, " + st.cfg.short) + " Minuten. " + TIPS[st.blocks % TIPS.length];
          if (t !== lastNotice) { lastNotice = t; notify(t, "Lern-Timer"); }
        }
      }
      if (now - (st.seen || 0) > 5000) { st.seen = now; persist(); }
      draw();
    }
    function hold() { if (!st || st.hold) return; st.hold = Date.now(); persist(); draw(); }
    function resume() { if (!st || !st.hold) return; const d = Date.now() - st.hold; st.phaseStart += d; st.paused += d; st.hold = null; st.seen = Date.now(); persist(); tick(); }
    function skip() {
      if (!st || st.cfg.free) return;
      if (st.hold) resume();
      const now = Date.now(), el = now - st.phaseStart;
      if (st.phase === "learn") { st.learned += el; st.blocks++; st.phase = nextPhase(); }
      else { st.paused += el; st.phase = "learn"; }
      st.phaseStart = now; persist(); tick();
    }
    function stop() {
      if (!st) return null;
      if (st.hold) resume();
      const learn = Math.round(learnedMs() / 60000), pause = Math.round(pausedMs() / 60000);
      const rec = { id: uid(), date: st.date, start: hhmm(st.start), end: hhmm(Date.now()), fach: st.fach, learn, pause, kind: "lernen" };
      st = null; clearInterval(iv); persist();
      if (learn > 0) { set.sessions.push(rec); set.sessions = set.sessions.slice(-3000); save(); }
      draw(); refresh();
      return rec;
    }
    function setFach(f) { if (st) { st.fach = f; persist(); draw(); } }
    function draw() {
      drawWidget();
      document.querySelectorAll("[data-kl-live]").forEach(x => x.hidden = !st);
      document.querySelectorAll("[data-kl-idle]").forEach(x => x.hidden = !!st);
      if (!st) return;
      const now = st.hold || Date.now();
      const txt = st.cfg.free ? clockTxt(learnedMs()) : clockTxt(lenOf(st.phase) - (now - st.phaseStart));
      const ph = st.hold ? "⏸ Angehalten" : st.phase === "learn" ? "📚 Lernen" : st.phase === "long" ? "🌿 Lange Pause" : "☕ Pause";
      document.querySelectorAll("[data-kl-clock]").forEach(x => x.textContent = txt);
      document.querySelectorAll("[data-kl-phase]").forEach(x => x.textContent = ph + (st.fach ? " · " + st.fach : ""));
      document.querySelectorAll("[data-kl-sum]").forEach(x => x.textContent = Math.floor(learnedMs() / 60000) + " Min. gelernt" + (st.cfg.free ? "" : " · " + Math.floor(pausedMs() / 60000) + " Min. Pause · Block " + (st.blocks + (st.phase === "learn" ? 1 : 0))) + (st.cfg.total ? " · Ziel " + st.cfg.total + " Min." : ""));
      document.querySelectorAll("[data-kl-hold]").forEach(x => x.textContent = st.hold ? "▶ Weiter" : "⏸ Anhalten");
      document.querySelectorAll("[data-kl-skip]").forEach(x => x.hidden = !!st.cfg.free);
    }
    return { restore, start, hold, resume, skip, stop, setFach, state: () => st, learnedMs, pausedMs, draw, clock: () => { if (!st) return ""; const now = st.hold || Date.now(); return st.cfg.free ? clockTxt(learnedMs()) : clockTxt(lenOf(st.phase) - (now - st.phaseStart)); } };
  })();
  function learnedOn(date, fach) {
    let m = set.sessions.filter(s => s.date === date && (fach == null || (s.fach || "") === fach)).reduce((a, s) => a + (s.learn || 0), 0);
    const st = Timer.state();
    if (date === today() && st && (fach == null || st.fach === fach)) m += Math.floor(Timer.learnedMs() / 60000);
    return m;
  }

  /* ---------- Probeklausuren ---------- */
  const SCALES = {
    note: { name: "Note (1,0 = sehr gut)", lowBetter: true, min: 1, max: 6, table: [[95, 1.0], [90, 1.3], [85, 1.7], [80, 2.0], [75, 2.3], [70, 2.7], [65, 3.0], [60, 3.3], [55, 3.7], [50, 4.0], [0, 5.0]] },
    punkte15: { name: "Notenpunkte 0–15", lowBetter: false, min: 0, max: 15, table: [[95, 15], [90, 14], [85, 13], [80, 12], [75, 11], [70, 10], [65, 9], [60, 8], [55, 7], [50, 6], [45, 5], [40, 4], [33, 3], [27, 2], [20, 1], [0, 0]] },
    prozent: { name: "Prozent", lowBetter: false, min: 0, max: 100, table: null }
  };
  const noteTxt = x => (Math.abs(x * 10 - Math.round(x * 10)) < 1e-9 ? x.toFixed(1) : String(Math.round(x * 100) / 100)).replace(".", ",");
  const gradeTxt = ex => ex.grade == null ? "–" : ex.scale === "prozent" ? fmt(ex.grade, 2) + " %" : ex.scale === "punkte15" ? fmt(ex.grade, 2) + " P." : noteTxt(ex.grade);
  function suggest(ex, pct) {
    const S = SCALES[ex.scale] || SCALES.note;
    if (pct == null) return null;
    if (!S.table) return Math.round(pct * 100) / 100;
    return S.table.find(([p]) => pct >= p)[1];
  }
  const maxPts = ex => ex.tasks.reduce((a, t) => a + (num(t.max) || 0), 0);
  const gotPts = ex => ex.tasks.reduce((a, t) => a + (num(t.score) || 0), 0);
  const pctOf = ex => { const m = maxPts(ex); return m && ex.tasks.some(t => num(t.score) != null) ? 100 * gotPts(ex) / m : null; };
  const hasPhotos = ex => ex.tasks.some(t => t.abgabe === "foto");
  const writeEnd = ex => ex.startedAt ? Math.min(ex.deadline, ex.submittedAt || Infinity) : null;
  const photoEnd = ex => ex.startedAt ? (hasPhotos(ex) && !ex.photosDone ? writeEnd(ex) + (+ex.grace || 0) * 60000 : writeEnd(ex)) : null;
  function status(ex, now = Date.now()) {
    if (!ex.startedAt) return "entwurf";
    if (now < writeEnd(ex)) return "laeuft";
    if (now < photoEnd(ex)) return "fotos";
    return ex.gradedAt ? "bewertet" : "abgegeben";
  }
  const STATUS = { entwurf: ["Entwurf", "✎"], laeuft: ["läuft", "⏳"], fotos: ["Fotos hochladen", "📷"], abgegeben: ["zu bewerten", "🔒"], bewertet: ["bewertet", "✓"] };
  const runningExam = () => set && set.exams.find(e => ["laeuft", "fotos"].includes(status(e)));
  function newExam(fach) {
    return { id: uid(), titel: "", fach: fach || set.fach || "", dur: 90, grace: 10, scale: "note", sheet: null, created: Date.now(),
      tasks: [newTask()], startedAt: null, deadline: null, submittedAt: null, photosDone: false, gradedAt: null, grade: null, solutions: [], note: "", logged: false };
  }
  function newTask() { return { id: uid(), titel: "", text: "", max: 10, abgabe: "text", answer: "", photos: [], score: null, comment: "" }; }
  // Abgabe protokollieren: Bearbeitungszeit zählt als Lernzeit im Fach
  function finalize(ex) {
    if (ex.logged || !ex.startedAt || Date.now() < writeEnd(ex)) return;
    ex.logged = true;
    const end = writeEnd(ex), mins = Math.max(1, Math.round((end - ex.startedAt) / 60000));
    set.sessions.push({ id: uid(), date: iso(new Date(ex.startedAt)), start: hhmm(ex.startedAt), end: hhmm(end), fach: ex.fach, learn: mins, pause: 0, kind: "klausur", exam: ex.id });
    save();
  }

  // Fotos: verkleinert als JPEG im versteckten Ordner .skriva-klausuren/<Klausur>/
  const urls = new Map();
  async function shrink(file) {
    if (!/^image\//.test(file.type) || /gif|svg/.test(file.type)) return file;
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const b = await new Promise(res => c.toBlob(res, "image/jpeg", .85));
      return b && b.size < file.size ? b : file;
    } catch (e) { return file; }
  }
  async function storeFile(ex, file, prefix) {
    const dir = [...PHOTO_DIR, ex.id];
    await ensureDir(dir);
    const blob = await shrink(file);
    const ext = blob.type === "image/jpeg" ? ".jpg" : (file.name.match(/\.[a-z0-9]{2,5}$/i) || [".bin"])[0].toLowerCase();
    const name = prefix + "-" + uid() + ext;
    await writeFile([...dir, name], blob);
    return name;
  }
  async function urlOf(ex, name) {
    const k = ex.id + "/" + name;
    if (urls.has(k)) return urls.get(k);
    let b = await readBlob([...PHOTO_DIR, ex.id, name]);
    if (/\.pdf$/i.test(name) && b.type !== "application/pdf") b = new Blob([b], { type: "application/pdf" });
    const u = URL.createObjectURL(b);
    urls.set(k, u);
    return u;
  }
  async function dropFile(ex, name) { try { await removeEntry([...PHOTO_DIR, ex.id, name]); } catch (e) {} urls.delete(ex.id + "/" + name); }

  /* ---------- Oberfläche: Hilfen ---------- */
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const btnEl = (txt, tip, fn, cls) => { const k = el("button", cls || "", txt); if (tip) k.title = tip; k.onclick = e => { e.stopPropagation(); fn(e); }; return k; };
  const lab = (txt, ...c) => { const l = el("label"); l.append(txt, ...c); return l; };
  const box = () => document.getElementById("klView");
  function toastKl(text) { const m = el("div", "kl-toast", text); document.body.appendChild(m); setTimeout(() => m.remove(), 6000); }
  function fachSelect(value, onChange, withNone) {
    const s = el("select", "kl-fach");
    if (withNone) s.append(new Option("– Fach wählen –", ""));
    const list = faecher();
    if (value && !list.includes(value)) list.unshift(value);
    list.forEach(f => s.append(new Option(f, f)));
    s.append(new Option("＋ Neues Fach …", "\u0000new"));
    s.value = value || "";
    s.onchange = () => {
      if (s.value === "\u0000new") {
        const n = (prompt("Name des neuen Fachs:") || "").trim();
        if (n) { if (!set.faecher.includes(n)) set.faecher.push(n); save(); onChange(n); refresh(); }
        else s.value = value || "";
        return;
      }
      onChange(s.value);
    };
    return s;
  }
  function lightbox(src, pdf) {
    const o = el("div", "kl-light");
    const inner = pdf ? el("iframe") : el("img");
    inner.src = src;
    o.append(inner, btnEl("✕", "Schließen", () => o.remove(), "kl-light-x"));
    o.onclick = e => { if (e.target === o) o.remove(); };
    document.body.appendChild(o);
  }

  /* ---------- Ansicht ---------- */
  let tab = lsGet("skriva-kl-tab") || "lernen", openId = null, editMode = false, statRange = 7;
  function refresh() { if (document.body.dataset.mode === "kl") mount(); }
  async function mount() {
    const root = box();
    if (!root || !Drive.kind) return;
    await load();
    try { if (feat("Kalender")) await Kalender.load(); } catch (e) {}
    const scroller = root.parentElement, sc = scroller ? scroller.scrollTop : 0;
    const focus = document.activeElement && root.contains(document.activeElement) && document.activeElement.dataset.k;
    root.innerHTML = "";
    const head = el("div", "kl-head");
    head.append(el("h2", "", "🎓 Lernen & Klausuren"));
    const tabs = el("div", "kl-tabs");
    [["lernen", "⏱ Lernen"], ["klausuren", "📝 Probeklausuren"], ["statistik", "📊 Statistik"]].forEach(([id, t]) => {
      const b = btnEl(t, "", () => { tab = id; lsSet("skriva-kl-tab", id); if (id !== "klausuren") openId = null; mount(); }, tab === id ? "on" : "");
      tabs.appendChild(b);
    });
    head.appendChild(tabs);
    root.appendChild(head);
    if (tab === "lernen") viewLernen(root);
    else if (tab === "klausuren") { const ex = openId && set.exams.find(e => e.id === openId); if (ex) viewExam(root, ex); else viewExamList(root); }
    else viewStats(root);
    Timer.draw();
    if (scroller) scroller.scrollTop = sc;
    if (focus) { const f = root.querySelector("[data-k='" + focus + "']"); if (f) f.focus(); }
  }

  /* ---------- Lernen ---------- */
  function viewLernen(root) {
    const t = today();
    const ses = el("div", "kl-card kl-session");
    const idle = el("div", "kl-idle"); idle.dataset.klIdle = "";
    const live = el("div", "kl-live"); live.dataset.klLive = "";
    // Fach und Timer-Art
    const top = el("div", "kl-row");
    top.append(lab("Fach ", fachSelect(set.fach, f => { set.fach = f; save(); })));
    const mode = el("select");
    mode.append(new Option("Lernblöcke mit Pausen", "pomo"), new Option("Stoppuhr ohne Pausen", "free"));
    mode.value = set.free ? "free" : "pomo";
    mode.onchange = () => { set.free = mode.value === "free"; save(); mount(); };
    const total = el("select");
    [[0, "offen, bis ich stoppe"], [25, "25 Min."], [45, "45 Min."], [60, "1 Std."], [90, "1,5 Std."], [120, "2 Std."], [180, "3 Std."]].forEach(([v, l]) => total.append(new Option(l, String(v))));
    total.value = String(set.total || 0);
    total.onchange = () => { set.total = +total.value; save(); };
    top.append(lab("Timer ", mode), lab("Dauer ", total));
    const cfg = el("div", "kl-row kl-cfg");
    const n = (k, min, max, step, tip) => { const x = el("input"); x.type = "number"; x.min = min; x.max = max; x.step = step; x.value = set[k]; x.title = tip; x.onchange = () => { set[k] = Math.min(max, Math.max(min, +x.value || min)); x.value = set[k]; save(); }; return x; };
    if (!set.free) cfg.append(lab("Lernblock ", n("block", 5, 120, 5, "So lange lernst du am Stück"), " Min."), lab("kurze Pause ", n("short", 0, 30, 1, "Pause nach jedem Lernblock"), " Min."),
      lab("lange Pause ", n("long", 0, 60, 5, "Längere Pause nach mehreren Blöcken"), " Min. nach je "), lab("", n("every", 1, 8, 1, "Nach so vielen Blöcken kommt die lange Pause"), " Blöcken"));
    const ex = runningExam();
    const go = btnEl("▶ Lern-Timer starten", "Startet den Lern-Timer. Die Zeit wird dem gewählten Fach gutgeschrieben.", () => {
      if (!set.fach && !confirm("Kein Fach gewählt. Trotzdem starten? Die Zeit erscheint dann in der Statistik unter „" + NOFACH + "“.")) return;
      Timer.start({ block: +set.block, short: +set.short, long: +set.long, every: +set.every, free: !!set.free, total: +set.total || 0 }, set.fach);
      mount();
    }, "primary kl-go");
    if (ex) { go.disabled = true; go.title = "Während einer Probeklausur läuft kein Lern-Timer"; }
    idle.append(el("div", "kl-st", "Lern-Timer"), el("div", "kl-small", "Wähle ein Fach und starte. Die gelernte Zeit landet in der Statistik. Der Timer läuft weiter, auch wenn du in eine Mitschrift wechselst."), top, cfg, go);
    // laufend
    const clock = el("div", "kl-clock"); clock.dataset.klClock = "";
    const ph = el("div", "kl-ph"); ph.dataset.klPhase = "";
    const lsum = el("div", "kl-small"); lsum.dataset.klSum = "";
    const acts = el("div", "kl-acts");
    const hb = btnEl("⏸ Anhalten", "Anhalten oder fortsetzen", () => { const x = Timer.state(); if (x && x.hold) Timer.resume(); else Timer.hold(); }); hb.dataset.klHold = "";
    const sk = btnEl("⏭ Phase überspringen", "Direkt in die Pause bzw. zurück zum Lernen", () => Timer.skip()); sk.dataset.klSkip = "";
    acts.append(hb, sk, btnEl("⏹ Beenden", "Beenden und Lernzeit speichern", () => { const r = Timer.stop(); if (r) toastKl("Gespeichert: " + r.learn + " Min. " + (r.fach || NOFACH) + "."); }));
    const st = Timer.state();
    const chg = el("div", "kl-row");
    if (st) chg.append(lab("Fach ändern ", fachSelect(st.fach, f => { Timer.setFach(f); set.fach = f; save(); })));
    live.append(el("div", "kl-st", "Lern-Timer läuft"), ph, clock, lsum, acts, chg);
    ses.append(idle, live);
    root.appendChild(ses);

    // Heute
    const day = el("div", "kl-card");
    const goal = [0, 6].includes(new Date().getDay()) ? +set.goalWe : +set.goalWk, done = learnedOn(t);
    day.append(el("h3", "", "Heute"));
    const bar = el("div", "kl-bar"); const fill = el("i"); fill.style.width = Math.min(100, goal ? 100 * done / goal : 0) + "%"; bar.appendChild(fill);
    day.append(el("div", "kl-small", minTxt(done) + " gelernt" + (goal ? " von " + minTxt(goal) + " Tagesziel" : "")), bar);
    const byF = new Map();
    set.sessions.filter(s => s.date === t).forEach(s => byF.set(s.fach || NOFACH, (byF.get(s.fach || NOFACH) || 0) + s.learn));
    if (st) byF.set(st.fach || NOFACH, (byF.get(st.fach || NOFACH) || 0) + Math.floor(Timer.learnedMs() / 60000));
    if (byF.size) day.append(el("div", "kl-small", [...byF.entries()].sort((a, b) => b[1] - a[1]).map(([f, m]) => f + ": " + minTxt(m)).join(" · ")));
    const goals = el("details", "kl-more");
    goals.append(el("summary", "", "Tagesziel ändern"));
    const gn = k => { const x = el("input"); x.type = "number"; x.min = 0; x.max = 900; x.step = 15; x.value = set[k]; x.onchange = () => { set[k] = Math.max(0, +x.value || 0); save(); mount(); }; return x; };
    const gr = el("div", "kl-row");
    gr.append(lab("Mo–Fr ", gn("goalWk"), " Min."), lab("Sa/So ", gn("goalWe"), " Min."));
    goals.append(gr);
    day.append(goals);
    root.appendChild(day);

    // Letzte Einträge und Nachtragen
    const log = el("div", "kl-card");
    log.append(el("h3", "", "Letzte Lernzeiten"));
    const add = el("details", "kl-more");
    add.append(el("summary", "", "＋ Lernzeit nachtragen"));
    const ar = el("div", "kl-row");
    let af = set.fach || "";
    const ad = el("input"); ad.type = "date"; ad.value = t; ad.max = t;
    const am = el("input"); am.type = "number"; am.min = 1; am.max = 900; am.value = 45;
    ar.append(lab("Fach ", fachSelect(af, f => af = f, true)), lab("Datum ", ad), lab("Minuten ", am),
      btnEl("Hinzufügen", "", () => { const m = Math.round(+am.value); if (!(m > 0) || !ad.value) return; set.sessions.push({ id: uid(), date: ad.value, start: "", end: "", fach: af, learn: m, pause: 0, kind: "lernen", manual: true }); save(); mount(); }));
    add.append(ar);
    log.append(add);
    const recent = set.sessions.slice().sort((a, b) => (b.date + (b.end || "")).localeCompare(a.date + (a.end || ""))).slice(0, 12);
    if (!recent.length) log.append(el("div", "kl-hint", "Noch keine Lernzeiten."));
    const ul = el("ul", "kl-list");
    recent.forEach(s => {
      const li = el("li");
      li.append(el("span", "kl-ld", deDate(s.date) + (s.start ? ", " + s.start + "–" + s.end : "")),
        el("span", "kl-lf", (s.kind === "klausur" ? "📝 " : "") + (s.fach || NOFACH)), el("span", "kl-lm", minTxt(s.learn)),
        btnEl("✕", "Eintrag löschen", () => { if (!confirm("Diesen Eintrag (" + minTxt(s.learn) + ") löschen?")) return; set.sessions = set.sessions.filter(x => x !== s); save(); mount(); }, "kl-x"));
      ul.appendChild(li);
    });
    log.append(ul);
    root.appendChild(log);
  }

  /* ---------- Probeklausuren: Liste ---------- */
  function viewExamList(root) {
    const bar = el("div", "kl-row kl-top");
    bar.append(btnEl("＋ Neue Probeklausur", "Aufgaben, Punkte und Bearbeitungszeit festlegen", () => { const ex = newExam(); set.exams.push(ex); save(); openId = ex.id; editMode = true; mount(); }, "primary"));
    root.appendChild(bar);
    root.appendChild(el("div", "kl-small", "So geht’s: Aufgaben anlegen und Zeit festlegen, dann starten. Schreibst du im Programm, wird die Antwort nach Ablauf der Zeit gesperrt. Auf Papier gelöste Aufgaben lädst du als Foto hoch, dafür gibt es eine kurze Nachfrist. Danach bewertest du jede Aufgabe selbst und trägst die Gesamtnote ein."));
    if (!set.exams.length) { root.appendChild(el("div", "kl-hint", "Noch keine Probeklausur.")); return; }
    const groups = { aktiv: [], entwurf: [], fertig: [] };
    set.exams.forEach(ex => { const s = status(ex); (s === "entwurf" ? groups.entwurf : s === "bewertet" ? groups.fertig : groups.aktiv).push(ex); });
    [["aktiv", "Laufend und zu bewerten"], ["entwurf", "Entwürfe"], ["fertig", "Bewertet"]].forEach(([k, title]) => {
      if (!groups[k].length) return;
      const g = el("div", "kl-card");
      g.append(el("h3", "", title));
      groups[k].sort((a, b) => (b.startedAt || b.created) - (a.startedAt || a.created)).forEach(ex => {
        const s = status(ex), r = el("div", "kl-exam s-" + s);
        const body = el("div", "kl-body");
        body.append(el("div", "kl-tt", (ex.titel || "Probeklausur ohne Titel")), el("div", "kl-sub",
          [ex.fach || NOFACH, ex.dur + " Min.", ex.tasks.length + " Aufgabe(n), " + fmt(maxPts(ex), 2) + " Punkte", ex.startedAt ? "geschrieben am " + deDate(iso(new Date(ex.startedAt))) : ""].filter(Boolean).join(" · ")));
        const chip = el("span", "kl-chip c-" + s, STATUS[s][1] + " " + STATUS[s][0]);
        if (s === "laeuft") { chip.dataset.klExamLeft = ex.id; }
        const right = el("div", "kl-right");
        if (s === "bewertet") right.append(el("span", "kl-grade", gradeTxt(ex)), el("span", "kl-small", pctOf(ex) != null ? fmt(pctOf(ex), 2) + " %" : ""));
        right.append(chip);
        r.append(body, right);
        r.onclick = () => { openId = ex.id; editMode = false; mount(); };
        g.appendChild(r);
      });
      root.appendChild(g);
    });
  }

  /* ---------- Probeklausur: Entwurf, Schreiben, Bewerten ---------- */
  function viewExam(root, ex) {
    const s = status(ex);
    const bar = el("div", "kl-row kl-top");
    bar.append(btnEl("← Alle Probeklausuren", "", () => { openId = null; mount(); }));
    const chip = el("span", "kl-chip c-" + s, STATUS[s][1] + " " + STATUS[s][0]);
    bar.append(chip);
    root.appendChild(bar);
    if (s === "entwurf") return viewDraft(root, ex);
    if (s === "laeuft" || s === "fotos") return viewRun(root, ex, s);
    return viewGrade(root, ex, s);
  }

  function viewDraft(root, ex) {
    const c = el("div", "kl-card");
    const ti = el("input", "kl-title"); ti.placeholder = "Titel, z. B. Probeklausur Staatsrecht 1"; ti.value = ex.titel; ti.dataset.k = "titel";
    ti.oninput = () => { ex.titel = ti.value; save(); };
    const dur = el("input"); dur.type = "number"; dur.min = 1; dur.max = 600; dur.value = ex.dur;
    dur.onchange = () => { ex.dur = Math.max(1, Math.round(+dur.value || 60)); dur.value = ex.dur; save(); };
    const gr = el("input"); gr.type = "number"; gr.min = 0; gr.max = 60; gr.value = ex.grace; gr.title = "So lange darfst du nach dem Ende noch Fotos von Papier-Lösungen hochladen";
    gr.onchange = () => { ex.grace = Math.max(0, Math.round(+gr.value || 0)); gr.value = ex.grace; save(); };
    const sc = el("select");
    Object.entries(SCALES).forEach(([k, v]) => sc.append(new Option(v.name, k)));
    sc.value = ex.scale; sc.onchange = () => { ex.scale = sc.value; save(); };
    const row = el("div", "kl-row");
    row.append(lab("Fach ", fachSelect(ex.fach, f => { ex.fach = f; save(); }, true)), lab("Bearbeitungszeit ", dur, " Min."), lab("Nachfrist für Fotos ", gr, " Min."), lab("Bewertung ", sc));
    // Aufgabenblatt (PDF oder Bild), erst nach dem Start sichtbar
    const sheet = el("div", "kl-row");
    if (ex.sheet) sheet.append(el("span", "kl-small", "📎 Aufgabenblatt: " + ex.sheet.name + " (wird erst beim Start angezeigt)"), btnEl("Entfernen", "", async () => { await dropFile(ex, ex.sheet.file); ex.sheet = null; save(); mount(); }));
    else {
      const fi = el("input"); fi.type = "file"; fi.accept = "application/pdf,image/*"; fi.hidden = true;
      fi.onchange = async () => { const f = fi.files[0]; if (!f) return; try { ex.sheet = { name: f.name, file: await storeFile(ex, f, "blatt") }; save(); mount(); } catch (e) { toastKl("Datei konnte nicht gespeichert werden: " + e.message); } };
      sheet.append(fi, btnEl("📎 Aufgabenblatt anhängen (PDF/Bild)", "Optional. Es bleibt bis zum Start verborgen.", () => fi.click()));
    }
    c.append(ti, row, sheet);
    root.appendChild(c);

    const tl = el("div", "kl-card");
    tl.append(el("h3", "", "Aufgaben"));
    ex.tasks.forEach((tk, i) => {
      const r = el("div", "kl-task");
      const h = el("div", "kl-row");
      const tt = el("input", "kl-tt-in"); tt.placeholder = "Aufgabe " + (i + 1); tt.value = tk.titel; tt.dataset.k = "t" + tk.id;
      tt.oninput = () => { tk.titel = tt.value; save(); };
      const mx = el("input"); mx.type = "text"; mx.inputMode = "decimal"; mx.value = fmt(num(tk.max) || 0, 2); mx.className = "kl-pts"; mx.title = "Kommazahlen wie 2,5 gehen auch";
      mx.onchange = () => { tk.max = Math.max(0, num(mx.value) || 0); mx.value = fmt(tk.max, 2); save(); mount(); };
      const ab = el("select");
      ab.append(new Option("im Programm schreiben (wird gesperrt)", "text"), new Option("auf Papier, Foto hochladen", "foto"));
      ab.value = tk.abgabe; ab.onchange = () => { tk.abgabe = ab.value; save(); };
      h.append(el("b", "", (i + 1) + "."), tt, lab("Punkte ", mx), ab,
        btnEl("↑", "Nach oben", () => { if (!i) return; ex.tasks.splice(i - 1, 0, ex.tasks.splice(i, 1)[0]); save(); mount(); }),
        btnEl("✕", "Aufgabe löschen", () => { if (ex.tasks.length > 1 && (tk.text || tk.titel) && !confirm("Aufgabe löschen?")) return; ex.tasks.splice(i, 1); if (!ex.tasks.length) ex.tasks.push(newTask()); save(); mount(); }, "kl-x"));
      const tx = el("textarea", "kl-q"); tx.placeholder = "Aufgabenstellung (optional, z. B. wenn kein Aufgabenblatt angehängt ist)"; tx.value = tk.text; tx.rows = 2; tx.dataset.k = "q" + tk.id;
      tx.oninput = () => { tk.text = tx.value; save(); };
      r.append(h, tx);
      tl.append(r);
    });
    tl.append(el("div", "kl-row", null));
    tl.lastChild.append(btnEl("＋ Aufgabe", "", () => { ex.tasks.push(newTask()); save(); mount(); }), el("span", "kl-small", "Gesamt: " + fmt(maxPts(ex), 2) + " Punkte"));
    root.appendChild(tl);

    const go = el("div", "kl-card kl-startbox");
    go.append(el("div", "kl-small", "Beim Start läuft die Zeit ab sofort, auch wenn du Skriva schließt. Aufgabenstellungen kannst du danach nicht mehr ändern."),
      el("div", "kl-row", null));
    go.lastChild.append(
      btnEl("▶ Probeklausur starten (" + ex.dur + " Min.)", "", async () => {
        if (!ex.tasks.some(t => t.titel || t.text) && !ex.sheet) { if (!confirm("Es gibt weder Aufgabenstellungen noch ein Aufgabenblatt. Trotzdem starten?")) return; }
        if (!confirm("Probeklausur jetzt starten? Du hast " + ex.dur + " Minuten.")) return;
        if (Timer.state()) { const r = Timer.stop(); if (r && r.learn) toastKl("Lern-Timer beendet und gespeichert (" + r.learn + " Min.)."); }
        ex.startedAt = Date.now(); ex.deadline = ex.startedAt + ex.dur * 60000; ex.warned = false;
        await saveNow(); ensureTick(); mount();
        try { if (window.Notification && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
      }, "primary kl-go"),
      btnEl("Kopie anlegen", "Gleiche Aufgaben als neue Probeklausur", () => copyExam(ex)),
      btnEl("Löschen", "", () => deleteExam(ex), "kl-danger"));
    root.appendChild(go);
  }

  function copyExam(ex) {
    const n = newExam(ex.fach);
    Object.assign(n, { titel: ex.titel ? ex.titel + " (Wiederholung)" : "", dur: ex.dur, grace: ex.grace, scale: ex.scale,
      tasks: ex.tasks.map(t => Object.assign(newTask(), { titel: t.titel, text: t.text, max: t.max, abgabe: t.abgabe === "foto" ? "foto" : "text" })) });
    // Aufgabenblatt mitkopieren
    (async () => {
      if (ex.sheet) { try { const b = await readBlob([...PHOTO_DIR, ex.id, ex.sheet.file]); n.sheet = { name: ex.sheet.name, file: await storeFile(n, new File([b], ex.sheet.name, { type: b.type }), "blatt") }; } catch (e) {} }
      set.exams.push(n); save(); openId = n.id; tab = "klausuren"; mount();
    })();
  }
  async function deleteExam(ex) {
    if (!confirm("„" + (ex.titel || "Probeklausur") + "“ mit allen Antworten und Fotos löschen?" + (ex.logged ? "\nDie Bearbeitungszeit bleibt in der Lernstatistik." : ""))) return;
    try { await removeEntry([...PHOTO_DIR, ex.id]); } catch (e) {}
    set.exams = set.exams.filter(x => x !== ex); openId = null; save(); mount();
  }

  async function sheetView(ex, parent) {
    if (!ex.sheet) return;
    const d = el("details", "kl-sheet"); d.open = true;
    d.append(el("summary", "", "📎 Aufgabenblatt: " + ex.sheet.name));
    parent.appendChild(d);
    try {
      const u = await urlOf(ex, ex.sheet.file), pdf = /\.pdf$/i.test(ex.sheet.file);
      const v = pdf ? el("iframe", "kl-pdf") : el("img", "kl-img");
      v.src = u;
      if (!pdf) v.onclick = () => lightbox(u);
      d.append(v, btnEl("Groß anzeigen", "", () => lightbox(u, pdf)));
    } catch (e) { d.append(el("div", "kl-hint", "Aufgabenblatt nicht gefunden.")); }
  }
  // Eigene handschriftliche Lösung als Bilder oder PDFs, auch noch beim Bewerten hochladbar
  async function solutionView(ex, parent) {
    if (!Array.isArray(ex.solutions)) ex.solutions = [];
    const d = el("details", "kl-sheet"); d.open = true;
    d.append(el("summary", "", "📝 Meine handschriftliche Lösung" + (ex.solutions.length ? " · " + ex.solutions.length : "")));
    parent.appendChild(d);
    const fi = el("input"); fi.type = "file"; fi.accept = "image/*,application/pdf"; fi.multiple = true; fi.hidden = true;
    fi.onchange = async () => {
      for (const f of [...fi.files]) {
        try { ex.solutions.push(await storeFile(ex, f, "loesung")); } catch (e) { toastKl("Datei konnte nicht gespeichert werden: " + e.message); }
      }
      await saveNow(); mount();
    };
    const row = el("div", "kl-row");
    row.append(fi, btnEl("📷 Lösungsblätter hochladen", "Fotos oder Scans deiner ausgefüllten Lösung", () => fi.click()),
      el("span", "kl-small", ex.solutions.length ? "Ein Klick vergrößert." : "Noch nichts hochgeladen. Fotos oder Scans deiner ausgefüllten Lösungsblätter."));
    d.append(row);
    const strip = el("div", "kl-photos");
    d.append(strip);
    for (const name of ex.solutions) {
      const f = el("div", "kl-ph-item");
      try {
        const u = await urlOf(ex, name), pdf = /\.pdf$/i.test(name);
        if (pdf) f.append(btnEl("📄 PDF", "Anzeigen", () => lightbox(u, true)));
        else { const im = el("img"); im.src = u; im.onclick = () => lightbox(u); f.append(im); }
      } catch (e) { f.append(el("span", "kl-small", "fehlt")); }
      f.append(btnEl("✕", "Lösungsblatt entfernen", async () => {
        if (!confirm("Lösungsblatt entfernen?")) return;
        await dropFile(ex, name); ex.solutions = ex.solutions.filter(x => x !== name); save(); mount();
      }, "kl-x"));
      strip.appendChild(f);
    }
  }
  async function photoStrip(ex, tk, parent, canEdit) {
    const strip = el("div", "kl-photos");
    parent.appendChild(strip);
    for (const name of tk.photos) {
      const f = el("div", "kl-ph-item");
      try {
        const u = await urlOf(ex, name), pdf = /\.pdf$/i.test(name);
        if (pdf) f.append(btnEl("📄 PDF", "Anzeigen", () => lightbox(u, true)));
        else { const im = el("img"); im.src = u; im.onclick = () => lightbox(u); f.append(im); }
      } catch (e) { f.append(el("span", "kl-small", "fehlt")); }
      if (canEdit) f.append(btnEl("✕", "Foto entfernen", async () => {
        if (Date.now() >= photoEnd(ex)) return mount();
        await dropFile(ex, name); tk.photos = tk.photos.filter(x => x !== name); save(); mount();
      }, "kl-x"));
      strip.appendChild(f);
    }
    if (!tk.photos.length && !canEdit) strip.append(el("span", "kl-small", "Kein Foto hochgeladen."));
  }

  function viewRun(root, ex, s) {
    const head = el("div", "kl-card kl-runhead");
    const left = s === "laeuft" ? writeEnd(ex) - Date.now() : photoEnd(ex) - Date.now();
    const clock = el("div", "kl-clock" + (s === "laeuft" && left < 5 * 60000 ? " warn" : ""), clockTxt(left)); clock.dataset.klExamClock = ex.id;
    head.append(el("div", "kl-st", (ex.titel || "Probeklausur") + (ex.fach ? " · " + ex.fach : "")), clock,
      el("div", "kl-small", s === "laeuft" ? "Bearbeitungszeit bis " + hhmm(writeEnd(ex)) + ". Danach werden die Antworten gesperrt." + (hasPhotos(ex) ? " Fotos kannst du noch " + ex.grace + " Min. danach hochladen." : "")
        : "Die Zeit ist um, geschriebene Antworten sind gesperrt. Lade jetzt die Fotos deiner Papier-Lösungen hoch (bis " + hhmm(photoEnd(ex)) + ")."));
    const acts = el("div", "kl-acts");
    if (s === "laeuft") acts.append(btnEl("✓ Vorzeitig abgeben", "Die Zeit anhalten und abgeben", async () => {
      if (!confirm("Jetzt abgeben? Danach lassen sich die geschriebenen Antworten nicht mehr ändern.")) return;
      ex.submittedAt = Date.now(); finalize(ex); await saveNow(); mount();
    }, "primary"));
    else acts.append(btnEl("✓ Fotos fertig, zur Bewertung", "Upload abschließen", async () => {
      const miss = ex.tasks.filter(t => t.abgabe === "foto" && !t.photos.length).length;
      if (!confirm((miss ? miss + " Foto-Aufgabe(n) ohne Foto. " : "") + "Upload abschließen? Danach kannst du keine Fotos mehr hinzufügen.")) return;
      ex.photosDone = true; await saveNow(); mount();
    }, "primary"));
    head.append(acts);
    root.appendChild(head);
    sheetView(ex, root);
    ex.tasks.forEach((tk, i) => {
      const c = el("div", "kl-card kl-task");
      c.append(el("div", "kl-tt", (i + 1) + ". " + (tk.titel || "Aufgabe " + (i + 1)) + "  ·  " + fmt(num(tk.max) || 0, 2) + " P."));
      if (tk.text) c.append(el("div", "kl-qtext", tk.text));
      if (tk.abgabe === "text") {
        const ta = el("textarea", "kl-ans"); ta.value = tk.answer; ta.rows = 8; ta.dataset.k = "a" + tk.id; ta.spellcheck = false;
        ta.placeholder = s === "laeuft" ? "Deine Antwort …" : "";
        ta.readOnly = s !== "laeuft";
        ta.oninput = () => {
          if (Date.now() >= writeEnd(ex)) { ta.value = tk.answer; ta.readOnly = true; return; }
          tk.answer = ta.value; save();
        };
        c.append(ta);
        if (s !== "laeuft") c.append(el("div", "kl-small", "🔒 gesperrt"));
      } else {
        const can = Date.now() < photoEnd(ex);
        if (can) {
          const fi = el("input"); fi.type = "file"; fi.accept = "image/*,application/pdf"; fi.multiple = true; fi.hidden = true; fi.setAttribute("capture", "environment");
          fi.onchange = async () => {
            const files = [...fi.files];
            for (const f of files) {
              if (Date.now() >= photoEnd(ex)) { toastKl("Die Zeit für Fotos ist abgelaufen."); break; }
              try { tk.photos.push(await storeFile(ex, f, "a" + (i + 1))); } catch (e) { toastKl("Foto konnte nicht gespeichert werden: " + e.message); }
            }
            await saveNow(); mount();
          };
          c.append(fi, el("div", "kl-row", null));
          c.lastChild.append(btnEl("📷 Foto hochladen", "Ein oder mehrere Fotos bzw. Scans deiner Lösung", () => fi.click()),
            el("span", "kl-small", s === "laeuft" ? "Auf Papier lösen und Fotos jetzt oder in der Nachfrist hochladen." : "Nachfrist läuft."));
        }
        photoStrip(ex, tk, c, can);
      }
      root.appendChild(c);
    });
  }

  function viewGrade(root, ex, s) {
    const S = SCALES[ex.scale] || SCALES.note;
    const head = el("div", "kl-card");
    const used = Math.round((writeEnd(ex) - ex.startedAt) / 60000);
    head.append(el("div", "kl-st", (ex.titel || "Probeklausur") + (ex.fach ? " · " + ex.fach : "")),
      el("div", "kl-small", "Geschrieben am " + deDate(iso(new Date(ex.startedAt))) + ", " + hhmm(ex.startedAt) + "–" + hhmm(writeEnd(ex)) + " (" + used + " von " + ex.dur + " Min.). Geschriebene Antworten sind gesperrt. Fotos deiner handschriftlichen Lösung kannst du unten noch hochladen, bewerten jederzeit."));
    root.appendChild(head);
    sheetView(ex, root);
    const solBox = el("div"); root.appendChild(solBox);
    solutionView(ex, solBox);
    const sumEl = el("span", "kl-sumpts");
    const sugEl = el("span", "kl-small");
    const upd = () => {
      const p = pctOf(ex), sg = suggest(ex, p);
      sumEl.textContent = fmt(gotPts(ex), 2) + " / " + fmt(maxPts(ex), 2) + " Punkte" + (p != null ? " · " + fmt(p, 2) + " %" : "");
      sugEl.textContent = sg != null ? "Vorschlag nach Punkten: " + (ex.scale === "prozent" ? fmt(sg, 2) + " %" : ex.scale === "punkte15" ? fmt(sg, 2) + " P." : noteTxt(sg)) : "";
      sugEl.dataset.v = sg == null ? "" : String(sg);
    };
    // Aufgaben lassen sich auch beim Bewerten anlegen, umbenennen und mit Höchstpunkten versehen,
    // z. B. wenn die Klausur nur als PDF angehängt war. Geschriebene Antworten bleiben gesperrt.
    const hasWork = tk => !!(tk.answer && tk.answer.trim()) || tk.photos.length > 0;
    ex.tasks.forEach((tk, i) => {
      const c = el("div", "kl-card kl-task");
      const h = el("div", "kl-row kl-gh");
      const sc = el("input", "kl-pts"); sc.type = "text"; sc.inputMode = "decimal"; sc.placeholder = "–"; sc.value = tk.score == null ? "" : fmt(tk.score, 2); sc.dataset.k = "s" + tk.id;
      sc.oninput = () => { const v = num(sc.value); tk.score = v == null ? null : Math.max(0, Math.min(num(tk.max) || 0, v)); save(); upd(); };
      sc.onblur = () => { sc.value = tk.score == null ? "" : fmt(tk.score, 2); };
      const tt = el("input", "kl-tt-in"); tt.placeholder = "Aufgabe " + (i + 1); tt.value = tk.titel; tt.dataset.k = "gt" + tk.id;
      tt.oninput = () => { tk.titel = tt.value; save(); };
      const mx = el("input", "kl-pts"); mx.type = "text"; mx.inputMode = "decimal"; mx.value = fmt(num(tk.max) || 0, 2); mx.dataset.k = "gm" + tk.id; mx.title = "Höchstpunktzahl der Aufgabe";
      mx.oninput = () => {
        const v = num(mx.value); if (v == null) return;
        tk.max = Math.max(0, v);
        if (tk.score != null && tk.score > tk.max) { tk.score = tk.max; sc.value = fmt(tk.score, 2); }
        save(); upd();
      };
      mx.onblur = () => { mx.value = fmt(num(tk.max) || 0, 2); };
      const tools = el("span", "kl-row kl-gtools");
      tools.append(lab("Punkte ", sc, " / ", mx),
        btnEl("↑", "Nach oben", () => { if (!i) return; ex.tasks.splice(i - 1, 0, ex.tasks.splice(i, 1)[0]); save(); mount(); }));
      if (!hasWork(tk)) tools.append(btnEl("✕", "Aufgabe löschen", () => {
        if (ex.tasks.length < 2) { toastKl("Eine Aufgabe muss bleiben."); return; }
        if ((tk.titel || tk.score != null || tk.comment) && !confirm("Aufgabe löschen?")) return;
        ex.tasks.splice(i, 1); save(); mount();
      }, "kl-x"));
      h.append(el("b", "", (i + 1) + "."), tt, tools);
      c.append(h);
      if (tk.text) c.append(el("div", "kl-qtext", tk.text));
      if (tk.abgabe === "text") { if (tk.answer || !tk.addedLate) c.append(el("div", "kl-answer", tk.answer || "(keine Antwort)")); }
      else if (tk.abgabe === "foto") photoStrip(ex, tk, c, false);
      const cm = el("textarea", "kl-comment"); cm.rows = 1; cm.placeholder = "Anmerkung zur Bewertung (optional)"; cm.value = tk.comment || ""; cm.dataset.k = "c" + tk.id;
      cm.oninput = () => { tk.comment = cm.value; save(); };
      c.append(cm);
      root.appendChild(c);
    });
    const addRow = el("div", "kl-row");
    addRow.append(btnEl("＋ Aufgabe", "Weitere Aufgabe zum Bewerten anlegen, z. B. aus dem Aufgabenblatt", () => {
      ex.tasks.push(Object.assign(newTask(), { abgabe: "keine", addedLate: true })); save(); mount();
    }), el("span", "kl-small", "Aufgaben, Titel und Höchstpunkte kannst du hier noch anpassen. Geschriebene Antworten bleiben gesperrt."));
    root.appendChild(addRow);
    const g = el("div", "kl-card kl-gradebox");
    g.append(el("h3", "", "Gesamtbewertung"), el("div", "kl-row", null));
    const gi = el("input", "kl-gradein"); gi.type = "text"; gi.inputMode = "decimal"; gi.placeholder = ex.scale === "note" ? "z. B. 2,3" : ex.scale === "punkte15" ? "z. B. 11,5" : "z. B. 40,15";
    gi.value = ex.grade == null ? "" : ex.scale === "note" ? noteTxt(ex.grade) : fmt(ex.grade, 2); gi.dataset.k = "grade";
    const nt = el("textarea", "kl-comment"); nt.rows = 2; nt.placeholder = "Notiz: Was lief gut, was übst du noch?"; nt.value = ex.note || ""; nt.dataset.k = "note";
    nt.oninput = () => { ex.note = nt.value; save(); };
    g.lastChild.append(sumEl, lab(S.name + " ", gi), btnEl("Vorschlag übernehmen", "Note aus den Punkten übernehmen", () => { if (sugEl.dataset.v) gi.value = ex.scale === "note" ? noteTxt(+sugEl.dataset.v) : fmt(+sugEl.dataset.v, 2); }), sugEl);
    g.append(nt, el("div", "kl-row", null));
    g.lastChild.append(btnEl(ex.gradedAt ? "✓ Bewertung aktualisieren" : "✓ Bewertung speichern", "Kommt in die Statistik", async () => {
      const v = num(gi.value);
      if (v == null || v < S.min || v > S.max) { alert("Bitte eine Gesamtbewertung zwischen " + fmt(S.min, 0) + " und " + fmt(S.max, 0) + " eingeben."); gi.focus(); return; }
      ex.grade = Math.round(v * 100) / 100; ex.gradedAt = Date.now(); await saveNow(); toastKl("Bewertung gespeichert."); mount();
    }, "primary"), btnEl("Kopie zum Wiederholen", "Gleiche Aufgaben als neue Probeklausur", () => copyExam(ex)), btnEl("Löschen", "", () => deleteExam(ex), "kl-danger"));
    root.appendChild(g);
    upd();
  }

  /* ---------- Statistik ---------- */
  function viewStats(root) {
    const t = today();
    const bar = el("div", "kl-row kl-top");
    const rs = el("select");
    [[7, "letzte 7 Tage"], [30, "letzte 30 Tage"], [90, "letzte 90 Tage"], [365, "letztes Jahr"]].forEach(([v, l]) => rs.append(new Option(l, String(v))));
    rs.value = String(statRange); rs.onchange = () => { statRange = +rs.value; mount(); };
    bar.append(lab("Zeitraum ", rs));
    root.appendChild(bar);
    const from = addD(t, -(statRange - 1));
    const st = Timer.state();
    const ses = set.sessions.filter(s => s.date >= from && s.date <= t).slice();
    if (st && st.date >= from) ses.push({ date: today(), fach: st.fach, learn: Math.floor(Timer.learnedMs() / 60000), kind: "lernen" });

    // Lernzeit je Tag bzw. Woche
    const c1 = el("div", "kl-card");
    const sum = ses.reduce((a, s) => a + s.learn, 0), exm = ses.filter(s => s.kind === "klausur").reduce((a, s) => a + s.learn, 0);
    const daysWith = new Set(ses.filter(s => s.learn > 0).map(s => s.date)).size;
    c1.append(el("h3", "", "Lernzeit"), el("div", "kl-small", "Gesamt " + minTxt(sum) + (exm ? " (davon Probeklausuren " + minTxt(exm) + ")" : "") + " · an " + daysWith + " von " + statRange + " Tagen gelernt · Ø " + minTxt(sum / statRange) + " pro Tag"));
    const buckets = [];
    if (statRange <= 30) for (let i = statRange - 1; i >= 0; i--) { const d = addD(t, -i); buckets.push({ from: d, to: d, label: statRange <= 7 ? DS[pd(d).getDay()] : String(pd(d).getDate()), tip: deDate(d) }); }
    else for (let i = Math.ceil(statRange / 7) - 1; i >= 0; i--) { const to = addD(t, -i * 7), f = addD(to, -6); buckets.push({ from: f, to, label: deDate(f).slice(0, 5), tip: deDate(f) + "–" + deDate(to) }); }
    buckets.forEach(b => { b.m = ses.filter(s => s.date >= b.from && s.date <= b.to).reduce((a, s) => a + s.learn, 0); b.k = ses.filter(s => s.kind === "klausur" && s.date >= b.from && s.date <= b.to).reduce((a, s) => a + s.learn, 0); });
    const max = Math.max(30, ...buckets.map(b => b.m));
    const ch = el("div", "kl-chart" + (buckets.length > 14 ? " dense" : ""));
    buckets.forEach((b, i) => {
      const col = el("div", "kl-col"); col.title = b.tip + ": " + minTxt(b.m) + (b.k ? " (davon Probeklausur " + minTxt(b.k) + ")" : "");
      const stack = el("div", "kl-stack");
      const a = el("div", "kl-b"); a.style.height = (100 * (b.m - b.k) / max) + "%";
      const k = el("div", "kl-b exam"); k.style.height = (100 * b.k / max) + "%";
      stack.append(k, a);
      const showLbl = buckets.length <= 14 || i % Math.ceil(buckets.length / 10) === 0 || i === buckets.length - 1;
      col.append(el("span", "kl-cv", buckets.length <= 14 && b.m ? String(b.m) : ""), stack, el("span", "kl-cl", showLbl ? b.label : ""));
      ch.appendChild(col);
    });
    c1.append(ch);
    if (exm) { const lg = el("div", "kl-legend"); lg.innerHTML = "<span><i class='kl-sw'></i>Lernen</span><span><i class='kl-sw exam'></i>Probeklausuren</span>"; c1.append(lg); }
    root.appendChild(c1);

    // je Fach
    const c2 = el("div", "kl-card");
    c2.append(el("h3", "", "Lernzeit je Fach"));
    const per = new Map();
    ses.forEach(s => { const f = s.fach || NOFACH; const o = per.get(f) || { m: 0, k: 0, n: 0 }; o.m += s.learn; if (s.kind === "klausur") o.k += s.learn; o.n++; per.set(f, o); });
    const rows = [...per.entries()].filter(([, o]) => o.m > 0).sort((a, b) => b[1].m - a[1].m);
    if (!rows.length) c2.append(el("div", "kl-hint", "In diesem Zeitraum noch keine Lernzeit."));
    const pmax = Math.max(1, ...rows.map(r => r[1].m));
    rows.forEach(([f, o]) => {
      const r = el("div", "kl-frow");
      const b = el("div", "kl-fbar"); const i1 = el("i"); i1.style.width = (100 * (o.m - o.k) / pmax) + "%"; const i2 = el("i", "exam"); i2.style.width = (100 * o.k / pmax) + "%"; b.append(i1, i2);
      r.append(el("span", "kl-fn", f), b, el("span", "kl-fm", minTxt(o.m) + " · " + Math.round(100 * o.m / Math.max(1, sum)) + " %"));
      c2.append(r);
    });
    root.appendChild(c2);

    // Probeklausuren
    const c3 = el("div", "kl-card");
    c3.append(el("h3", "", "Probeklausuren"));
    const graded = set.exams.filter(e => e.gradedAt && e.grade != null).sort((a, b) => a.startedAt - b.startedAt);
    const open = set.exams.filter(e => status(e) === "abgegeben").length;
    if (open) c3.append(el("div", "kl-small", open + " Probeklausur(en) warten noch auf deine Bewertung."));
    if (!graded.length) { c3.append(el("div", "kl-hint", "Noch keine bewertete Probeklausur.")); root.appendChild(c3); return; }
    const byFach = new Map();
    graded.forEach(e => { const f = e.fach || NOFACH; (byFach.get(f) || byFach.set(f, []).get(f)).push(e); });
    const tbl = el("table", "kl-table");
    tbl.innerHTML = "<thead><tr><th>Fach</th><th>Anzahl</th><th>Ø Note</th><th>Beste</th><th>Letzte</th><th>Ø Punkte</th><th>Verlauf</th></tr></thead>";
    const tb = el("tbody");
    [...byFach.entries()].sort((a, b) => a[0].localeCompare(b[0], "de")).forEach(([f, list]) => {
      const tr = el("tr");
      const sc = list[list.length - 1].scale, same = list.filter(e => e.scale === sc), S = SCALES[sc] || SCALES.note;
      const avg = same.reduce((a, e) => a + e.grade, 0) / same.length;
      const best = same.slice().sort((a, b) => S.lowBetter ? a.grade - b.grade : b.grade - a.grade)[0];
      const pcts = list.map(pctOf).filter(x => x != null);
      const avgP = pcts.length ? pcts.reduce((a, x) => a + x, 0) / pcts.length : null;
      const cell = (txt, cls) => { const td = el("td", cls || "", txt); tr.appendChild(td); return td; };
      cell(f); cell(String(list.length));
      cell(sc === "prozent" ? fmt(avg, 2) + " %" : sc === "punkte15" ? fmt(avg, 2) + " P." : noteTxt(avg));
      cell(gradeTxt(best)); cell(gradeTxt(list[list.length - 1])); cell(avgP == null ? "–" : fmt(avgP, 2) + " %");
      cell("").appendChild(spark(list));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    c3.append(tbl);
    const ul = el("ul", "kl-list");
    graded.slice().reverse().forEach(e => {
      const li = el("li", "kl-click");
      li.append(el("span", "kl-ld", deDate(iso(new Date(e.startedAt)))), el("span", "kl-lf", (e.fach || NOFACH) + " · " + (e.titel || "Probeklausur")),
        el("span", "kl-lm", gradeTxt(e) + (pctOf(e) != null ? " · " + fmt(pctOf(e), 2) + " %" : "")));
      li.onclick = () => { tab = "klausuren"; lsSet("skriva-kl-tab", tab); openId = e.id; mount(); };
      ul.appendChild(li);
    });
    c3.append(el("h3", "", "Alle bewerteten"), ul);
    root.appendChild(c3);
  }
  // kleiner Verlauf: Prozent der Punkte (oder Note umgerechnet) je Klausur
  function spark(list) {
    const vals = list.map(e => { const p = pctOf(e); if (p != null) return p; const S = SCALES[e.scale] || SCALES.note; return S.lowBetter ? 100 * (S.max - e.grade) / (S.max - S.min) : 100 * (e.grade - S.min) / (S.max - S.min); });
    const w = 90, h = 24, n = vals.length;
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", w); svg.setAttribute("height", h); svg.setAttribute("class", "kl-spark");
    const pts = vals.map((v, i) => [n === 1 ? w / 2 : 4 + i * (w - 8) / (n - 1), h - 3 - (h - 6) * Math.max(0, Math.min(100, v)) / 100]);
    if (n > 1) { const pl = document.createElementNS(ns, "polyline"); pl.setAttribute("points", pts.map(p => p.join(",")).join(" ")); svg.appendChild(pl); }
    pts.forEach(([x, y], i) => { const c = document.createElementNS(ns, "circle"); c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", i === n - 1 ? 3 : 2); svg.appendChild(c); });
    const tl = document.createElementNS(ns, "title"); tl.textContent = "Verlauf in Prozent der Punkte"; svg.appendChild(tl);
    return svg;
  }

  /* ---------- Probeklausur-Uhr: zählt, warnt und sperrt ---------- */
  let examIv = null;
  function ensureTick() {
    clearInterval(examIv);
    if (!set || !set.exams.some(e => e.startedAt && !e.logged || ["laeuft", "fotos"].includes(status(e)))) { drawWidget(); return; }
    let last = new Map(set.exams.map(e => [e.id, status(e)]));
    examIv = setInterval(() => {
      if (!set) return;
      let changed = false;
      set.exams.forEach(ex => {
        const s = status(ex), was = last.get(ex.id);
        if (ex.startedAt && !ex.logged && Date.now() >= writeEnd(ex)) finalize(ex);
        if (s === "laeuft" && !ex.warned && writeEnd(ex) - Date.now() <= 5 * 60000) { ex.warned = true; save(); notify("Noch 5 Minuten für „" + (ex.titel || "Probeklausur") + "“.", "Probeklausur"); }
        if (was !== s) {
          changed = true;
          if (was === "laeuft") notify("Die Zeit ist um. " + (s === "fotos" ? "Lade jetzt die Fotos hoch (" + ex.grace + " Min.)." : "Die Antworten sind gesperrt."), "Probeklausur");
          else if (was === "fotos") notify("Die Nachfrist für Fotos ist vorbei. Du kannst jetzt bewerten.", "Probeklausur");
        }
      });
      last = new Map(set.exams.map(e => [e.id, status(e)]));
      // Uhren aktualisieren
      document.querySelectorAll("[data-kl-exam-clock]").forEach(x => {
        const ex = set.exams.find(e => e.id === x.dataset.klExamClock); if (!ex) return;
        const s = status(ex), left = s === "laeuft" ? writeEnd(ex) - Date.now() : photoEnd(ex) - Date.now();
        x.textContent = clockTxt(left); x.classList.toggle("warn", s === "laeuft" && left < 5 * 60000);
      });
      document.querySelectorAll("[data-kl-exam-left]").forEach(x => { const ex = set.exams.find(e => e.id === x.dataset.klExamLeft); if (ex) x.textContent = "⏳ noch " + clockTxt(writeEnd(ex) - Date.now()); });
      drawWidget();
      if (changed) { refresh(); if (!runningExam() && !set.exams.some(e => e.startedAt && !e.logged)) { clearInterval(examIv); drawWidget(); } }
    }, 1000);
    drawWidget();
  }

  /* ---------- Schwebende Anzeige, sichtbar in allen Ansichten ---------- */
  function widget() {
    if (document.getElementById("klTimer")) return;
    const w = el("div", "kl-timer"); w.id = "klTimer"; w.hidden = true;
    w.innerHTML = "<div class='klt-msg' hidden></div><div class='klt-row klt-learn'><span class='klt-ph'></span><span class='klt-clock'></span>" +
      "<button class='klt-hold'>⏸</button><button class='klt-skip' title='Phase überspringen'>⏭</button><button class='klt-stop' title='Beenden und Lernzeit speichern'>⏹</button></div>" +
      "<div class='klt-row klt-exam'><span class='klt-ph'>📝</span><span class='klt-ename'></span><span class='klt-clock klt-eclock'></span></div>";
    w.querySelector(".klt-hold").onclick = e => { e.stopPropagation(); const s = Timer.state(); if (s && s.hold) Timer.resume(); else Timer.hold(); };
    w.querySelector(".klt-skip").onclick = e => { e.stopPropagation(); Timer.skip(); };
    w.querySelector(".klt-stop").onclick = e => { e.stopPropagation(); const r = Timer.stop(); if (r) toastKl("Gespeichert: " + r.learn + " Min. " + (r.fach || NOFACH) + "."); };
    w.querySelector(".klt-learn").onclick = () => { tab = "lernen"; open(); };
    w.querySelector(".klt-exam").onclick = () => { const ex = runningExam(); if (ex) { tab = "klausuren"; openId = ex.id; } open(); };
    w.querySelector(".klt-msg").onclick = e => { e.stopPropagation(); e.target.hidden = true; drawWidget(); };
    w.title = "Lernen & Klausuren öffnen";
    document.body.appendChild(w);
  }
  function drawWidget() {
    const w = document.getElementById("klTimer");
    if (!w) return;
    const st = Timer.state(), ex = runningExam(), msg = !w.querySelector(".klt-msg").hidden;
    w.hidden = (!st && !ex && !msg) || document.body.dataset.mode === "welcome";
    const lr = w.querySelector(".klt-learn"), er = w.querySelector(".klt-exam");
    lr.hidden = !st; er.hidden = !ex;
    let title = "";
    if (st) {
      const ph = st.hold ? "⏸" : st.phase === "learn" ? "📚" : st.phase === "long" ? "🌿" : "☕";
      lr.querySelector(".klt-ph").textContent = ph + (st.fach ? " " + st.fach : "");
      lr.querySelector(".klt-clock").textContent = Timer.clock();
      lr.querySelector(".klt-hold").textContent = st.hold ? "▶" : "⏸";
      lr.querySelector(".klt-hold").title = st.hold ? "Weiter" : "Anhalten";
      lr.querySelector(".klt-skip").hidden = !!st.cfg.free;
      w.dataset.phase = st.hold ? "hold" : st.phase;
      title = ph + " " + Timer.clock();
    } else w.dataset.phase = "";
    if (ex) {
      const s = status(ex), left = s === "laeuft" ? writeEnd(ex) - Date.now() : photoEnd(ex) - Date.now();
      er.querySelector(".klt-ename").textContent = s === "laeuft" ? (ex.titel || "Probeklausur") : "Fotos hochladen";
      er.querySelector(".klt-eclock").textContent = clockTxt(left);
      er.classList.toggle("warn", s === "laeuft" && left < 5 * 60000);
      title = "📝 " + clockTxt(left);
    }
    if (title && document.body.dataset.mode !== "doc") document.title = title + " · Skriva";
    else if (!title && /^(📚|☕|⏸|🌿|📝) /.test(document.title)) document.title = "Skriva";
  }

  async function open() {
    await flushSave();
    if (!Drive.kind) return;
    setMode("kl");
    renderTree();
    const r = box(); if (r && !r.children.length) r.appendChild(el("div", "kl-hint", "Wird geladen …"));
    await mount();
  }
  document.getElementById("btnKl").onclick = () => open();

  // Beim Öffnen eines Ordners: Daten laden, Timer und laufende Probeklausuren fortsetzen
  async function ensure() {
    if (!Drive.kind) return;
    set = null; openId = null;
    urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
    await load();
    widget();
    Timer.restore();
    ensureTick();
    if (document.body.dataset.mode === "kl") mount();
  }
  return { ensure, open, refresh, load, Timer, status, _set: () => set };
})();
