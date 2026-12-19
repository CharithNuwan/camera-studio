// Camera Studio - visits.js
// People Watch: people counter, visit log (who was seen, when, how long) and arrival alerts
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 23. PEOPLE WATCH
// Uses only what the live loop already worked out (the names and boxes of this frame): no extra AI work.
// The live loop calls visitsUpdate() once per frame; a slow timer closes visits and refreshes the box.
// =========================================================================
const VISITS_KEY = 'camera_studio_visits_v1', VISITS_CFG_KEY = 'camera_studio_visits_cfg_v1';
const VISITS_CONFIRM_MS = 1500;        // a name must stay this long before a visit starts (a wrong flash is not logged)
const VISITS_UNKNOWN_CONFIRM_MS = 3000;
const VISITS_WEAK_SCORE = 0.5;          // below this a face box is doubted (see visitsIsFalseBox)
const VISITS_GAP_MS = 20000;           // not seen for this long = the visit is over (looking away does not split it)
const VISITS_ALERT_QUIET_MS = 60000;   // the same person does not ring again within this time
const VISITS_MAX_KEPT = 400;
const VISITS_UNKNOWN = 'Unknown person';

const visitsNowVal = el('visitsNowVal'), visitsPeakVal = el('visitsPeakVal'), visitsKnownVal = el('visitsKnownVal'), visitsUnknownVal = el('visitsUnknownVal');
const visitsCountBadge = el('visitsCountBadge'), visitsList = el('visitsList'), visitsAlertNames = el('visitsAlertNames');
const visitsAlertUnknown = el('visitsAlertUnknown'), visitsAlertSound = el('visitsAlertSound'), visitsExportBtn = el('visitsExportBtn'), visitsClearBtn = el('visitsClearBtn');

// day: counters of today | visits: finished and running visits { n: name, s: start, e: last seen, open, max: most unknown faces at once }
let visitsData = { day: '', peak: 0, known: [], visits: [] };
// names / groups: in small letters. photo / voice / zone: the extras of js/guard.js, off until switched on.
let visitsCfg = { unknown: false, sound: true, names: [], groups: [], photo: false, voice: false, zone: false };
let visitsInZone = new Map();           // name -> { last, hits, done }: a watched person inside the watch zone
let visitsPending = new Map();          // name -> { first, last, hits }: seen, but not long enough yet
let visitsLastAlert = new Map();        // name -> time of the last alert
let visitsNow = { inView: 0, unknown: 0, ts: 0 };
let visitsLastRunTs = 0, visitsDirty = true, visitsSaveDue = false, visitsChipSig = null, visitsStoredTs = 0, visitsRecent = [];

const visitsDayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const visitsClock = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function visitsDuration(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s} s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
function visitsStore() {
    visitsSaveDue = false; visitsStoredTs = Date.now();
    try { localStorage.setItem(VISITS_KEY, JSON.stringify(visitsData)); } catch (_) {}
}
function visitsStoreCfg() { try { localStorage.setItem(VISITS_CFG_KEY, JSON.stringify(visitsCfg)); } catch (_) {} cloudNoteSettingsChange(); }
function visitsSetCfg(c) {
    const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 300) : []);
    if (c && typeof c === 'object') visitsCfg = { unknown: c.unknown === true, sound: c.sound !== false, names: list(c.names), groups: list(c.groups), photo: c.photo === true, voice: c.voice === true, zone: c.zone === true };
}
function visitsLoad() {
    try {
        const d = JSON.parse(localStorage.getItem(VISITS_KEY) || 'null');
        if (d && Array.isArray(d.visits)) {
            visitsData = { day: String(d.day || ''), peak: Number(d.peak) || 0, known: Array.isArray(d.known) ? d.known.map(String) : [],
                visits: d.visits.filter(v => v && typeof v.n === 'string' && Number.isFinite(v.s) && Number.isFinite(v.e)).map(v => Object.assign({ n: v.n, s: v.s, e: v.e, open: false, max: Number(v.max) || 0 }, Number(v.p) > 0 ? { p: Number(v.p) } : null)) };      // p: the alert photo of this visit, if any
        }
        visitsSetCfg(JSON.parse(localStorage.getItem(VISITS_CFG_KEY) || 'null'));
    } catch (_) {}
}
// A new day starts its own counters; the list of visits is kept (up to VISITS_MAX_KEPT)
function visitsRollDay(now) {
    const key = visitsDayKey(now);
    if (visitsData.day === key) return;
    visitsData.visits.forEach(v => { v.open = false; });
    visitsData.day = key; visitsData.peak = 0; visitsData.known = [];
    visitsPending.clear(); visitsDirty = true; visitsSaveDue = true;
}

