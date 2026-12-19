// Camera Studio - guard.js
// People Watch extras: a photo on every alert, a watch zone, spoken alerts
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 30. GUARD: three switches in the People Watch box, all off until the user switches them on.
//  - Photo:  an alert saves a small picture (IndexedDB, the newest GUARD_MAX_PHOTOS are kept, this browser only).
//  - Zone:   the user drags a box on the camera picture; alerts then fire only for a person inside it.
//  - Voice:  an alert is also spoken with the voice built into the browser.
// js/visits.js decides WHEN there is an alert and calls guardOnAlert(); nothing here runs per frame
// except guardFaceInZone(), which is four comparisons per face, twice a second.
// =========================================================================
const GUARD_ZONE_KEY = 'camera_studio_zone_v1';     // {x, y, w, h}: parts (0-1) of the camera picture, not mirrored. Per device: it belongs to where this camera stands.
const GUARD_DB = 'CameraStudioGuard', GUARD_STORE = 'photos';
const GUARD_MAX_PHOTOS = 50, GUARD_PHOTO_W = 640;
const GUARD_ZONE_MIN = 0.06;                        // a zone smaller than this part of the picture is a slip of the hand

const guardPhotoToggle = el('guardPhotoToggle'), guardVoiceToggle = el('guardVoiceToggle'), guardVoiceTestBtn = el('guardVoiceTestBtn');
const guardZoneToggle = el('guardZoneToggle'), guardZoneDrawBtn = el('guardZoneDrawBtn'), guardZoneRemoveBtn = el('guardZoneRemoveBtn'), guardZoneStatus = el('guardZoneStatus');
const guardPhotoWrap = el('guardPhotoWrap'), guardPhotoStrip = el('guardPhotoStrip'), guardPhotoCount = el('guardPhotoCount'), guardPhotoClearBtn = el('guardPhotoClearBtn');
const zoneBox = el('zoneBox'), zoneDrawLayer = el('zoneDrawLayer'), zoneDrawBox = el('zoneDrawBox');

let guardZone = null, guardDrawing = null, guardPhotoUrls = [], guardDbPromise = null, guardPhotoTotal = 0;
try {
    const z = JSON.parse(localStorage.getItem(GUARD_ZONE_KEY) || 'null');
    if (z && [z.x, z.y, z.w, z.h].every(Number.isFinite) && z.w >= GUARD_ZONE_MIN && z.h >= GUARD_ZONE_MIN) guardZone = { x: z.x, y: z.y, w: z.w, h: z.h };
} catch (_) {}

