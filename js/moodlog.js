// Camera Studio - moodlog.js
// Mood history: how long each saved person showed each mood, day by day
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 26. MOOD HISTORY
// The live loop already knows the name and the mood of every face. Once a second those are added up
// here: per day, per saved person, per mood. No extra AI work. Kept in this browser for 14 days.
// =========================================================================
const MOODLOG_KEY = 'camera_studio_moodlog_v1';
const MOODLOG_DAYS = 14;
const moodLogPerson = el('moodLogPerson'), moodLogRange = el('moodLogRange'), moodLogBars = el('moodLogBars'), moodLogDaysRow = el('moodLogDays');
const moodLogBadge = el('moodLogBadge'), moodLogExportBtn = el('moodLogExportBtn'), moodLogClearBtn = el('moodLogClearBtn');

let moodLog = { v: 1, days: {} };       // days['2026-12-19']['amma'] = { n: 'Amma', m: { happy: milliseconds, ... } }
let moodLogLastTs = 0, moodLogDirty = false, moodLogStoredTs = 0, moodLogOptionSig = null;

function moodLogLoad() {
    try {
        const d = JSON.parse(localStorage.getItem(MOODLOG_KEY) || 'null');
        if (!d || d.v !== 1 || !d.days || typeof d.days !== 'object') return;
        const days = {};
        Object.keys(d.days).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).forEach(k => {
            const day = {};
            Object.entries(d.days[k] || {}).forEach(([who, e]) => {
                if (!e || typeof e.n !== 'string' || !e.m || typeof e.m !== 'object') return;
                const m = {}; Object.entries(e.m).forEach(([mood, ms]) => { if (MOOD_CONFIG[mood] && Number.isFinite(ms) && ms > 0) m[mood] = ms; });
                if (Object.keys(m).length) day[who] = { n: e.n, m };
            });
            days[k] = day;
        });
        moodLog = { v: 1, days };
    } catch (_) {}
}
function moodLogStore() { moodLogStoredTs = Date.now(); try { localStorage.setItem(MOODLOG_KEY, JSON.stringify(moodLog)); } catch (_) {} }
// The list of the last n days, oldest first ('2026-12-19' style keys)
function moodLogDayKeys(n, now = Date.now()) {
    const out = []; for (let i = n - 1; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); out.push(visitsDayKey(d.getTime())); }
    return out;
}
function moodLogToday(now) {
    const key = visitsDayKey(now);
    if (!moodLog.days[key]) {
        moodLog.days[key] = {};
        const keep = new Set(moodLogDayKeys(MOODLOG_DAYS, now));
        Object.keys(moodLog.days).forEach(k => { if (!keep.has(k)) delete moodLog.days[k]; });
    }
    return moodLog.days[key];
}

// Called by the live loop once per frame; does its work once a second
function moodLogUpdate(faces, now) {
    const dt = now - moodLogLastTs;
    if (dt < 1000) return;
    moodLogLastTs = now;
    if (dt > 3000) return;               // first look after a pause: there is no time span to add yet
    let day = null;
    for (const f of faces) {
        const id = f.identity;
        if (!f.moodKey || !id || !id.matched || !MOOD_CONFIG[f.moodKey]) continue;
        if (!day) day = moodLogToday(now);
        const who = id.name.toLowerCase(), e = day[who] || (day[who] = { n: id.name, m: {} });
        e.n = id.name; e.m[f.moodKey] = (e.m[f.moodKey] || 0) + dt;
        moodLogDirty = true;
    }
}
// A person was renamed, or joined into another saved person: the history goes along
function moodLogMove(fromLower, toName) {
    const toLower = toName.toLowerCase(); let moved = false;
    Object.values(moodLog.days).forEach(day => {
        const from = day[fromLower]; if (!from) return;
        if (fromLower !== toLower) {
            const to = day[toLower] || (day[toLower] = { n: toName, m: {} });
            Object.entries(from.m).forEach(([mood, ms]) => { to.m[mood] = (to.m[mood] || 0) + ms; });
            delete day[fromLower];
        }
        day[toLower].n = toName; moved = true;
    });
    if (moved) { moodLogStore(); moodLogOptionSig = null; moodLogRender(); }
}
// Another login on this device starts with an empty history (called by js/cloud.js)
function moodLogClearAll() { moodLog = { v: 1, days: {} }; moodLogStore(); moodLogOptionSig = null; moodLogRender(); }