function visitsAlert(name, isUnknown) {
    const now = Date.now();
    if (now - (visitsLastAlert.get(name) || 0) < VISITS_ALERT_QUIET_MS) return;
    visitsLastAlert.set(name, now);
    const prof = isUnknown ? null : enrolledProfiles.find(p => p.name === name);
    const extra = prof ? `${prof.group ? ` (${prof.group})` : ''}${prof.note ? ` — ${prof.note}` : ''}` : '';
    showToast(isUnknown ? '⚠ Unknown person in view' : `🔔 ${name} is here${extra}`, isUnknown ? 'warn' : 'success');
    guardOnAlert(name, isUnknown);          // js/guard.js: photo and voice, when switched on
    if (!visitsCfg.sound) return;
    if (isUnknown) { playTone(440, 0.16, 'square', 0.09); setTimeout(() => playTone(330, 0.22, 'square', 0.09), 170); }
    else { playTone(784, 0.12, 'sine', 0.11); setTimeout(() => playTone(988, 0.12, 'sine', 0.11), 120); setTimeout(() => playTone(1175, 0.2, 'sine', 0.11), 240); }
}
function visitsOpen(name, start, now, max = 0) {
    visitsData.visits.push({ n: name, s: start, e: now, open: true, max });
    if (visitsData.visits.length > VISITS_MAX_KEPT) visitsData.visits.splice(0, visitsData.visits.length - VISITS_MAX_KEPT);
    visitsSaveDue = true;
    if (name !== VISITS_UNKNOWN && !visitsData.known.includes(name)) visitsData.known.push(name);
    // with a watch zone the alert waits until the person is inside it (visitsZoneCheck)
    if (!guardZoneActive() && visitsWantsAlert(name)) visitsAlert(name, name === VISITS_UNKNOWN);
    visitsRender(now);
}
// Did the user ask for an alert for this name?
function visitsWantsAlert(name) {
    if (name === VISITS_UNKNOWN) return visitsCfg.unknown;
    const prof = enrolledProfiles.find(p => p.name === name), grp = prof && prof.group ? prof.group.toLowerCase() : null;
    return visitsCfg.names.includes(name.toLowerCase()) || Boolean(grp && visitsCfg.groups.includes(grp));
}
// Watch zone: the alert fires when a person with a running visit is inside the zone for two looks in a row.
// It can fire again after the person was out of the zone for 5 seconds (and the one-minute quiet time is over).
function visitsZoneCheck(inZone, now) {
    inZone.forEach(n => {
        if (!visitsData.visits.some(v => v.open && v.n === n)) return;
        const z = visitsInZone.get(n);
        if (!z || now - z.last > 5000) { visitsInZone.set(n, { last: now, hits: 1, done: false }); return; }
        z.last = now; z.hits++;
        if (!z.done && z.hits >= 2) { z.done = true; if (visitsWantsAlert(n)) visitsAlert(n, n === VISITS_UNKNOWN); }
    });
    visitsInZone.forEach((z, n) => { if (now - z.last > 5000) visitsInZone.delete(n); });
}