// ---- watch zone ----
function guardZoneActive() { return visitsCfg.zone === true && guardZone !== null; }
// Is the middle of this face inside the zone? (face boxes are in the AI picture's pixels)
function guardFaceInZone(f) {
    if (!guardZone || !lastDetWidth || !lastDetHeight) return false;
    const u = (f.topLeft[0] + f.bottomRight[0]) / 2 / lastDetWidth, v = (f.topLeft[1] + f.bottomRight[1]) / 2 / lastDetHeight;
    return u >= guardZone.x && u <= guardZone.x + guardZone.w && v >= guardZone.y && v <= guardZone.y + guardZone.h;
}
// Where the camera picture lies on the stage, in stage pixels (same rule as the drawing layer: "Fill" crops, "Fit" shows all)
function guardFit() {
    const r = cameraStage.getBoundingClientRect(), vw = videoEl.videoWidth || lastDetWidth || 16, vh = videoEl.videoHeight || lastDetHeight || 9;
    const frameIsWider = (r.width / Math.max(1, r.height)) > (vw / vh), fill = frameFit !== 'contain';
    const scale = (frameIsWider === fill) ? r.width / vw : r.height / vh;
    return { x: (r.width - vw * scale) / 2, y: (r.height - vh * scale) / 2, w: vw * scale, h: vh * scale, r };
}
// Puts the dashed box where the zone is on the screen (the picture may be mirrored or cropped)
function guardPlaceZone() {
    const show = guardZone !== null && (visitsCfg.zone === true || guardDrawing !== null) && Boolean(currentStream);
    zoneBox.classList.toggle('hidden', !show);
    if (!show) return;
    const fit = guardFit();
    if (!(fit.r.width > 0)) return;
    const u = isMirrored ? 1 - guardZone.x - guardZone.w : guardZone.x;
    zoneBox.style.left = `${((fit.x + u * fit.w) / fit.r.width * 100).toFixed(2)}%`;
    zoneBox.style.top = `${((fit.y + guardZone.y * fit.h) / fit.r.height * 100).toFixed(2)}%`;
    zoneBox.style.width = `${(guardZone.w * fit.w / fit.r.width * 100).toFixed(2)}%`;
    zoneBox.style.height = `${(guardZone.h * fit.h / fit.r.height * 100).toFixed(2)}%`;
}
function guardZoneUi() {
    guardZoneToggle.checked = visitsCfg.zone === true;
    guardZoneRemoveBtn.classList.toggle('hidden', !guardZone);
    guardZoneDrawBtn.textContent = guardDrawing ? 'Cancel drawing' : (guardZone ? 'Draw again' : 'Draw zone');
    setText(guardZoneStatus, guardDrawing ? 'Drag a box on the camera picture.' : !guardZone ? 'No zone yet.' : visitsCfg.zone ? 'On: alerts only for people inside the dashed box.' : 'Zone drawn, switched off: alerts for the whole picture.');
    guardPlaceZone();
}
function guardDrawStop() {
    guardDrawing = null;
    zoneDrawLayer.classList.add('hidden'); zoneDrawBox.classList.add('hidden');
    guardZoneUi();
}
function guardDrawStart() {
    if (!currentStream) { showToast('Start the camera first, then draw the zone on the picture.', 'warn'); guardZoneUi(); return; }
    wideReveal(cameraStage);       // wide layout: a hidden camera section is shown again
    guardDrawing = { on: false };
    zoneDrawLayer.classList.remove('hidden');
    cameraStage.scrollIntoView({ behavior: 'smooth', block: 'center' });
    guardZoneUi();
}
// A stage position in pixels -> part of the camera picture (0-1, not mirrored)
function guardToPicture(px, py, fit) {
    const u = clamp((px - fit.x) / fit.w, 0, 1), v = clamp((py - fit.y) / fit.h, 0, 1);
    return [isMirrored ? 1 - u : u, v];
}
zoneDrawLayer.addEventListener('pointerdown', e => {
    if (!guardDrawing || e.button !== 0) return;
    e.preventDefault();
    const r = cameraStage.getBoundingClientRect();
    guardDrawing = { on: true, x0: e.clientX - r.left, y0: e.clientY - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top };
});
window.addEventListener('pointermove', e => {
    if (!guardDrawing || !guardDrawing.on) return;
    const r = cameraStage.getBoundingClientRect(), d = guardDrawing;
    d.x1 = clamp(e.clientX - r.left, 0, r.width); d.y1 = clamp(e.clientY - r.top, 0, r.height);
    zoneDrawBox.classList.remove('hidden');
    zoneDrawBox.style.left = `${Math.min(d.x0, d.x1)}px`; zoneDrawBox.style.top = `${Math.min(d.y0, d.y1)}px`;
    zoneDrawBox.style.width = `${Math.abs(d.x1 - d.x0)}px`; zoneDrawBox.style.height = `${Math.abs(d.y1 - d.y0)}px`;
});
window.addEventListener('pointerup', () => {
    if (!guardDrawing || !guardDrawing.on) return;
    const d = guardDrawing, fit = guardFit();
    const [ua, va] = guardToPicture(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), fit), [ub, vb] = guardToPicture(Math.max(d.x0, d.x1), Math.max(d.y0, d.y1), fit);
    const z = { x: Number(Math.min(ua, ub).toFixed(4)), y: Number(va.toFixed(4)), w: Number(Math.abs(ub - ua).toFixed(4)), h: Number((vb - va).toFixed(4)) };
    if (z.w < GUARD_ZONE_MIN || z.h < GUARD_ZONE_MIN) { showToast('That box is too small. Drag a bigger one.', 'warn'); guardDrawing = { on: false }; zoneDrawBox.classList.add('hidden'); return; }
    guardZone = z;
    try { localStorage.setItem(GUARD_ZONE_KEY, JSON.stringify(z)); } catch (_) {}
    if (!visitsCfg.zone) { visitsCfg.zone = true; visitsStoreCfg(); }
    guardDrawStop();
    showToast('Watch zone set. Alerts now fire only for people inside the dashed box.', 'success');
});
zoneDrawLayer.addEventListener('click', e => e.stopPropagation());      // a click here is not "tap a face to focus"
document.addEventListener('keydown', e => { if (e.key === 'Escape' && guardDrawing) guardDrawStop(); });
guardZoneDrawBtn.addEventListener('click', () => { if (guardDrawing) guardDrawStop(); else guardDrawStart(); });
guardZoneRemoveBtn.addEventListener('click', () => {
    guardZone = null;
    try { localStorage.removeItem(GUARD_ZONE_KEY); } catch (_) {}
    if (visitsCfg.zone) { visitsCfg.zone = false; visitsStoreCfg(); }
    guardZoneUi();
});
guardZoneToggle.addEventListener('change', () => {
    visitsCfg.zone = guardZoneToggle.checked; visitsStoreCfg();
    if (visitsCfg.zone && !guardZone) guardDrawStart(); else guardZoneUi();
});
// the dashed box follows the picture: mirror, fill / fit, a new frame size, the camera starting
mirrorBtn.addEventListener('click', () => setTimeout(guardPlaceZone, 0));
frameFitSelect.addEventListener('change', () => setTimeout(guardPlaceZone, 0));
videoEl.addEventListener('loadedmetadata', guardPlaceZone);
if (window.ResizeObserver) new ResizeObserver(guardPlaceZone).observe(cameraStage);
setInterval(() => { if (guardZone || !zoneBox.classList.contains('hidden')) guardPlaceZone(); }, 2000);      // the camera going on or off