const moodLogTime = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : (s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`); };
// Adds up one person's moods over the given days
function moodLogSum(who, dayKeys) {
    const m = {}; let total = 0;
    dayKeys.forEach(k => { const e = moodLog.days[k] && moodLog.days[k][who]; if (!e) return; Object.entries(e.m).forEach(([mood, ms]) => { m[mood] = (m[mood] || 0) + ms; total += ms; }); });
    return { m, total };
}
function moodLogRender() {
    const range = Number(moodLogRange.value) || 1, keys = moodLogDayKeys(range);
    // people with history in the chosen days, the one seen longest first
    const people = new Map();
    keys.forEach(k => Object.entries(moodLog.days[k] || {}).forEach(([who, e]) => {
        const p = people.get(who) || { who, n: e.n, total: 0 }; p.n = e.n; p.total += Object.values(e.m).reduce((s, v) => s + v, 0); people.set(who, p);
    }));
    const list = [...people.values()].sort((a, b) => b.total - a.total);
    const sig = list.map(p => `${p.who}/${p.n}`).join('|');
    if (sig !== moodLogOptionSig) {
        moodLogOptionSig = sig; const chosen = moodLogPerson.value;
        moodLogPerson.textContent = '';
        list.forEach(p => { const o = document.createElement('option'); o.value = p.who; o.textContent = p.n; moodLogPerson.appendChild(o); });
        if (list.some(p => p.who === chosen)) moodLogPerson.value = chosen;
    }
    setText(moodLogBadge, `${list.length} ${list.length === 1 ? 'person' : 'people'}`);
    moodLogBars.textContent = ''; moodLogDaysRow.textContent = '';
    if (!list.length) {
        const p = document.createElement('p'); p.className = 'text-[11px] text-slate-500';
        p.textContent = 'Nothing yet for these days. Switch Face ID and Mood on: the moods of saved people are added up here.';
        moodLogBars.appendChild(p); return;
    }
    const who = moodLogPerson.value || list[0].who, sum = moodLogSum(who, keys);
    const head = document.createElement('p'); head.className = 'text-[11px] text-slate-400';
    head.textContent = `${(people.get(who) || list[0]).n}: watched for ${moodLogTime(sum.total)} ${range === 1 ? 'today' : `in the last ${range} days`}`;
    moodLogBars.appendChild(head);
    Object.entries(sum.m).sort((a, b) => b[1] - a[1]).forEach(([mood, ms]) => {
        const cfg = MOOD_CONFIG[mood], pct = sum.total ? Math.round(ms / sum.total * 100) : 0;
        const row = document.createElement('div'); row.className = 'flex items-center gap-2 text-[11px]';
        const name = document.createElement('span'); name.className = 'w-28 shrink-0 truncate text-slate-200'; name.textContent = `${cfg.emoji} ${cfg.label}`;
        const track = document.createElement('div'); track.className = 'flex-1 h-2.5 rounded-full bg-slate-800 overflow-hidden';
        const bar = document.createElement('div'); bar.className = 'h-full rounded-full'; bar.style.width = `${Math.max(2, pct)}%`; bar.style.background = cfg.bg; track.appendChild(bar);
        const val = document.createElement('span'); val.className = 'w-28 shrink-0 text-right font-mono text-slate-400'; val.textContent = `${pct}% • ${moodLogTime(ms)}`;
        row.append(name, track, val); moodLogBars.appendChild(row);
    });
    // day by day: the mood shown longest on each day
    moodLogDayKeys(Math.max(range, 7)).forEach(k => {
        const e = moodLog.days[k] && moodLog.days[k][who], cell = document.createElement('div');
        cell.className = `flex-1 min-w-[2.6rem] rounded-lg border p-1 text-center ${e ? 'bg-slate-900 border-slate-700' : 'bg-slate-900/40 border-slate-800'}`;
        const top = e ? Object.entries(e.m).sort((a, b) => b[1] - a[1])[0] : null;
        const date = document.createElement('div'); date.className = 'text-[9px] text-slate-500'; date.textContent = `${k.slice(8)}/${k.slice(5, 7)}`;
        const emoji = document.createElement('div'); emoji.className = 'text-base leading-tight'; emoji.textContent = top ? MOOD_CONFIG[top[0]].emoji : '–';
        const mins = document.createElement('div'); mins.className = 'text-[9px] font-mono text-slate-400'; mins.textContent = e ? moodLogTime(Object.values(e.m).reduce((s, v) => s + v, 0)) : '';
        if (top) cell.title = `${k}: mostly ${MOOD_CONFIG[top[0]].label}`;
        cell.append(date, emoji, mins); moodLogDaysRow.appendChild(cell);
    });
}

moodLogPerson.addEventListener('change', moodLogRender);
moodLogRange.addEventListener('change', () => { moodLogOptionSig = null; moodLogRender(); });
moodLogExportBtn.addEventListener('click', () => {
    const rows = [['date', 'name', 'mood', 'seconds']];
    Object.keys(moodLog.days).sort().forEach(k => Object.values(moodLog.days[k]).forEach(e => Object.entries(e.m).forEach(([mood, ms]) => rows.push([k, e.n, MOOD_CONFIG[mood].label, Math.round(ms / 1000)]))));
    if (rows.length === 1) { showToast('No mood history to export.', 'warn'); return; }
    downloadBlob(`mood-history-${fileStamp()}.csv`, new Blob([rows.map(r => r.map(escapeCsvField).join(',')).join('\n')], { type: 'text/csv' }));
    showToast(`Exported ${rows.length - 1} row(s).`, 'success');
});
moodLogClearBtn.addEventListener('click', () => {
    if (!Object.keys(moodLog.days).some(k => Object.keys(moodLog.days[k]).length)) return;
    if (window.confirm('Clear the mood history of all saved people?')) moodLogClearAll();
});

moodLogLoad();
moodLogRender();
setInterval(() => {
    if (!moodLogDirty) return;
    moodLogDirty = false; moodLogRender();
    if (Date.now() - moodLogStoredTs > 15000) moodLogStore(); else moodLogDirty = true;      // stored at most every 15 s
}, 5000);
window.addEventListener('pagehide', moodLogStore);