// The face finder sometimes draws a weak extra box between two people who stand close.
// A weak box that lies mostly on stronger boxes is such a mistake, not a person.
function visitsIsFalseBox(f, faces) {
    const p = f.probability || 0;
    if (p >= VISITS_WEAK_SCORE) return false;
    const ax = f.topLeft[0], ay = f.topLeft[1], bx = f.bottomRight[0], by = f.bottomRight[1], area = (bx - ax) * (by - ay);
    if (!(area > 0)) return true;
    let covered = 0;
    for (const o of faces) {
        if (o === f || (o.probability || 0) <= p) continue;
        const w = Math.min(bx, o.bottomRight[0]) - Math.max(ax, o.topLeft[0]), h = Math.min(by, o.bottomRight[1]) - Math.max(ay, o.topLeft[1]);
        if (w > 0 && h > 0) covered += w * h;
    }
    return covered / area >= 0.3;
}

// Called by the live loop once per frame. faces = this frame's faces, bodies = people found by body detection (0 = off).
function visitsUpdate(faces, bodies, now) {
    if (now - visitsLastRunTs < 400) return;                 // twice a second is plenty
    visitsLastRunTs = now;
    visitsRollDay(now);
    const names = new Set(); let unknown = 0, strangers = 0, realFaces = 0;
    const inZone = guardZoneActive() ? new Set() : null;      // who is inside the watch zone in this look
    for (const f of faces) {
        const id = f.identity;
        if (!(id && id.matched) && visitsIsFalseBox(f, faces)) continue;
        realFaces++;
        if (!id || id.loading) continue;
        if (id.matched) { names.add(id.name); if (inZone && guardFaceInZone(f)) inZone.add(id.name); continue; }
        unknown++;
        // an unclear picture or "could be two saved people" is not a stranger
        if (id.reason !== 'Face not clear enough for ID' && id.reason !== 'Too close to call') { strangers++; if (inZone && guardFaceInZone(f)) inZone.add(VISITS_UNKNOWN); }
    }
    const inView = Math.max(bodies, realFaces);
    const moved = inView !== visitsNow.inView || unknown !== visitsNow.unknown;
    visitsNow = { inView, unknown, ts: now };
    visitsRecent.push(inView); if (visitsRecent.length > 5) visitsRecent.shift();      // the record needs the same count for 2 seconds: a short double-count does not raise it
    const steady = visitsRecent.length === 5 ? Math.min(...visitsRecent) : 0;
    if (steady > visitsData.peak) { visitsData.peak = steady; visitsSaveDue = true; visitsRenderTiles(); }
    else if (moved) visitsRenderTiles();
    if (strangers > 0) names.add(VISITS_UNKNOWN);

    const running = new Map(visitsData.visits.filter(v => v.open).map(v => [v.n, v]));
    names.forEach(n => {
        const v = running.get(n);
        if (v) { v.e = now; if (n === VISITS_UNKNOWN && strangers > v.max) { v.max = strangers; visitsDirty = true; } return; }
        const p = visitsPending.get(n);
        if (!p) { visitsPending.set(n, { first: now, last: now, hits: 1 }); return; }
        p.last = now; p.hits++;
        // long enough AND in most of the looks in that time (a box that comes and goes is not enough)
        if (n === VISITS_UNKNOWN ? (now - p.first >= VISITS_UNKNOWN_CONFIRM_MS && p.hits >= 5) : (now - p.first >= VISITS_CONFIRM_MS && p.hits >= 3)) {
            visitsPending.delete(n);
            visitsOpen(n, p.first, now, n === VISITS_UNKNOWN ? strangers : 0);
        }
    });
    visitsPending.forEach((p, n) => { if (now - p.last > 1300) visitsPending.delete(n); });
    if (inZone) visitsZoneCheck(inZone, now);
}

// Slow timer: ends visits nobody was seen in for a while, keeps the box up to date
function visitsTick(now = Date.now()) {
    visitsRollDay(now);
    visitsData.visits.forEach(v => { if (v.open && now - v.e > VISITS_GAP_MS) { v.open = false; visitsDirty = true; visitsSaveDue = true; } });
    if (visitsNow.ts && now - visitsNow.ts > 3000 && (visitsNow.inView || visitsNow.unknown)) { visitsNow = { inView: 0, unknown: 0, ts: now }; visitsRecent = []; visitsDirty = true; }   // camera off
    const anyOpen = visitsData.visits.some(v => v.open);
    if (visitsDirty || anyOpen) visitsRender(now);
    if (visitsSaveDue || (anyOpen && now - visitsStoredTs > 10000)) visitsStore();
    visitsRenderChips();
}

