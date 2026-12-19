// Camera Studio - people.js
// Saved people: groups and notes, and the finder for one person saved twice
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 24. GROUPS & NOTES
// A saved person can have a group (Family, Work...) and a short note. Both are kept with the person
// (this browser, Export JSON, the cloud copy). The list of saved people can be narrowed to one group.
// =========================================================================
const profileGroupFilterEl = el('profileGroupFilter'), profileGroupInput = el('profileGroupInput'), profileGroupList = el('profileGroupList');
const profileNoteInput = el('profileNoteInput'), profileInfoSaveBtn = el('profileInfoSaveBtn');
const findDoublesBtn = el('findDoublesBtn'), doublesPanel = el('doublesPanel'), doublesStatus = el('doublesStatus'), doublesList = el('doublesList'), doublesCloseBtn = el('doublesCloseBtn');

let profileGroupFilter = null;          // null = everybody | '' = people without a group | else the group in small letters
let profileInfoFilled = { who: null, group: '', note: '' };   // what the two input boxes were last filled with

function getProfileGroups() {
    const map = new Map();
    enrolledProfiles.forEach(p => {
        const label = p.group || '', key = label.toLowerCase(), e = map.get(key) || { key, label, count: 0 };
        e.count++; map.set(key, e);
    });
    return [...map.values()].sort((a, b) => ((a.key === '') - (b.key === '')) || a.label.localeCompare(b.label));
}
function profileMatchesGroupFilter(p) { return profileGroupFilter === null || (p.group || '').toLowerCase() === profileGroupFilter; }

// The row of group buttons above the saved people (hidden while nobody has a group)
function renderProfileGroupFilter() {
    const groups = getProfileGroups(), named = groups.filter(g => g.key !== '');
    if (profileGroupFilter !== null && !groups.some(g => g.key === profileGroupFilter)) profileGroupFilter = null;
    profileGroupList.textContent = '';
    named.forEach(g => { const o = document.createElement('option'); o.value = g.label; profileGroupList.appendChild(o); });
    profileGroupFilterEl.textContent = '';
    profileGroupFilterEl.classList.toggle('hidden', !named.length);
    if (!named.length) return;
    const add = (key, label) => {
        const on = profileGroupFilter === key, b = document.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.className = `px-2 py-1 rounded-full border text-[10px] font-semibold cursor-pointer ${on ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`;
        b.addEventListener('click', () => { profileGroupFilter = key; renderEnrolledProfiles(); });
        profileGroupFilterEl.appendChild(b);
    };
    add(null, `All (${enrolledProfiles.length})`);
    named.forEach(g => add(g.key, `${g.label} (${g.count})`));
    const none = groups.find(g => g.key === '');
    if (none) add('', `No group (${none.count})`);
    if (profileGroupFilter !== null) {
        const hint = document.createElement('span'); hint.className = 'text-[10px] text-slate-500 self-center';
        hint.textContent = '"Select All / None" now switch only this group.';
        profileGroupFilterEl.appendChild(hint);
    }
}

// Called when the manager panel of a person opens or refreshes. Text the user is still typing is left alone.
function fillProfileInfoInputs(prof) {
    const same = profileInfoFilled.who === prof.nameLower;
    const edited = profileGroupInput.value !== profileInfoFilled.group || profileNoteInput.value !== profileInfoFilled.note;
    if (same && edited) return;
    profileInfoFilled = { who: prof.nameLower, group: prof.group || '', note: prof.note || '' };
    profileGroupInput.value = profileInfoFilled.group; profileNoteInput.value = profileInfoFilled.note;
}
const saveProfileInfo = safe(async () => {
    const prof = activeSampleManagerName ? enrolledProfiles.find(p => p.nameLower === activeSampleManagerName.toLowerCase()) : null;
    if (!prof) return;
    const group = cleanProfileText(profileGroupInput.value, 24), note = cleanProfileText(profileNoteInput.value, 200);
    // a group typed with other capital letters joins the group that is already there
    const known = enrolledProfiles.find(p => p !== prof && p.group && p.group.toLowerCase() === group.toLowerCase());
    prof.group = known ? known.group : group; prof.note = note; prof.updatedAt = new Date().toISOString();
    profileInfoFilled = { who: null, group: '', note: '' };
    await saveProfiles(); renderEnrolledProfiles();
    showToast(`Saved group and note for ${prof.name}.`, 'success');
});
profileInfoSaveBtn.addEventListener('click', saveProfileInfo);
[profileGroupInput, profileNoteInput].forEach(inp => inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveProfileInfo(); } }));

// =========================================================================
// 25. SAVED TWICE? - finds two saved entries that look like one person
// Runs only when the button is pressed. It compares the saved pictures with each other; the camera is not used.
// =========================================================================
const DOUBLES_KEY = 'camera_studio_notsame_v1';
const DOUBLES_SURE = 0.45;              // typical distance at or below this: very likely one person
const DOUBLES_MAYBE = 0.55;             // up to this: maybe one person (a look-alike is possible)
let doublesNotSame = new Set();         // pairs the user answered "different people" for ("name a|name b")
let doublesBusy = false;

