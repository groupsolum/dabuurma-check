/* =====================================================================
   DABUURMA FARMS · BARN CHECKS MODULE
   Loaded by index.html after the main script. Uses its globals:
   sb, S, REF, esc, uid, render, fmtDT, loadRef, canBarn, isBarnMgr, viewOpsInner
===================================================================== */
const BARN_TZ = "America/Toronto";
const FREQS = [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["november", "November: winter prep"], ["april", "April: summer prep"], ["yearly", "Yearly"]];
const FREQ_SHORT = { daily: "Today", weekly: "Week", monthly: "Month", november: "Winter", april: "Summer", yearly: "Year" };
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/* ---------------- storage that never throws ---------------- */
const _mem = {};
function lsGet(k) { try { const v = localStorage.getItem(k); return v === null ? (_mem[k] ?? null) : v; } catch (_e) { return _mem[k] ?? null; } }
function lsSet(k, v) { _mem[k] = v; try { localStorage.setItem(k, v); } catch (_e) { /* memory only */ } }
function lsDel(k) { delete _mem[k]; try { localStorage.removeItem(k); } catch (_e) { /* ignore */ } }
function lsJson(k, d) { try { const v = lsGet(k); return v ? JSON.parse(v) : d; } catch (_e) { return d; } }

/* ---------------- dates, always Toronto time ---------------- */
function torKey(d) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-CA", { timeZone: BARN_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d || new Date())) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
}
const keyOf = iso => torKey(new Date(iso));
const addDays = (key, n) => { const d = new Date(key + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dowOf = key => new Date(key + "T12:00:00Z").getUTCDay();
const mondayOf = key => addDays(key, -((dowOf(key) + 6) % 7));
const niceDay = key => new Date(key + "T12:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const niceDate = key => new Date(key + "T12:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric" });
const bDT = iso => new Date(iso).toLocaleString("en-CA", { timeZone: BARN_TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const bTime = iso => new Date(iso).toLocaleTimeString("en-CA", { timeZone: BARN_TZ, hour: "numeric", minute: "2-digit" });
const agoIso = days => new Date(Date.now() - days * 864e5).toISOString();
function periodFor(freq, key) {
  if (freq === "daily") return "D:" + key;
  if (freq === "weekly") return "W:" + mondayOf(key);
  if (freq === "monthly") return "M:" + key.slice(0, 7);
  if (freq === "november") return "N:" + key.slice(0, 4);
  if (freq === "april") return "A:" + key.slice(0, 4);
  return "Y:" + key.slice(0, 4);
}

/* ---------------- state ---------------- */
const B = {
  tab: "checks", loaded: false, loading: false, error: "", syncing: false, syncError: "",
  ref: null, insp: [], defects: [], events: [],
  barnId: null, draft: null, lastCheck: null, noteFor: null,
  setupTab: "machines", editMachine: null,
  proc: { open: null, edit: null },
  rep: { from: "", to: "", person: "all", machine: "all", list: "all", rows: null, loading: false },
  rcpt: null,
};
const bQueue = () => lsJson("barn-queue", []);
const bQueueSave = q => lsSet("barn-queue", JSON.stringify(q));

async function pageAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}
const uniqById = rows => { const m = new Map(); rows.forEach(r => m.set(r.id, r)); return [...m.values()]; };

async function barnLoad() {
  if (B.loading) return;
  B.loading = true;
  try {
    const y = Number(torKey().slice(0, 4));
    const prep = [`N:${y}`, `N:${y - 1}`, `A:${y}`, `A:${y - 1}`, `Y:${y}`, `Y:${y - 1}`];
    const [machines, items, barns, tasks, settings, procs, insp, openDef, recentDef, ev1, ev2] = await Promise.all([
      pageAll(() => sb.from("barn_machines").select("*").order("sort")),
      pageAll(() => sb.from("barn_check_items").select("*").order("sort")),
      pageAll(() => sb.from("barn_barns").select("*").order("sort")),
      pageAll(() => sb.from("barn_tasks").select("*").order("sort")),
      pageAll(() => sb.from("barn_settings").select("*")),
      pageAll(() => sb.from("barn_processes").select("*").eq("deleted", false).order("title")),
      pageAll(() => sb.from("barn_inspections").select("*").gte("created_at", agoIso(70)).order("created_at", { ascending: false })),
      pageAll(() => sb.from("barn_defects").select("*").is("fixed_at", null).order("found_at", { ascending: false })),
      pageAll(() => sb.from("barn_defects").select("*").gte("found_at", agoIso(32)).order("found_at", { ascending: false })),
      pageAll(() => sb.from("barn_task_events").select("*").gte("created_at", agoIso(47)).order("created_at")),
      pageAll(() => sb.from("barn_task_events").select("*").in("period", prep).order("created_at")),
    ]);
    B.ref = { machines, items, barns, tasks, settings: settings[0] || {}, procs };
    B.insp = insp; B.defects = uniqById([...openDef, ...recentDef]); B.events = uniqById([...ev1, ...ev2]);
    B.error = "";
    lsSet("barn-cache-v1", JSON.stringify({ ref: B.ref, insp: B.insp.slice(0, 60), defects: B.defects, events: B.events }));
  } catch (e) {
    const c = lsJson("barn-cache-v1", null);
    if (c && !B.ref) { B.ref = c.ref; B.insp = c.insp; B.defects = c.defects; B.events = c.events; }
    if (!B.ref) B.error = (e && e.message) || "Could not load Barn Checks.";
  }
  B.loading = false; B.loaded = true;
  if (B.ref && !B.barnId) { const b = B.ref.barns.find(x => !x.retired); B.barnId = b ? b.id : null; }
}
async function barnEnter() {
  const first = !B.loaded;
  await barnLoad();
  if (S.screen === "barn" && (first || !B.draft)) { S._keepScroll = !first; render(); }
  barnSync();
}
async function barnRefresh() { await barnLoad(); if (S.screen === "barn") { S._keepScroll = true; render(); } }

/* ---------------- offline queue ---------------- */
async function barnSync() {
  if (B.syncing || !navigator.onLine) return;
  let q = bQueue();
  if (!q.length) return;
  B.syncing = true; B.syncError = "";
  let sent = 0, alert = false;
  for (const it of q.slice()) {
    try {
      let res;
      if (it.kind === "insp") { const row = { ...it.row }; delete row.user_id; res = await sb.from("barn_inspections").insert(row); }
      else if (it.kind === "event") { const row = { ...it.row }; delete row.user_id; res = await sb.from("barn_task_events").insert(row); }
      else res = await sb.rpc("barn_fix_defect", { p_id: it.id });
      if (res.error && res.error.code !== "23505") { B.syncError = res.error.message || "Could not send"; continue; }
      if (it.kind === "insp" && it.row.verdict !== "pass") alert = true;
      q = bQueue().filter(x => x.qid !== it.qid); bQueueSave(q); sent++;
    } catch (e) { B.syncError = (e && e.message) || "No signal"; }
  }
  B.syncing = false;
  if (alert) { try { sb.functions.invoke("barn-emails", { body: { action: "alert" } }).catch(() => {}); } catch (_e) { /* ignore */ } }
  if (sent) await barnRefresh();
}
window.addEventListener("online", () => barnSync());
setInterval(() => { if (navigator.onLine && S.user && canBarn(S.user)) barnSync(); }, 60000);

/* ---------------- derived data ---------------- */
const allInsp = () => [...bQueue().filter(x => x.kind === "insp").map(x => ({ ...x.row, id: "q-" + x.qid, pending: true })), ...B.insp];
const allEvents = () => [...B.events, ...bQueue().filter(x => x.kind === "event").map(x => x.row)];
function taskStates(events) {
  const m = new Map();
  for (const e of [...events].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    const k = e.task_id + "|" + e.period;
    const s = m.get(k) || { done: false, by: "", at: "", note: "", noteBy: "" };
    if (e.action === "done") { s.done = true; s.by = e.user_name || ""; s.at = e.created_at; }
    else if (e.action === "undone") { s.done = false; s.by = ""; s.at = ""; }
    if (e.action === "note") { s.note = e.note || ""; s.noteBy = e.user_name || ""; }
    m.set(k, s);
  }
  return m;
}
function openDefects() {
  const fixing = new Set(bQueue().filter(x => x.kind === "fix").map(x => x.id));
  const pend = [];
  bQueue().filter(x => x.kind === "insp").forEach(x => (x.row.answers || []).forEach(a => {
    if (a.value === "fail" || a.value === "low") pend.push({ id: "p-" + x.qid + a.item_id, pending: true, machine_id: x.row.machine_id, machine_name: x.row.machine_name, item_label: a.label, kind: a.value, no_go: a.no_go, note: a.note, found_by_name: x.row.user_name, found_at: x.row.created_at });
  }));
  return [...pend, ...B.defects.filter(d => !d.fixed_at && !fixing.has(d.id))];
}
const liveMachines = () => B.ref.machines.filter(m => !m.retired).sort((a, b) => a.sort - b.sort);
const itemsOf = mid => B.ref.items.filter(i => i.machine_id === mid && !i.retired).sort((a, b) => a.sort - b.sort);
const liveBarns = () => B.ref.barns.filter(b => !b.retired).sort((a, b) => a.sort - b.sort);
const tasksOf = (bid, freq) => B.ref.tasks.filter(t => t.barn_id === bid && !t.retired && (!freq || t.freq === freq)).sort((a, b) => a.sort - b.sort);
const shop = () => (B.ref.settings.repair_shop || "the repair shop");
function machineStatus(m) {
  const today = torKey(), wk = mondayOf(today);
  const c = allInsp().find(i => i.machine_id === m.id && (i.week_start || mondayOf(keyOf(i.created_at))) === wk);
  if (c) return c.verdict === "pass" ? ["ok", "Done"] : c.verdict === "defects" ? ["warn", "Defects"] : ["bad", "Do not operate"];
  const due = addDays(wk, (m.check_day + 6) % 7);
  if (today < due) return ["none", "Due " + DAY_NAMES[m.check_day]];
  return today === due ? ["due", "Due today"] : ["bad", "Overdue"];
}

/* ---------------- shell ---------------- */
function viewBarn() {
  if (!B.loaded || (B.loading && !B.ref)) return `<div class="loading"><div class="spin"></div> Loading Barn Checks…</div>`;
  if (!B.ref) return `<div class="shell"><div class="err" style="margin-top:16px">Barn Checks could not load: ${esc(B.error)}<br/>If this is the first time, an admin needs to run the database setup file.</div><button class="btn ghost" style="margin-top:12px" onclick="B.loaded=false;render();barnEnter()">Try again</button></div>`;
  if (B.draft) return viewBarnCheck();
  if (B.lastCheck) return viewBarnDone();
  const mgr = isBarnMgr(S.user);
  const tabs = [["checks", "Checks"], ["tasks", "Barn"], ["proc", "Processes"], ["report", "Report"]];
  if (mgr) tabs.push(["setup", "Set up"]);
  const q = bQueue().length;
  let html = `<div class="tabwrap"><div class="tabs">${tabs.map(([k, l]) => `<button class="${B.tab === k ? "on" : ""}" onclick="barnTab('${k}')">${l}</button>`).join("")}</div></div>`;
  html += `<div class="shell wide">`;
  if (q) html += `<div class="queue-pill" style="width:100%">⏳ ${q} item${q > 1 ? "s" : ""} waiting to send from this phone. ${navigator.onLine ? esc(B.syncError || "Sending now.") : "Sends automatically when signal is back."}</div>`;
  html += B.tab === "checks" ? viewBarnMachines() : B.tab === "tasks" ? viewBarnTasks() : B.tab === "proc" ? viewBarnProc() : B.tab === "report" ? viewBarnReport() : mgr ? viewBarnSetup() : "";
  return html + `</div>`;
}
function barnTab(k) { B.tab = k; B.noteFor = null; B.editMachine = null; B.proc.edit = null; render(); if (k === "report") loadActivity(); barnLoad().then(() => { if (S.screen === "barn" && B.tab === k && !B.draft && !document.activeElement?.matches?.("input,textarea,select")) { S._keepScroll = true; render(); } }); }

/* ---------------- tab: circle checks on barn machines ---------------- */
function viewBarnMachines() {
  const defs = openDefects();
  let html = `<div class="note-info" style="margin-top:12px">Every machine is checked once a week. Tap a machine to start its check.</div>`;
  html += liveMachines().map(m => {
    const [cls, label] = machineStatus(m);
    const n = defs.filter(d => d.machine_id === m.id).length;
    return `<button class="mach" onclick="startBarnCheck('${m.id}')">
      <div class="grow"><div class="nm">${esc(m.name)}</div><div class="dt">${esc(m.subtitle || "")}${m.subtitle ? " · " : ""}${itemsOf(m.id).length} items${n ? ` · <b style="color:var(--bad)">${n} open defect${n > 1 ? "s" : ""}</b>` : ""}</div></div>
      <span class="chip st-${cls}">${label}</span></button>`;
  }).join("") || `<div class="empty">No machines yet. A manager can add them under Set up.</div>`;
  html += `<div class="card"><label class="lbl">Open defects (${defs.length})</label>`;
  html += defs.map(d => `<div class="list-row"><div class="grow">
      <div class="nm">${esc(d.machine_name)}: ${esc(d.item_label)} ${d.no_go ? '<span class="chip st-bad">NO GO</span>' : ""}</div>
      <div class="dt">${d.kind === "low" ? "Low" : "Failed"} · ${esc(d.found_by_name || "")} · ${bDT(d.found_at)}${d.note ? " · " + esc(d.note) : ""}</div></div>
      ${d.pending ? `<span class="chip wait">Waiting for signal</span>` : `<button class="btn sm ghost" onclick="fixDefect('${d.id}')">${d.kind === "low" ? "Mark topped up" : "Mark fixed"}</button>`}</div>`).join("") || `<div class="dt" style="padding:6px 0">Nothing open.</div>`;
  return html + `</div>`;
}
function fixDefect(id) {
  const q = bQueue(); q.push({ qid: uid(), kind: "fix", id }); bQueueSave(q);
  S._keepScroll = true; render(); barnSync();
}
function startBarnCheck(mid) {
  const saved = lsJson("barn-draft-" + mid, null);
  B.draft = saved || { machineId: mid, hours: "", ans: {}, notes: {}, error: "" };
  B.draft.error = ""; render();
}
function saveDraft() { lsSet("barn-draft-" + B.draft.machineId, JSON.stringify(B.draft)); }
function setAns(id, v) { B.draft.ans[id] = v; B.draft.error = ""; saveDraft(); S._keepScroll = true; render(); }
function setNote(id, v) { B.draft.notes[id] = v; saveDraft(); }
function setHours(v) { B.draft.hours = v; saveDraft(); }
function cancelBarnCheck(discard) { if (discard) lsDel("barn-draft-" + B.draft.machineId); B.draft = null; render(); }
function viewBarnCheck() {
  const d = B.draft, m = B.ref.machines.find(x => x.id === d.machineId), items = itemsOf(d.machineId);
  const done = items.filter(i => d.ans[i.id]).length;
  let html = `<div class="shell"><div class="sticky-top">
    <div style="display:flex;align-items:center;gap:10px"><div class="grow" style="flex:1"><div class="disp" style="font-size:20px">${esc(m.name)}</div><div class="dt" style="color:var(--muted);font-size:13px">${done} of ${items.length} answered</div></div>
    ${m.has_hours ? `<div style="width:130px"><label class="lbl">Hour meter <span class="req-star">*</span></label><input class="inp" inputmode="decimal" placeholder="1042.3" value="${esc(d.hours)}" onchange="setHours(this.value)"/></div>` : ""}</div>
    <div class="bar"><i style="width:${items.length ? Math.round(100 * done / items.length) : 0}%"></i></div></div>`;
  let sec = null;
  items.forEach(it => {
    if ((it.section || "") !== sec) { sec = it.section || ""; if (sec) html += `<div class="sec-hd"><span class="badge">${esc(sec)}</span><div class="rule"></div></div>`; }
    const v = d.ans[it.id], lvl = it.answer_type === "level";
    html += `<div class="item"><p>${esc(it.label)}${it.no_go ? ' <span class="chip st-bad">NO GO</span>' : ""}${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ""}</p><div class="seg">` +
      (lvl ? `<button class="${v === "full" ? "on-good" : ""}" onclick="setAns('${it.id}','full')">Full</button><button class="${v === "half" ? "on-good" : ""}" onclick="setAns('${it.id}','half')">Half</button><button class="${v === "low" ? "on-oper" : ""}" onclick="setAns('${it.id}','low')">Low</button>`
        : `<button class="${v === "ok" ? "on-good" : ""}" onclick="setAns('${it.id}','ok')">OK</button><button class="${v === "fail" ? "on-bad" : ""}" onclick="setAns('${it.id}','fail')">Fail</button>`) + `</div>`;
    if (v === "fail") html += `<div class="err" style="margin-top:8px">${it.no_go ? "NO GO item. Do not operate this machine. " : ""}Report failed items to ${esc(shop())}.</div><input class="note-inp" placeholder="What is wrong? Required." value="${esc(d.notes[it.id] || "")}" onchange="setNote('${it.id}',this.value)"/>`;
    if (v === "low") html += `<div class="warn-box" style="margin-top:8px">Top up before running.</div><input class="note-inp" placeholder="Note (optional)" value="${esc(d.notes[it.id] || "")}" onchange="setNote('${it.id}',this.value)"/>`;
    html += `</div>`;
  });
  if (!items.length) html += `<div class="empty">This machine has no check items yet. A manager can add them under Set up.</div>`;
  html += `<div style="display:flex;gap:8px;margin-top:16px"><button class="btn ghost sm" onclick="cancelBarnCheck(false)">Save and finish later</button><button class="btn ghost sm" onclick="uiConfirm('Throw away this half finished check?').then(ok=>{if(ok)cancelBarnCheck(true)})">Discard</button></div>`;
  html += `</div><div class="submit-bar"><div class="in">${d.error ? `<div class="err" style="margin:0 0 8px">${esc(d.error)}</div>` : ""}<button class="btn" onclick="submitBarnCheck()">Submit check</button></div></div>`;
  return html;
}
function submitBarnCheck() {
  document.activeElement && document.activeElement.blur && document.activeElement.blur();
  const d = B.draft, m = B.ref.machines.find(x => x.id === d.machineId), items = itemsOf(d.machineId);
  if (m.has_hours && !String(d.hours).trim()) { d.error = "Enter the hour meter reading."; return render(); }
  const miss = items.find(i => !d.ans[i.id]);
  if (miss) { d.error = `Answer every item. Still open: "${miss.label}"`; S._keepScroll = true; return render(); }
  const noNote = items.find(i => d.ans[i.id] === "fail" && !(d.notes[i.id] || "").trim());
  if (noNote) { d.error = `Add a note for the failed item: "${noNote.label}"`; S._keepScroll = true; return render(); }
  const answers = items.map(i => ({ item_id: i.id, section: i.section || "", label: i.label, type: i.answer_type, value: d.ans[i.id], note: (d.notes[i.id] || "").trim(), no_go: !!i.no_go }));
  const verdict = answers.some(a => a.value === "fail" && a.no_go) ? "nogo" : answers.some(a => a.value === "fail" || a.value === "low") ? "defects" : "pass";
  const now = new Date().toISOString();
  const row = { client_id: uid(), machine_id: m.id, machine_name: m.name, hours: m.has_hours ? String(d.hours).trim() : "", verdict, week_start: mondayOf(keyOf(now)), answers, created_at: now, user_id: S.user.id, user_name: S.user.name };
  const q = bQueue(); q.push({ qid: row.client_id, kind: "insp", row }); bQueueSave(q);
  lsDel("barn-draft-" + m.id);
  B.draft = null; B.lastCheck = row; render(); barnSync();
}
function viewBarnDone() {
  const c = B.lastCheck, bad = c.answers.filter(a => a.value === "fail" || a.value === "low");
  const head = c.verdict === "pass" ? ["ok", "Check passed"] : c.verdict === "defects" ? ["warn", "Check saved with defects"] : ["bad", "Do not operate"];
  return `<div class="shell"><div class="success">
    <span class="chip st-${head[0]}" style="font-size:14px;padding:8px 14px">${head[1]}</span>
    <h2 class="disp">${esc(c.machine_name)}</h2>
    <div class="meta">${esc(c.user_name)} · ${bDT(c.created_at)}${c.hours ? " · " + esc(c.hours) + " hrs" : ""}</div>
    ${bad.length ? `<div class="card" style="text-align:left;width:100%">${bad.map(a => `<div class="list-row"><div class="grow"><div class="nm">${esc(a.label)}</div><div class="dt">${a.value === "low" ? "Low: top up before running" : "Failed"}${a.note ? " · " + esc(a.note) : ""}</div></div></div>`).join("")}</div>` : ""}
    ${c.answers.some(a => a.value === "fail") ? `<div class="flag-pill">Report failed items to ${esc(shop())}.</div>` : ""}
    <div class="note-info" style="max-width:380px">${navigator.onLine ? "Saved." : "No signal right now. This check is saved on your phone and sends by itself when signal is back."}</div>
    <button class="btn" style="max-width:300px;margin-top:18px" onclick="B.lastCheck=null;B.tab='checks';render()">Back to machines</button>
  </div></div>`;
}

/* ---------------- tab: barn tasks ---------------- */
function viewBarnTasks() {
  const barns = liveBarns(); if (!barns.length) return `<div class="empty">No barns yet. A manager can add one under Set up.</div>`;
  if (!barns.some(b => b.id === B.barnId)) B.barnId = barns[0].id;
  const today = torKey(), st = taskStates(allEvents());
  let html = barns.length > 1 ? `<div class="pillseg" style="margin-top:12px;width:max-content;max-width:100%">${barns.map(b => `<button class="${b.id === B.barnId ? "on" : ""}" onclick="B.barnId='${b.id}';render()">${esc(b.name)}</button>`).join("")}</div>` : `<div class="disp" style="font-size:20px;margin-top:14px">${esc(barns[0].name)}</div>`;
  html += `<div class="tally">${FREQS.map(([f]) => { const ts = tasksOf(B.barnId, f), p = periodFor(f, today); const n = ts.filter(t => st.get(t.id + "|" + p)?.done).length; return `<div class="${ts.length && n === ts.length ? "full" : ""}"><b>${n}/${ts.length}</b><span>${FREQ_SHORT[f]}</span></div>`; }).join("")}</div>`;
  FREQS.forEach(([f, label]) => {
    const ts = tasksOf(B.barnId, f); if (!ts.length) return;
    const p = periodFor(f, today);
    html += `<div class="sec-hd"><span class="badge">${label}</span><div class="rule"></div></div>`;
    ts.forEach(t => {
      const s = st.get(t.id + "|" + p) || {};
      html += `<div class="task ${s.done ? "done" : ""}"><button class="tick" aria-label="${s.done ? "Untick" : "Tick"} ${esc(t.label)}" onclick="toggleTask('${t.id}','${p}',${s.done ? 1 : 0})">${s.done ? "✓" : ""}</button>
        <div class="grow"><div class="nm">${esc(t.label)}</div>${t.hint ? `<div class="hint">${esc(t.hint)}</div>` : ""}
        ${s.done ? `<div class="dt">${esc(s.by)} · ${bDT(s.at)}</div>` : ""}
        ${s.note ? `<div class="tnote">${esc(s.note)} <span>(${esc(s.noteBy)})</span></div>` : ""}
        ${B.noteFor === t.id ? `<div class="add-inline"><input class="inp" id="noteInp" placeholder="Note" value="${esc(s.note || "")}"/><button class="btn sm" onclick="saveTaskNote('${t.id}','${p}')">Save</button></div>` : `<button class="linkbtn" onclick="B.noteFor='${t.id}';S._keepScroll=true;render();document.getElementById('noteInp')?.focus()">${s.note ? "Edit note" : "Add note"}</button>`}
        </div></div>`;
    });
  });
  return html;
}
function pushEvent(task_id, period, action, note) {
  const row = { client_id: uid(), task_id, period, action, note: note || "", created_at: new Date().toISOString(), user_id: S.user.id, user_name: S.user.name };
  const q = bQueue(); q.push({ qid: row.client_id, kind: "event", row }); bQueueSave(q);
  S._keepScroll = true; render(); barnSync();
}
function toggleTask(id, p, isDone) { pushEvent(id, p, isDone ? "undone" : "done"); }
function saveTaskNote(id, p) { const v = document.getElementById("noteInp").value.trim(); B.noteFor = null; if (!v) { S._keepScroll = true; return render(); } pushEvent(id, p, "note", v); }

/* ---------------- tab: processes ---------------- */
function viewBarnProc() {
  const mgr = isBarnMgr(S.user), P = B.proc;
  if (P.edit) return viewProcEdit();
  const procs = B.ref.procs.filter(p => !p.deleted);
  const cats = [...new Set(procs.map(p => p.category || "General"))].sort();
  let html = `<div style="display:flex;gap:8px;margin-top:12px"><input class="inp" placeholder="Search processes" oninput="procSearch(this.value)"/>${mgr ? `<button class="btn sm" style="white-space:nowrap" onclick="B.proc.edit={};render()">+ New</button>` : ""}</div>`;
  if (!procs.length) return html + `<div class="empty">No processes written yet.${mgr ? " Tap New to add the first one." : ""}</div>`;
  cats.forEach(c => {
    html += `<div class="proc-cat"><div class="sec-hd"><span class="badge">${esc(c)}</span><div class="rule"></div></div>`;
    procs.filter(p => (p.category || "General") === c).forEach(p => {
      const open = P.open === p.id, steps = Array.isArray(p.steps) ? p.steps : [];
      html += `<div class="sub-card proc" data-text="${esc((p.title + " " + p.summary + " " + c + " " + steps.join(" ")).toLowerCase())}">
        <button class="sub-head" onclick="B.proc.open=${open ? "null" : `'${p.id}'`};S._keepScroll=true;render()"><div style="flex:1;min-width:0"><div class="eq">${esc(p.title)}</div>${p.summary ? `<div class="meta">${esc(p.summary)}</div>` : ""}</div><span style="color:var(--muted)">${open ? "▴" : "▾"}</span></button>
        ${open ? `<div class="sub-body"><ol class="steps">${steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>
          ${p.safety ? `<div class="warn-box"><b>Safety:</b> ${esc(p.safety)}</div>` : ""}
          <div class="dt" style="margin-top:10px;font-size:13px;color:var(--muted)">Last updated by ${esc(p.updated_by_name || "")} · ${bDT(p.updated_at)}</div>
          ${mgr ? `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn sm ghost" onclick="editProc('${p.id}')">Edit</button><button class="btn sm ghost" onclick="delProc('${p.id}')">Delete</button></div>` : ""}</div>` : ""}</div>`;
    });
    html += `</div>`;
  });
  return html;
}
function procSearch(v) {
  v = v.trim().toLowerCase();
  document.querySelectorAll(".proc").forEach(el => { el.style.display = !v || el.dataset.text.includes(v) ? "" : "none"; });
  document.querySelectorAll(".proc-cat").forEach(c => { c.style.display = [...c.querySelectorAll(".proc")].some(el => el.style.display !== "none") ? "" : "none"; });
}
function editProc(id) { const p = B.ref.procs.find(x => x.id === id); B.proc.edit = { ...p, steps: [...(p.steps || [])] }; render(); }
function viewProcEdit() {
  const p = B.proc.edit;
  return `<div class="card"><label class="lbl">${p.id ? "Edit process" : "New process"}</label>
    <label class="lbl" style="margin-top:8px">Title</label><input class="inp" id="pTitle" value="${esc(p.title || "")}"/>
    <label class="lbl" style="margin-top:10px">Category</label><input class="inp" id="pCat" placeholder="Feeding, Cleaning, Safety" value="${esc(p.category || "")}"/>
    <label class="lbl" style="margin-top:10px">Short summary</label><input class="inp" id="pSum" value="${esc(p.summary || "")}"/>
    <label class="lbl" style="margin-top:10px">Steps, one per line</label><textarea class="inp" id="pSteps" rows="8">${esc((p.steps || []).join("\n"))}</textarea>
    <label class="lbl" style="margin-top:10px">Safety notes (optional)</label><textarea class="inp" id="pSafe" rows="3">${esc(p.safety || "")}</textarea>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn sm" onclick="saveProc()">Save</button><button class="btn sm ghost" onclick="B.proc.edit=null;render()">Cancel</button></div></div>`;
}
async function saveProc() {
  const g = id => document.getElementById(id).value.trim();
  const row = { title: g("pTitle"), category: g("pCat") || "General", summary: g("pSum"), steps: g("pSteps").split("\n").map(s => s.trim()).filter(Boolean), safety: g("pSafe"), updated_by_name: S.user.name, updated_at: new Date().toISOString() };
  if (!row.title) return uiAlert("Give the process a title.");
  const id = B.proc.edit.id;
  const { error } = id ? await sb.from("barn_processes").update(row).eq("id", id) : await sb.from("barn_processes").insert(row);
  if (error) return uiAlert(error.message);
  B.proc.edit = null; await barnRefresh();
}
async function delProc(id) {
  if (!(await uiConfirm("Delete this process? It stays in the activity log."))) return;
  const { error } = await sb.from("barn_processes").update({ deleted: true, updated_by_name: S.user.name, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return uiAlert(error.message);
  B.proc.open = null; await barnRefresh();
}

/* ---------------- tab: report ---------------- */
async function loadActivity() {
  const R = B.rep;
  if (!R.from) { R.to = torKey(); R.from = addDays(R.to, -30); }
  R.loading = true;
  try {
    R.rows = await pageAll(() => sb.from("barn_activity").select("id,at,user_name,action,entity,summary,ref_machine,ref_list")
      .gte("at", new Date(addDays(R.from, -1) + "T00:00:00Z").toISOString()).lt("at", new Date(addDays(R.to, 2) + "T00:00:00Z").toISOString()).order("at", { ascending: false }));
    R.rows = R.rows.filter(r => { const k = keyOf(r.at); return k >= R.from && k <= R.to; });
  } catch (_e) { R.rows = R.rows || []; }
  R.loading = false;
  if (S.screen === "barn" && B.tab === "report") { S._keepScroll = true; render(); }
}
function viewBarnReport() {
  const set = B.ref.settings;
  if (set.crew_sees_report === false && !isBarnMgr(S.user)) return `<div class="empty">The report is for managers and admins.</div>`;
  const today = torKey(), goLive = set.go_live || "2000-01-01", insp = allInsp(), st = taskStates(allEvents());
  const thisWk = mondayOf(today), weeks = []; for (let i = 7; i >= 0; i--) weeks.push(addDays(thisWk, -7 * i));
  const defs30 = B.defects.filter(d => keyOf(d.found_at) >= addDays(today, -30)).sort((a, b) => String(b.found_at).localeCompare(String(a.found_at)));
  const open = openDefects();

  let html = `<div class="sec-hd"><span class="badge">Machines: last 8 weeks</span><div class="rule"></div></div><div class="card" style="margin-top:10px">`;
  html += liveMachines().map(m => {
    let missed = 0;
    const sq = weeks.map(w => {
      const c = insp.find(i => i.machine_id === m.id && (i.week_start || mondayOf(keyOf(i.created_at))) === w);
      let cls = c ? (c.verdict === "pass" ? "ok" : c.verdict === "defects" ? "warn" : "bad") : "none";
      const before = addDays(w, 6) < goLive || addDays(w, 6) < keyOf(m.created_at || "2000-01-01T00:00:00Z");
      if (!c && before) cls = "na";
      if (!c && !before && w < thisWk) missed++;
      return `<i class="sq ${cls}" title="Week of ${niceDate(w)}: ${c ? c.verdict : before ? "before start" : "not checked"}"></i>`;
    }).join("");
    const od = open.filter(d => d.machine_id === m.id).length;
    return `<div class="list-row"><div class="grow"><div class="nm">${esc(m.name)}</div><div class="dt">${missed} missed week${missed === 1 ? "" : "s"} · ${od} open defect${od === 1 ? "" : "s"}</div></div><div class="sqs">${sq}</div></div>`;
  }).join("") || `<div class="dt">No machines.</div>`;
  html += `<div class="legend"><span><i class="sq ok"></i>Passed</span><span><i class="sq warn"></i>Defects</span><span><i class="sq bad"></i>No go</span><span><i class="sq none"></i>Not checked</span></div></div>`;

  html += `<div class="sec-hd"><span class="badge">Defects found, last 30 days</span><div class="rule"></div></div><div class="card" style="margin-top:10px">`;
  html += defs30.map(d => `<div class="list-row"><div class="grow"><div class="nm">${esc(d.machine_name)}: ${esc(d.item_label)}</div>
    <div class="dt">${bDT(d.found_at)} · ${esc(d.found_by_name || "")}${d.note ? " · " + esc(d.note) : ""}</div>
    ${d.fixed_at ? `<div class="dt">${d.kind === "low" ? "Topped up" : "Fixed"} by ${esc(d.fixed_by_name || "")} · ${bDT(d.fixed_at)}</div>` : ""}</div>
    <span class="chip ${d.fixed_at ? "st-ok" : "st-bad"}">${d.fixed_at ? (d.kind === "low" ? "Topped up" : "Fixed") : "Open"}</span></div>`).join("") || `<div class="dt" style="padding:6px 0">No defects in the last 30 days.</div>`;
  html += `</div>`;

  liveBarns().forEach(b => {
    const daily = tasksOf(b.id, "daily");
    html += `<div class="sec-hd"><span class="badge">${esc(b.name)}: daily tasks, last 14 days</span><div class="rule"></div></div><div class="card" style="margin-top:10px"><div class="days">`;
    for (let i = 13; i >= 0; i--) {
      const k = addDays(today, -i), n = daily.filter(t => st.get(t.id + "|D:" + k)?.done).length;
      const cls = k < goLive ? "na" : !daily.length ? "na" : n === daily.length ? "ok" : n === 0 ? (k === today ? "none" : "bad") : "warn";
      html += `<div class="day ${cls}" title="${niceDay(k)}"><b>${k < goLive ? "" : n + "/" + daily.length}</b><span>${Number(k.slice(8))}</span></div>`;
    }
    html += `</div></div>`;
    const yest = addDays(today, -1), lastWk = addDays(thisWk, -7), lastMo = addDays(today.slice(0, 8) + "01", -1).slice(0, 7);
    const yr = Number(today.slice(0, 4)), nYr = today >= `${yr}-12-01` ? yr : yr - 1, aYr = today >= `${yr}-05-01` ? yr : yr - 1;
    const blocks = [
      ["Missed yesterday", "daily", "D:" + yest, yest >= goLive],
      ["Missed last week", "weekly", "W:" + lastWk, addDays(lastWk, 6) >= goLive],
      ["Missed last month", "monthly", "M:" + lastMo, lastMo >= goLive.slice(0, 7)],
      [`Missed in winter prep ${nYr}`, "november", "N:" + nYr, `${nYr}-11-30` >= goLive],
      [`Missed in summer prep ${aYr}`, "april", "A:" + aYr, `${aYr}-04-30` >= goLive],
    ];
    html += `<div class="card"><label class="lbl">${esc(b.name)}: missed tasks</label>`;
    blocks.forEach(([label, f, p, counts]) => {
      const ts = tasksOf(b.id, f); if (!ts.length) return;
      const miss = counts ? ts.filter(t => !st.get(t.id + "|" + p)?.done) : [];
      html += `<div class="list-row"><div class="grow"><div class="nm">${label} <span class="chip ${!counts ? "st-none" : miss.length ? "st-bad" : "st-ok"}">${!counts ? "Before start date" : miss.length ? miss.length : "None"}</span></div>${miss.length ? `<div class="dt">${miss.map(t => esc(t.label)).join(" · ")}</div>` : ""}</div></div>`;
    });
    html += `</div>`;
    const doneRows = [];
    [today, yest].forEach(k => tasksOf(b.id).forEach(t => { const s = st.get(t.id + "|" + periodFor(t.freq, k)); if (s?.done && keyOf(s.at) === k) doneRows.push([s.at, t.label, s.by, t.freq]); }));
    const seen = new Set(); const uniq = doneRows.filter(r => { const k = r[0] + r[1]; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    html += `<div class="card"><label class="lbl">${esc(b.name)}: tasks done today and yesterday</label>${uniq.map(r => `<div class="list-row"><div class="grow"><div class="nm">${esc(r[1])}</div><div class="dt">${esc(r[2])} · ${bDT(r[0])}</div></div></div>`).join("") || `<div class="dt" style="padding:6px 0">None yet.</div>`}</div>`;
  });

  const who = {};
  insp.filter(i => keyOf(i.created_at) >= addDays(today, -30)).forEach(i => { (who[i.user_name] = who[i.user_name] || [0, 0])[0]++; });
  allEvents().filter(e => e.action === "done" && keyOf(e.created_at) >= addDays(today, -30)).forEach(e => { (who[e.user_name] = who[e.user_name] || [0, 0])[1]++; });
  html += `<div class="sec-hd"><span class="badge">Who did what, last 30 days</span><div class="rule"></div></div><div class="card" style="margin-top:10px">
    ${Object.entries(who).sort((a, b) => (b[1][0] + b[1][1]) - (a[1][0] + a[1][1])).map(([n, c]) => `<div class="list-row"><div class="grow"><div class="nm">${esc(n || "Unknown")}</div></div><div class="dt">${c[0]} circle check${c[0] === 1 ? "" : "s"} · ${c[1]} barn task${c[1] === 1 ? "" : "s"}</div></div>`).join("") || `<div class="dt">Nothing yet.</div>`}</div>`;

  const R = B.rep, rows = R.rows || [];
  const people = [...new Set(rows.map(r => r.user_name).filter(Boolean))].sort(), machs = [...new Set(rows.map(r => r.ref_machine).filter(Boolean))].sort();
  const shown = rows.filter(r => (R.person === "all" || r.user_name === R.person) && (R.machine === "all" || r.ref_machine === R.machine) && (R.list === "all" || r.ref_list === R.list));
  html += `<div class="sec-hd"><span class="badge">Activity</span><div class="rule"></div></div>
    <div class="filters"><input type="date" class="inp" value="${R.from}" onchange="B.rep.from=this.value;loadActivity()"/><input type="date" class="inp" value="${R.to}" onchange="B.rep.to=this.value;loadActivity()"/>
    <select class="inp" onchange="B.rep.person=this.value;S._keepScroll=true;render()"><option value="all">Everyone</option>${people.map(p => `<option ${R.person === p ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>
    <select class="inp" onchange="B.rep.machine=this.value;S._keepScroll=true;render()"><option value="all">All machines</option>${machs.map(p => `<option ${R.machine === p ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>
    <select class="inp" onchange="B.rep.list=this.value;S._keepScroll=true;render()"><option value="all">All task lists</option>${FREQS.map(([f, l]) => `<option value="${f}" ${R.list === f ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="card" style="margin-top:10px;padding:0;overflow-x:auto">${R.loading && !rows.length ? `<div class="loading" style="padding:20px"><div class="spin"></div></div>` : shown.length ? `<table class="tbl"><tr><th>When</th><th>Who</th><th>What</th></tr>${shown.slice(0, 400).map(r => `<tr><td style="white-space:nowrap">${bDT(r.at)}</td><td>${esc(r.user_name || "")}</td><td>${esc(r.summary)}</td></tr>`).join("")}</table>${shown.length > 400 ? `<div class="dt" style="padding:10px">Showing the newest 400 of ${shown.length}. Narrow the dates to see the rest.</div>` : ""}` : `<div class="dt" style="padding:14px">No activity for these filters.</div>`}</div>`;
  return html;
}

/* ---------------- tab: set up (managers and admins) ---------------- */
async function bSet(table, id, patch, rerender) {
  const { error } = await sb.from(table).update(patch).eq("id", id);
  if (error) return uiAlert(error.message);
  await barnLoad(); if (rerender) { S._keepScroll = true; render(); }
}
async function bAdd(table, row) {
  const { error } = await sb.from(table).insert(row);
  if (error) return uiAlert(error.message);
  await barnRefresh();
}
async function bMove(table, list, i, d) {
  const j = i + d; if (j < 0 || j >= list.length) return;
  const arr = list.slice(); [arr[i], arr[j]] = [arr[j], arr[i]];
  await Promise.all(arr.map((r, k) => r.sort === k ? null : sb.from(table).update({ sort: k }).eq("id", r.id)));
  await barnRefresh();
}
function viewBarnSetup() {
  const admin = S.user.role === "admin";
  const tabs = [["machines", "Machines"], ["tasks", "Barn tasks"]];
  if (admin) tabs.push(["settings", "Settings"]);   // people and email lists live in the Admin area
  if (!tabs.some(t => t[0] === B.setupTab)) B.setupTab = "machines";
  let html = `<div class="pillseg" style="margin-top:12px;max-width:100%;overflow-x:auto">${tabs.map(([k, l]) => `<button class="${B.setupTab === k ? "on" : ""}" onclick="B.setupTab='${k}';B.editMachine=null;render()">${l}</button>`).join("")}</div>`;
  if (B.setupTab === "machines") html += B.editMachine ? viewMachineEdit() : viewMachineList();
  else if (B.setupTab === "tasks") html += viewTaskSetup();
  else if (B.setupTab === "people") html += viewOpsInner();
  else if (B.setupTab === "emails") html += viewBarnEmails();
  else html += viewBarnSettings();
  return html + `<div class="note-info">Processes are added and edited on the Processes tab.${admin ? " People and the email lists are in the Admin area, on the switch in the green bar." : ""} Every change here is written to the activity log on the Report tab.</div>`;
}
function viewMachineList() {
  const ms = liveMachines();
  return `<div class="card"><label class="lbl">Machines</label>${ms.map((m, i) => `<div class="list-row"><div class="grow"><div class="nm">${esc(m.name)}</div><div class="dt">${esc(m.subtitle || "")}${m.subtitle ? " · " : ""}${itemsOf(m.id).length} items · due ${DAY_NAMES[m.check_day]}${m.has_hours ? "" : " · no hour meter"}</div></div>
      <button class="icon-btn mv" aria-label="Move up" onclick="bMove('barn_machines',liveMachines(),${i},-1)">▲</button><button class="icon-btn mv" aria-label="Move down" onclick="bMove('barn_machines',liveMachines(),${i},1)">▼</button>
      <button class="btn sm ghost" onclick="B.editMachine='${m.id}';render()">Edit</button></div>`).join("") || `<div class="dt">None yet.</div>`}
    <div class="add-inline"><input class="inp" id="newMach" placeholder="New machine name"/><button class="btn sm" onclick="addMachine()">+ Add</button></div></div>`;
}
async function addMachine() { const v = document.getElementById("newMach").value.trim(); if (!v) return; await bAdd("barn_machines", { name: v, sort: liveMachines().length }); }
function viewMachineEdit() {
  const m = B.ref.machines.find(x => x.id === B.editMachine), items = itemsOf(m.id), others = liveMachines().filter(x => x.id !== m.id), admin = S.user.role === "admin";
  const secs = [...new Set(items.map(i => i.section || "").filter(Boolean))];
  let html = `<button class="linkbtn" style="margin-top:12px" onclick="B.editMachine=null;render()">‹ All machines</button>
  <div class="card"><label class="lbl">Machine</label>
    <div class="row2"><div><label class="lbl">Name</label><input class="inp" value="${esc(m.name)}" onchange="if(this.value.trim())bSet('barn_machines','${m.id}',{name:this.value.trim()})"/></div>
    <div><label class="lbl">Subtitle</label><input class="inp" value="${esc(m.subtitle || "")}" onchange="bSet('barn_machines','${m.id}',{subtitle:this.value.trim()})"/></div></div>
    <div class="row2" style="margin-top:10px"><div><label class="lbl">Check due every</label><select class="inp" onchange="bSet('barn_machines','${m.id}',{check_day:Number(this.value)})">${DAY_NAMES.map((d, i) => `<option value="${i}" ${m.check_day === i ? "selected" : ""}>${d}</option>`).join("")}</select></div>
    <div style="display:flex;align-items:flex-end;padding-bottom:10px"><label class="chkbox"><input type="checkbox" ${m.has_hours ? "checked" : ""} onchange="bSet('barn_machines','${m.id}',{has_hours:this.checked})"/>Has an hour meter</label></div></div></div>
  <div class="ed-sec"><label class="lbl">Check items (${items.length})</label>`;
  html += items.map((it, i) => `<div class="ed-it2">
      <input class="inp" value="${esc(it.label)}" aria-label="Wording" onchange="if(this.value.trim())bSet('barn_check_items','${it.id}',{label:this.value.trim()})"/>
      <div class="row2"><input class="inp" placeholder="Section" list="secList" value="${esc(it.section || "")}" onchange="bSet('barn_check_items','${it.id}',{section:this.value.trim()},true)"/><input class="inp" placeholder="Hint (optional)" value="${esc(it.hint || "")}" onchange="bSet('barn_check_items','${it.id}',{hint:this.value.trim()})"/></div>
      <div class="ctl"><select class="inp" aria-label="Answer type" onchange="bSet('barn_check_items','${it.id}',{answer_type:this.value})"><option value="okfail" ${it.answer_type === "okfail" ? "selected" : ""}>OK / Fail</option><option value="level" ${it.answer_type === "level" ? "selected" : ""}>Full / Half / Low</option></select>
        <label class="chkbox"><input type="checkbox" ${it.no_go ? "checked" : ""} onchange="bSet('barn_check_items','${it.id}',{no_go:this.checked})"/>NO GO</label>
        ${others.length ? `<select class="inp" aria-label="Move to another machine" onchange="if(this.value)moveItem('${it.id}',this.value)"><option value="">Move to…</option>${others.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join("")}</select>` : ""}
        <button class="icon-btn mv" aria-label="Move up" onclick="bMove('barn_check_items',itemsOf('${m.id}'),${i},-1)">▲</button><button class="icon-btn mv" aria-label="Move down" onclick="bMove('barn_check_items',itemsOf('${m.id}'),${i},1)">▼</button>
        <button class="icon-btn del" aria-label="Remove item" onclick="uiConfirm('Remove this item? Past checks keep it.').then(ok=>{if(ok)bSet('barn_check_items','${it.id}',{retired:true},true)})">✕</button></div></div>`).join("");
  html += `<datalist id="secList">${secs.map(s => `<option value="${esc(s)}"></option>`).join("")}</datalist>
    <div class="ed-it2" style="border-bottom:none"><input class="inp" id="niLabel" placeholder="New item wording"/><div class="row2"><input class="inp" id="niSec" list="secList" placeholder="Section"/><select class="inp" id="niType"><option value="okfail">OK / Fail</option><option value="level">Full / Half / Low</option></select></div><button class="btn sm" onclick="addItem('${m.id}')">+ Add item</button></div>
    ${others.length && !items.length ? `<div class="add-inline"><select class="inp" id="copyFrom">${others.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join("")}</select><button class="btn sm ghost" style="white-space:nowrap" onclick="copyItems('${m.id}')">Copy items from</button></div>` : ""}</div>
  <div class="card"><label class="lbl">Move or retire</label>
    ${admin && typeof REF !== "undefined" && REF && REF.types.length ? `<div class="dt" style="font-size:13px;color:var(--muted);margin-bottom:6px">Move this machine to Spreading Checks. It becomes a unit there and uses the Spreading Checks list. Its history stays in the Barn report.</div>
      <div class="row3"><select class="inp" id="mvType">${REF.types.map(t => `<option value="${t.id}">${esc(t.label)}</option>`).join("")}</select><input class="inp" id="mvNum" placeholder="Unit #"/><button class="btn sm ghost" onclick="machineToCircle('${m.id}')">Move to Spreading Checks</button></div>` : ""}
    <button class="btn sm ghost" style="margin-top:10px;color:var(--bad)" onclick="retireMachine('${m.id}')">Retire this machine</button></div>`;
  return html;
}
async function addItem(mid) {
  const label = document.getElementById("niLabel").value.trim(); if (!label) return;
  await bAdd("barn_check_items", { machine_id: mid, label, section: document.getElementById("niSec").value.trim(), answer_type: document.getElementById("niType").value, sort: itemsOf(mid).length });
}
async function moveItem(id, toMid) { await bSet("barn_check_items", id, { machine_id: toMid, sort: itemsOf(toMid).length }, true); }
async function copyItems(mid) {
  const from = document.getElementById("copyFrom").value;
  const rows = itemsOf(from).map((i, k) => ({ machine_id: mid, section: i.section, label: i.label, hint: i.hint, answer_type: i.answer_type, no_go: i.no_go, sort: k }));
  if (!rows.length) return;
  const { error } = await sb.from("barn_check_items").insert(rows); if (error) return uiAlert(error.message);
  await barnRefresh();
}
async function retireMachine(id) { if (!(await uiConfirm("Retire this machine? It leaves the check list. Its history stays in the report."))) return; B.editMachine = null; await bSet("barn_machines", id, { retired: true }, true); }
async function machineToCircle(id) {
  const m = B.ref.machines.find(x => x.id === id), num = document.getElementById("mvNum").value.trim(), type_id = document.getElementById("mvType").value;
  if (!num) return uiAlert("Enter a unit number for Spreading Checks.");
  if (!(await uiConfirm(`Move ${m.name} to Spreading Checks as unit #${num}?`))) return;
  const { error } = await sb.from("equipment").insert({ type_id, label: m.name, num }); if (error) return uiAlert(error.message);
  B.editMachine = null; await bSet("barn_machines", id, { retired: true }); await loadRef(); S._keepScroll = true; render();
}
function viewTaskSetup() {
  const barns = liveBarns();
  if (barns.length && !barns.some(b => b.id === B.barnId)) B.barnId = barns[0].id;
  let html = `<div class="card"><label class="lbl">Barns</label>${barns.map(b => `<div class="list-row"><div class="grow"><input class="inp" value="${esc(b.name)}" aria-label="Barn name" onchange="if(this.value.trim())bSet('barn_barns','${b.id}',{name:this.value.trim()})"/></div>
      <button class="btn sm ${b.id === B.barnId ? "" : "ghost"}" onclick="B.barnId='${b.id}';S._keepScroll=true;render()">${b.id === B.barnId ? "Editing" : "Edit tasks"}</button>
      <button class="icon-btn del" aria-label="Remove barn" onclick="uiConfirm('Remove this barn and hide its tasks? History stays.').then(ok=>{if(ok)bSet('barn_barns','${b.id}',{retired:true},true)})">✕</button></div>`).join("")}
    <div class="add-inline"><input class="inp" id="newBarn" placeholder="New barn name"/><button class="btn sm" onclick="const v=document.getElementById('newBarn').value.trim();if(v)bAdd('barn_barns',{name:v,sort:${barns.length}})">+ Add</button></div></div>`;
  if (!B.barnId) return html;
  FREQS.forEach(([f, label]) => {
    const ts = tasksOf(B.barnId, f);
    html += `<div class="ed-sec"><label class="lbl">${label} (${ts.length})</label>${ts.map((t, i) => `<div class="ed-it2">
        <input class="inp" value="${esc(t.label)}" aria-label="Task" onchange="if(this.value.trim())bSet('barn_tasks','${t.id}',{label:this.value.trim()})"/>
        <input class="inp" placeholder="Hint (optional)" value="${esc(t.hint || "")}" onchange="bSet('barn_tasks','${t.id}',{hint:this.value.trim()})"/>
        <div class="ctl"><select class="inp" aria-label="Move to another list" onchange="bSet('barn_tasks','${t.id}',{freq:this.value,sort:99},true)">${FREQS.map(([ff, ll]) => `<option value="${ff}" ${ff === f ? "selected" : ""}>${ll}</option>`).join("")}</select>
        ${barns.length > 1 ? `<select class="inp" aria-label="Move to another barn" onchange="bSet('barn_tasks','${t.id}',{barn_id:this.value,sort:99},true)">${barns.map(b => `<option value="${b.id}" ${b.id === t.barn_id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>` : ""}
        <button class="icon-btn mv" aria-label="Move up" onclick="bMove('barn_tasks',tasksOf('${B.barnId}','${f}'),${i},-1)">▲</button><button class="icon-btn mv" aria-label="Move down" onclick="bMove('barn_tasks',tasksOf('${B.barnId}','${f}'),${i},1)">▼</button>
        <button class="icon-btn del" aria-label="Remove task" onclick="uiConfirm('Remove this task? History stays.').then(ok=>{if(ok)bSet('barn_tasks','${t.id}',{retired:true},true)})">✕</button></div></div>`).join("")}
      <div class="add-inline"><input class="inp" id="nt-${f}" placeholder="New ${label.toLowerCase()} task"/><button class="btn sm" onclick="const v=document.getElementById('nt-${f}').value.trim();if(v)bAdd('barn_tasks',{barn_id:'${B.barnId}',label:v,freq:'${f}',sort:${ts.length}})">+ Add</button></div></div>`;
  });
  return html;
}
function viewBarnEmails() {
  if (!B.rcpt) { loadBarnRcpt(); return `<div class="loading"><div class="spin"></div></div>`; }
  return `<div class="card"><label class="lbl">Barn Checks email list</label>
    ${B.rcpt.map(r => `<div class="list-row"><div class="grow"><div class="nm">${esc(r.name || r.email)}</div><div class="dt">${esc(r.email)}${r.unsubscribed ? ' · <b style="color:var(--bad)">Unsubscribed</b>' : ""}</div></div>
      ${r.unsubscribed ? `<button class="btn sm ghost" onclick="uiConfirm('Only do this if they asked to get the emails again.').then(ok=>{if(ok)updBarnRcpt('${r.id}',{unsubscribed:false})})">Subscribe again</button>` :
        [["weekly", "Weekly"], ["monthly", "Monthly"], ["alerts", "Defect alerts"]].map(([k, l]) => `<label class="chkbox"><input type="checkbox" ${r[k] ? "checked" : ""} onchange="updBarnRcpt('${r.id}',{${k}:this.checked})"/>${l}</label>`).join("")}
      <button class="icon-btn del" aria-label="Remove" onclick="delBarnRcpt('${r.id}')">✕</button></div>`).join("") || `<div class="dt" style="padding:6px 0">Nobody yet. No Barn Checks emails are going out.</div>`}
    <div class="row2" style="margin-top:10px"><input class="inp" id="brName" placeholder="Name"/><input class="inp" id="brEmail" placeholder="name@example.com" inputmode="email"/></div>
    <button class="btn sm" style="margin-top:10px" onclick="addBarnRcpt()">+ Add</button>
    <div class="note-info"><b>Weekly</b> goes out ${DAY_NAMES[B.ref.settings.weekly_dow ?? 1]} at ${hourLabel(B.ref.settings.weekly_hour ?? 18)}. <b>Monthly</b> goes out on day ${B.ref.settings.monthly_day ?? 1} at ${hourLabel(B.ref.settings.monthly_hour ?? 7)}. <b>Defect alerts</b> go out right away when a check has a Fail or a Low. Change the times in Barn Checks, Set up, Settings. Spreading emails have their own list.</div></div>
  <div class="card"><label class="lbl">Send now</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" onclick="sendBarnReport('weekly')">Send weekly report now</button><button class="btn sm" onclick="sendBarnReport('monthly')">Send monthly report now</button></div>
    <div class="add-inline"><input class="inp" id="testTo" placeholder="Send a test only to this email" inputmode="email"/><button class="btn sm ghost" style="white-space:nowrap" onclick="sendBarnReport('weekly',true)">Send test</button></div>
    <div id="sendMsg"></div></div>`;
}
const hourLabel = h => `${((h + 11) % 12) + 1}:00 ${h < 12 ? "AM" : "PM"}`;
async function loadBarnRcpt() { const { data } = await sb.from("barn_recipients").select("*").order("email"); B.rcpt = data || []; if ((S.screen === "barn" && B.tab === "setup" && B.setupTab === "emails") || (S.screen === "hub" && S.hubTab === "bemail")) { S._keepScroll = true; render(); } }
async function addBarnRcpt() {
  const email = document.getElementById("brEmail").value.trim().toLowerCase(), name = document.getElementById("brName").value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) return uiAlert("Enter a valid email address.");
  const { error } = await sb.from("barn_recipients").insert({ name, email }); if (error) return uiAlert(error.code === "23505" ? "That email is already on the list." : error.message);
  loadBarnRcpt();
}
async function updBarnRcpt(id, patch) { const { error } = await sb.from("barn_recipients").update(patch).eq("id", id); if (error) return uiAlert(error.message); loadBarnRcpt(); }
async function delBarnRcpt(id) { if (!(await uiConfirm("Remove this person from the email list?"))) return; const { error } = await sb.from("barn_recipients").delete().eq("id", id); if (error) return uiAlert(error.message); loadBarnRcpt(); }
async function sendBarnReport(kind, test) {
  const box = document.getElementById("sendMsg"), to = document.getElementById("testTo").value.trim();
  if (test && !/^\S+@\S+\.\S+$/.test(to)) return uiAlert("Enter the email address for the test.");
  if (!test && !(await uiConfirm(`Send the ${kind} report to everyone ticked for it?`))) return;
  box.innerHTML = `<div class="note-info">Sending…</div>`;
  const { data, error } = await sb.functions.invoke("barn-emails", { body: test ? { action: "send_test", kind, to } : { action: "send_now", kind } });
  const err = error ? error.message : data && data.error;
  box.innerHTML = err ? `<div class="err">Could not send: ${esc(err)}</div>` : data.demo ? `<div class="note-info">${esc(data.demo)}</div>` : `<div class="note-info">Sent to ${data.sent} ${data.sent === 1 ? "person" : "people"}.${data.errors && data.errors.length ? " Problems: " + esc(data.errors.join("; ")) : ""}</div>`;
}
function viewBarnSettings() {
  const s = B.ref.settings, hrs = [...Array(24).keys()];
  const set = (f, v) => `bSet('barn_settings',1,{${f}:${v}})`;
  return `<div class="card"><label class="lbl">Settings</label>
    <div class="row2"><div><label class="lbl">Farm name</label><input class="inp" value="${esc(s.farm_name || "")}" onchange="${set("farm_name", "this.value.trim()")}"/></div>
    <div><label class="lbl">Repair shop name</label><input class="inp" value="${esc(s.repair_shop || "")}" onchange="${set("repair_shop", "this.value.trim()")}"/></div></div>
    <div class="row2" style="margin-top:10px"><div><label class="lbl">Weekly report day</label><select class="inp" onchange="${set("weekly_dow", "Number(this.value)")}">${DAY_NAMES.map((d, i) => `<option value="${i}" ${s.weekly_dow === i ? "selected" : ""}>${d}</option>`).join("")}</select></div>
    <div><label class="lbl">Weekly report time</label><select class="inp" onchange="${set("weekly_hour", "Number(this.value)")}">${hrs.map(h => `<option value="${h}" ${s.weekly_hour === h ? "selected" : ""}>${hourLabel(h)}</option>`).join("")}</select></div></div>
    <div class="row2" style="margin-top:10px"><div><label class="lbl">Monthly report day</label><select class="inp" onchange="${set("monthly_day", "Number(this.value)")}">${[...Array(28).keys()].map(i => `<option value="${i + 1}" ${s.monthly_day === i + 1 ? "selected" : ""}>${i + 1}</option>`).join("")}</select></div>
    <div><label class="lbl">Monthly report time</label><select class="inp" onchange="${set("monthly_hour", "Number(this.value)")}">${hrs.map(h => `<option value="${h}" ${s.monthly_hour === h ? "selected" : ""}>${hourLabel(h)}</option>`).join("")}</select></div></div>
    <div class="row2" style="margin-top:10px"><div><label class="lbl">Start date for the report</label><input type="date" class="inp" value="${esc(s.go_live || "")}" onchange="if(this.value)${set("go_live", "this.value")}"/></div>
    <div style="display:flex;align-items:flex-end;padding-bottom:10px"><label class="chkbox"><input type="checkbox" ${s.crew_sees_report !== false ? "checked" : ""} onchange="${set("crew_sees_report", "this.checked")}"/>Crew can see the report</label></div></div>
    <div class="note-info">All times are Toronto time. Days before the start date never count as missed.</div></div>`;
}