function visitsRenderTiles() {
    setText(visitsNowVal, String(visitsNow.inView));
    setText(visitsPeakVal, String(visitsData.peak));
    setText(visitsKnownVal, String(visitsData.known.length));
    setText(visitsUnknownVal, String(visitsNow.unknown));
}
function visitsRender(now = Date.now()) {
    visitsDirty = false;
    visitsRenderTiles();
    const today = visitsData.visits.filter(v => visitsDayKey(v.s) === visitsData.day);
    setText(visitsCountBadge, `${today.length} visit${today.length === 1 ? '' : 's'} today`);
    visitsList.textContent = '';
    if (!today.length) {
        const p = document.createElement('p'); p.className = 'text-slate-500';
        p.textContent = isFaceRecogEnabled ? 'Nobody logged yet today.' : 'Switch Face ID on to log who is seen.';
        visitsList.appendChild(p); return;
    }
    today.slice().sort((a, b) => (Number(b.open) - Number(a.open)) || (b.s - a.s)).slice(0, 60).forEach(v => {
        const row = document.createElement('div'); row.className = 'flex items-center justify-between gap-2';
        const left = document.createElement('span'); left.className = v.open ? 'font-bold text-emerald-300' : (v.n === VISITS_UNKNOWN ? 'text-amber-200' : 'text-slate-200');
        left.textContent = `${v.open ? '● ' : ''}${v.n}${v.n === VISITS_UNKNOWN && v.max > 1 ? ` (up to ${v.max})` : ''}`;
        const right = document.createElement('span'); right.className = 'font-mono text-slate-400 shrink-0';
        right.textContent = v.open ? `${visitsClock(v.s)} → now (${visitsDuration(now - v.s)})` : `${visitsClock(v.s)} – ${visitsClock(v.e)} (${visitsDuration(v.e - v.s)})`;
        row.appendChild(left);
        if (v.p) {      // the photo taken when the alert fired (js/guard.js)
            const cam = document.createElement('button');
            cam.type = 'button'; cam.textContent = '📷'; cam.title = 'Show the alert photo'; cam.setAttribute('aria-label', cam.title);
            cam.className = 'shrink-0 ml-auto px-1 rounded hover:bg-slate-700 cursor-pointer';
            cam.addEventListener('click', () => guardShowPhoto(v.p));
            row.appendChild(cam);
        }
        row.appendChild(right); visitsList.appendChild(row);
    });
}
// One chip per saved person: tap = alert me when this person arrives
function visitsRenderChips() {
    const sig = enrolledProfiles.map(p => `${p.nameLower}/${p.group || ''}`).join('|') + '#' + visitsCfg.names.join('|') + '#' + visitsCfg.groups.join('|');
    if (sig === visitsChipSig) return;
    visitsChipSig = sig; visitsAlertNames.textContent = '';
    if (!enrolledProfiles.length) { const p = document.createElement('span'); p.className = 'text-[11px] text-slate-500'; p.textContent = 'No saved people yet.'; visitsAlertNames.appendChild(p); return; }
    // a group button: alert for everybody in that group
    getProfileGroups().filter(g => g.key !== '').forEach(g => {
        const on = visitsCfg.groups.includes(g.key), b = document.createElement('button');
        b.type = 'button'; b.textContent = `${on ? '🔔 ' : ''}👥 ${g.label} (${g.count})`;
        b.className = `px-2 py-1 rounded-full border text-[11px] font-semibold cursor-pointer ${on ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-900 border-teal-500/40 text-teal-200 hover:bg-slate-700'}`;
        b.addEventListener('click', () => {
            visitsCfg.groups = on ? visitsCfg.groups.filter(n => n !== g.key) : visitsCfg.groups.concat([g.key]);
            visitsStoreCfg(); visitsRenderChips();
        });
        visitsAlertNames.appendChild(b);
    });
    enrolledProfiles.forEach(prof => {
        const on = visitsCfg.names.includes(prof.nameLower), b = document.createElement('button');
        b.type = 'button'; b.textContent = `${on ? '🔔 ' : ''}${prof.name}`;
        b.className = `px-2 py-1 rounded-full border text-[11px] font-semibold cursor-pointer ${on ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`;
        b.addEventListener('click', () => {
            visitsCfg.names = on ? visitsCfg.names.filter(n => n !== prof.nameLower) : visitsCfg.names.concat([prof.nameLower]);
            visitsStoreCfg(); visitsRenderChips();
        });
        visitsAlertNames.appendChild(b);
    });
}
// Another login on this device starts with an empty log (called by js/cloud.js)
function visitsClearAll() {
    visitsData = { day: visitsDayKey(Date.now()), peak: 0, known: [], visits: [] };
    visitsCfg.names = []; visitsCfg.groups = []; visitsPending.clear(); visitsLastAlert.clear(); visitsInZone.clear();
    guardClearPhotos();
    visitsStore(); visitsStoreCfg(); visitsChipSig = null; visitsRender(); visitsRenderChips();
}