const doublesPairKey = (a, b) => [a.nameLower, b.nameLower].sort().join('|');
function doublesLoad() {
    try { const l = JSON.parse(localStorage.getItem(DOUBLES_KEY) || '[]'); doublesNotSame = new Set(Array.isArray(l) ? l.filter(x => typeof x === 'string').slice(-500) : []); } catch (_) { doublesNotSame = new Set(); }
}
function doublesStore() {
    try { localStorage.setItem(DOUBLES_KEY, JSON.stringify([...doublesNotSame])); } catch (_) {}
    cloudNoteSettingsChange();
}
// How alike are two saved people? For every picture of the one with fewer pictures: the distance to the
// nearest picture of the other one. "mid" is the middle of those distances, "min" the smallest.
function profileCloseness(a, b) {
    const [few, many] = a.descriptors.length <= b.descriptors.length ? [a, b] : [b, a];
    const nearest = few.descriptors.map(d => { let m = 9; for (const x of many.descriptors) { const v = euclideanDistance(d, x); if (v < m) m = v; } return m; }).sort((x, y) => x - y);
    return { mid: nearest[Math.floor((nearest.length - 1) / 2)], min: nearest[0] };
}
async function findDoubles() {
    if (doublesBusy) return;
    doublesBusy = true; doublesPanel.classList.remove('hidden');
    try {
        const list = enrolledProfiles.slice(), pairs = [];
        let compared = 0, hidden = 0;
        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                const c = profileCloseness(list[i], list[j]); compared++;
                if (c.mid > DOUBLES_MAYBE) continue;
                if (doublesNotSame.has(doublesPairKey(list[i], list[j]))) { hidden++; continue; }
                pairs.push({ a: list[i], b: list[j], mid: c.mid, min: c.min });
            }
            if (i % 8 === 7) { setText(doublesStatus, `Comparing… ${compared} pairs`); await new Promise(r => setTimeout(r)); }   // keeps the page alive with many people
        }
        pairs.sort((x, y) => x.mid - y.mid);
        renderDoubles(pairs, compared, hidden);
    } finally { doublesBusy = false; }
}
function doublesThumb(prof) {
    const meta = prof.samplesMeta.find(m => m && m.thumb), box = document.createElement('div');
    box.className = 'w-10 h-10 rounded-lg overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center text-[10px] text-slate-500';
    if (meta) { const img = document.createElement('img'); img.src = meta.thumb; img.alt = prof.name; img.className = 'w-full h-full object-cover'; box.appendChild(img); }
    else box.textContent = '?';
    return box;
}
function renderDoubles(pairs, compared, hidden) {
    doublesList.textContent = '';
    const note = hidden ? ` ${hidden} pair(s) you marked as different people are not shown.` : '';
    if (enrolledProfiles.length < 2) { setText(doublesStatus, 'You need at least two saved people to compare.'); return; }
    if (!pairs.length) { setText(doublesStatus, `Compared ${compared} pairs: nobody looks saved twice.${note}`); return; }
    setText(doublesStatus, `Compared ${compared} pairs: ${pairs.length} look like one person.${note} Join them, or say they are different people.`);
    pairs.slice(0, 40).forEach(p => {
        const row = document.createElement('div'); row.className = 'flex flex-wrap items-center gap-2 rounded-xl bg-slate-950 border border-slate-800 p-2';
        const who = document.createElement('div'); who.className = 'flex items-center gap-2 min-w-0';
        const label = document.createElement('div'); label.className = 'text-[11px] leading-tight min-w-0';
        const names = document.createElement('div'); names.className = 'font-bold text-white truncate';
        names.textContent = `${p.a.name} (${p.a.descriptors.length})  ⇄  ${p.b.name} (${p.b.descriptors.length})`;
        const how = document.createElement('div'); const sure = p.mid <= DOUBLES_SURE;
        how.className = sure ? 'text-rose-300 font-semibold' : 'text-amber-300';
        how.textContent = `${sure ? 'Very likely the same person' : 'Maybe the same person'} • distance ${p.mid.toFixed(2)}`;
        label.append(names, how); who.append(doublesThumb(p.a), doublesThumb(p.b), label);
        const btns = document.createElement('div'); btns.className = 'flex flex-wrap items-center gap-1.5 ml-auto';
        const mk = (text, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.className = `px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${cls}`; b.addEventListener('click', safe(fn)); btns.appendChild(b); };
        mk(`Join, keep "${p.a.name}"`, 'bg-amber-600 hover:bg-amber-500 text-white', () => joinDoubles(p.b, p.a));
        mk(`Join, keep "${p.b.name}"`, 'bg-amber-600 hover:bg-amber-500 text-white', () => joinDoubles(p.a, p.b));
        mk('Different people', 'bg-slate-800 border border-slate-700 text-slate-300', () => { doublesNotSame.add(doublesPairKey(p.a, p.b)); doublesStore(); return findDoubles(); });
        row.append(who, btns); doublesList.appendChild(row);
    });
}
async function joinDoubles(from, into) {
    if (!enrolledProfiles.includes(from) || !enrolledProfiles.includes(into)) return findDoubles();
    const gone = from.name;
    joinProfiles(from, into);
    if (activeSampleManagerName && activeSampleManagerName.toLowerCase() === from.nameLower) activeSampleManagerName = into.name;
    await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
    showToast(`Joined ${gone} into ${into.name}.`, 'success');
    return findDoubles();
}
findDoublesBtn.addEventListener('click', safe(findDoubles));
doublesCloseBtn.addEventListener('click', () => doublesPanel.classList.add('hidden'));
doublesLoad();