// ---- voice ----
function guardSpeak(text) {
    if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') return false;
    try {
        if (window.speechSynthesis.pending) window.speechSynthesis.cancel();      // no long queue of old news
        const u = new window.SpeechSynthesisUtterance(text);
        u.lang = 'en-US'; u.rate = 1; u.volume = 1;
        window.speechSynthesis.speak(u);
        return true;
    } catch (_) { return false; }
}
guardVoiceToggle.addEventListener('change', () => {
    visitsCfg.voice = guardVoiceToggle.checked; visitsStoreCfg();
    if (visitsCfg.voice && !guardSpeak('Voice alerts are on.')) showToast('This browser has no built-in voice.', 'warn');
});
guardVoiceTestBtn.addEventListener('click', () => { if (!guardSpeak('Unknown person in view. This is a test.')) showToast('This browser has no built-in voice.', 'warn'); });

// ---- photo on alert ----
function guardDb() {
    if (!guardDbPromise) {
        guardDbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(GUARD_DB, 1);
            req.onupgradeneeded = () => { req.result.createObjectStore(GUARD_STORE, { keyPath: 'id', autoIncrement: true }); };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        guardDbPromise.catch(() => { guardDbPromise = null; });
    }
    return guardDbPromise;
}
// One request on the photo store; resolves with its result
function guardStoreDo(mode, work) {
    return guardDb().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(GUARD_STORE, mode), req = work(tx.objectStore(GUARD_STORE));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    }));
}
// The picture of this moment with the person marked. Resolves with a JPEG blob, or null.
function guardCapture(name, isUnknown) {
    return new Promise(resolve => {
        if (!currentStream || videoEl.readyState < 2 || !videoEl.videoWidth) { resolve(null); return; }
        const w = Math.min(GUARD_PHOTO_W, videoEl.videoWidth), h = Math.round(w * videoEl.videoHeight / videoEl.videoWidth);
        const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
        const ctx = cap.getContext('2d');
        try {
            ctx.save(); if (isMirrored) { ctx.translate(w, 0); ctx.scale(-1, 1); }
            ctx.drawImage(videoEl, 0, 0, w, h); ctx.restore();
            const flip = (x, bw) => (isMirrored ? w - x - bw : x);
            if (guardZoneActive()) {
                ctx.setLineDash([8, 6]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(94, 234, 212, 0.95)';
                ctx.strokeRect(flip(guardZone.x * w, guardZone.w * w), guardZone.y * h, guardZone.w * w, guardZone.h * h); ctx.setLineDash([]);
            }
            const sx = w / Math.max(1, lastDetWidth), sy = h / Math.max(1, lastDetHeight);
            lastFaces.forEach(f => {
                const id = f.identity, mine = isUnknown ? !(id && id.matched) : Boolean(id && id.matched && id.name === name);
                if (!mine) return;
                const bw = (f.bottomRight[0] - f.topLeft[0]) * sx, bh = (f.bottomRight[1] - f.topLeft[1]) * sy;
                ctx.lineWidth = 3; ctx.strokeStyle = isUnknown ? '#fbbf24' : '#34d399';
                ctx.strokeRect(flip(f.topLeft[0] * sx, bw), f.topLeft[1] * sy, bw, bh);
            });
            const label = `${name}  •  ${new Date().toLocaleString()}`;
            ctx.font = 'bold 15px sans-serif'; ctx.fillStyle = 'rgba(2, 6, 23, 0.75)'; ctx.fillRect(0, h - 26, w, 26);
            ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle'; ctx.fillText(label, 8, h - 13);
            cap.toBlob(b => resolve(b), 'image/jpeg', 0.72);
        } catch (_) { resolve(null); }
    });
}
async function guardSavePhoto(name, isUnknown) {
    try {
        const blob = await guardCapture(name, isUnknown);
        if (!blob) return 0;
        const id = await guardStoreDo('readwrite', st => st.add({ ts: Date.now(), name, unknown: isUnknown, blob }));
        const keys = await guardStoreDo('readonly', st => st.getAllKeys());
        if (keys.length > GUARD_MAX_PHOTOS) await guardStoreDo('readwrite', st => { keys.slice(0, keys.length - GUARD_MAX_PHOTOS).forEach(k => st.delete(k)); return null; });
        guardRenderPhotos();
        return id;
    } catch (_) { return 0; }
}
function guardOpenPhoto(p) {
    const url = URL.createObjectURL(p.blob); guardPhotoUrls.push(url);
    openMediaModal('image', url, `alert-${p.name.replace(/[^\w-]+/g, '_')}-${new Date(p.ts).toISOString().replace(/[:.]/g, '-').slice(0, 19)}.jpg`, `Alert photo: ${p.name}`, new Date(p.ts).toLocaleString());
}
// Opens the photo that belongs to a visit (the 📷 in the visit log)
function guardShowPhoto(id) {
    guardStoreDo('readonly', st => st.get(id)).then(p => { if (p) guardOpenPhoto(p); else showToast('That photo was already deleted (only the newest 50 are kept).', 'info'); }).catch(() => {});
}
async function guardRenderPhotos() {
    let list = [];
    try { list = await guardStoreDo('readonly', st => st.getAll()); } catch (_) {}
    guardPhotoUrls.forEach(u => URL.revokeObjectURL(u)); guardPhotoUrls = [];
    guardPhotoTotal = list.length;
    guardPhotoWrap.classList.toggle('hidden', !list.length);
    setText(guardPhotoCount, `(${list.length})`);
    guardPhotoStrip.textContent = '';
    list.reverse().forEach(p => {
        const url = URL.createObjectURL(p.blob); guardPhotoUrls.push(url);
        const b = document.createElement('button');
        b.type = 'button'; b.title = `${p.name} — ${new Date(p.ts).toLocaleString()}`;
        b.className = `shrink-0 w-28 rounded-lg overflow-hidden border cursor-pointer text-left bg-slate-950 ${p.unknown ? 'border-amber-500/50' : 'border-emerald-500/40'}`;
        const img = document.createElement('img'); img.src = url; img.alt = b.title; img.loading = 'lazy'; img.className = 'block w-full h-16 object-cover';
        const cap = document.createElement('div'); cap.className = 'px-1.5 py-1 text-[10px] leading-tight text-slate-300 truncate';
        cap.textContent = `${visitsClock(p.ts)} ${p.name}`;
        b.append(img, cap); b.addEventListener('click', () => guardOpenPhoto(p));
        guardPhotoStrip.appendChild(b);
    });
}
async function guardClearPhotos() {
    try { await guardStoreDo('readwrite', st => st.clear()); } catch (_) {}
    visitsData.visits.forEach(v => { delete v.p; });
    guardRenderPhotos();
}
guardPhotoToggle.addEventListener('change', () => { visitsCfg.photo = guardPhotoToggle.checked; visitsStoreCfg(); });
guardPhotoClearBtn.addEventListener('click', () => {
    if (!window.confirm(`Delete the ${guardPhotoTotal} alert photo(s)?`)) return;
    guardClearPhotos().then(() => { visitsStore(); visitsRender(); });
});

// Called by js/visits.js when an alert fires (after its one-minute quiet time)
function guardOnAlert(name, isUnknown) {
    if (visitsCfg.voice) guardSpeak(isUnknown ? 'Unknown person in view' : `${name} is here`);
    if (visitsCfg.photo) {
        guardSavePhoto(name, isUnknown).then(id => {
            if (!id) return;
            const v = visitsData.visits.find(x => x.open && x.n === name);
            if (v && !v.p) { v.p = id; visitsStore(); visitsRender(); }
        });
    }
}
// The switches show what is stored (also after settings arrived from another device)
function guardApplyCfg() {
    guardPhotoToggle.checked = visitsCfg.photo === true; guardVoiceToggle.checked = visitsCfg.voice === true;
    guardZoneUi();
}
guardApplyCfg();
guardRenderPhotos();