visitsAlertUnknown.addEventListener('change', () => { visitsCfg.unknown = visitsAlertUnknown.checked; visitsStoreCfg(); });
visitsAlertSound.addEventListener('change', () => { visitsCfg.sound = visitsAlertSound.checked; visitsStoreCfg(); if (visitsCfg.sound) playTone(784, 0.1, 'sine', 0.08); });
visitsExportBtn.addEventListener('click', () => {
    if (!visitsData.visits.length) { showToast('No visits to export.', 'warn'); return; }
    const groupOf = n => { const p = enrolledProfiles.find(x => x.name === n); return p ? (p.group || '') : ''; };
    const rows = [['date', 'name', 'from', 'to', 'minutes', 'seconds', 'still_here', 'group']].concat(visitsData.visits.map(v =>
        [visitsDayKey(v.s), v.n, new Date(v.s).toLocaleTimeString(), new Date(v.e).toLocaleTimeString(), ((v.e - v.s) / 60000).toFixed(1), Math.round((v.e - v.s) / 1000), v.open ? 'yes' : '', groupOf(v.n)]));
    downloadBlob(`people-visits-${fileStamp()}.csv`, new Blob([rows.map(r => r.map(escapeCsvField).join(',')).join('\n')], { type: 'text/csv' }));
    showToast(`Exported ${visitsData.visits.length} visit(s).`, 'success');
});
visitsClearBtn.addEventListener('click', () => {
    if (!visitsData.visits.length && !visitsData.peak) return;
    if (!window.confirm('Clear the visit log, the alert photos and today\'s counters?')) return;
    visitsData = { day: visitsDayKey(Date.now()), peak: 0, known: [], visits: [] }; visitsPending.clear(); visitsInZone.clear();
    guardClearPhotos();
    visitsStore(); visitsRender();
});

// Alert choices that came with the login from another device (called by js/cloud.js)
function visitsApplyCfg(c) {
    visitsSetCfg(c);
    try { localStorage.setItem(VISITS_CFG_KEY, JSON.stringify(visitsCfg)); } catch (_) {}
    visitsAlertUnknown.checked = visitsCfg.unknown; visitsAlertSound.checked = visitsCfg.sound;
    guardApplyCfg();
    visitsChipSig = null; visitsRenderChips();
}

visitsLoad();
visitsAlertUnknown.checked = visitsCfg.unknown; visitsAlertSound.checked = visitsCfg.sound;
visitsRollDay(Date.now());
visitsRender();
setInterval(() => visitsTick(), 2000);
window.addEventListener('pagehide', visitsStore);
