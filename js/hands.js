// Camera Studio - hands.js
// Hand signs (experimental): show a sign to the camera, hold it, and a quick action runs
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 31. HAND SIGNS (MediaPipe Gesture Recognizer, Apache-2.0)
// Off until the user switches it on: nothing is loaded and nothing runs before that.
// It uses the library the face mesh already uses (js/mesh.js) plus one model file (about 8 MB, first use only).
// It has its own slow loop (a few looks per second, and fewer on a slow device), apart from the face loop,
// so a sign also works while detection is off. The user picks one quick action per sign.
// A sign must be held for HAND_HOLD_MS, then the signs rest for HAND_REST_MS: no action by accident, none twice.
// =========================================================================
const HAND_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';
const HAND_KEY = 'camera_studio_hands_v1';         // {on, map: {sign: action}} - this browser only
const HAND_EVERY_MS = 250;                         // fastest pace: 4 looks a second
const HAND_TIME_SHARE = 0.15;                      // the hand model may use about 15% of the time
// The model runs on the processor, on a small copy of the picture. Measured on an Intel UHD 620 laptop: the graphics
// chip is faster per look (60 ms against 100 ms) but its first look freezes the whole page for about 12 seconds.
const HAND_DELEGATES = ['CPU', 'GPU'];             // tried in this order
const HAND_INPUT_W = 480;
const HAND_HOLD_MS = 1000, HAND_REST_MS = 3000, HAND_GAP_MS = 650, HAND_MIN_SCORE = 0.55;
const HAND_SIGNS = [
    { key: 'Thumb_Up', icon: '👍', label: 'Thumbs up' }, { key: 'Thumb_Down', icon: '👎', label: 'Thumbs down' },
    { key: 'Open_Palm', icon: '✋', label: 'Open palm' }, { key: 'Closed_Fist', icon: '✊', label: 'Fist' },
    { key: 'Victory', icon: '✌', label: 'Victory' }, { key: 'Pointing_Up', icon: '☝', label: 'Pointing up' },
    { key: 'ILoveYou', icon: '🤟', label: 'Love you' }
];
// Quick actions. Nothing here deletes data or stops the camera: a wrong sign must never cost anything.
const HAND_ACTIONS = {
    none: 'Nothing', snapshot: 'Take a snapshot (saved as a file)', record: 'Start / stop recording', detection: 'Detection on / off',
    sound: 'Sound on / off', mirror: 'Mirror on / off', fullscreen: 'Full screen on / off', preset: 'Next preset', say: 'Say who is in view'
};
const HAND_DEFAULT_MAP = { Thumb_Up: 'snapshot', Open_Palm: 'record' };
const HAND_PRESETS = [presetFaceIdBtn, presetMoodEyesBtn, presetPartyBtn, presetAllOffBtn];

const handToggle = el('handToggle'), handStatus = el('handStatus'), handRows = el('handRows'), handPill = el('handPill'), handPillText = el('handPillText'), handPillBar = el('handPillBar');
let handCfg = { on: false, map: Object.assign({}, HAND_DEFAULT_MAP) };
let handRecognizer = null, handState = 'off';      // off | loading | ready | failed
let handTimer = null, handRunMs = 0, handRunCount = 0, handLastStamp = 0, handFailCount = 0;
const handCanvas = document.createElement('canvas'), handCtx = handCanvas.getContext('2d', { willReadFrequently: true });
let handHold = null, handRestUntil = 0, handPresetAt = -1, handPillHideAt = 0, handWaitMs = HAND_EVERY_MS;
// A sign may be missing in one look without breaking the hold (on a slow device the looks are further apart)
const handGapMs = () => Math.max(HAND_GAP_MS, handWaitMs * 1.8);
try {
    const c = JSON.parse(localStorage.getItem(HAND_KEY) || 'null');
    if (c && typeof c === 'object') {
        handCfg.on = c.on === true;
        if (c.map && typeof c.map === 'object') { handCfg.map = {}; HAND_SIGNS.forEach(s => { if (HAND_ACTIONS[c.map[s.key]] && c.map[s.key] !== 'none') handCfg.map[s.key] = c.map[s.key]; }); }
    }
} catch (_) {}
function handSave() { try { localStorage.setItem(HAND_KEY, JSON.stringify(handCfg)); } catch (_) {} }
const handActionOf = key => handCfg.map[key] || 'none';

async function handEnsureLoaded() {
    if (handState === 'ready' || handState === 'loading') return handState === 'ready';
    handState = 'loading'; handRenderStatus();
    try {
        const lib = await import(MESH_LIB_URL);
        const fileset = await lib.FilesetResolver.forVisionTasks(MESH_WASM_URL);
        const make = delegate => lib.GestureRecognizer.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate }, runningMode: 'VIDEO', numHands: 1,
            minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5
        });
        let made = null, lastErr = null;
        for (const d of HAND_DELEGATES) { try { made = await make(d); break; } catch (e) { lastErr = e; } }
        if (!made) throw lastErr || new Error('no delegate');
        // the first look is always slow (the model warms up): do it here, on an empty picture, and do not count it
        handCanvas.width = 64; handCanvas.height = 64; handCtx.fillRect(0, 0, 64, 64);
        handLastStamp = Math.max(handLastStamp + 1, Math.round(performance.now()));
        try { made.recognizeForVideo(handCanvas, handLastStamp); } catch (_) {}
        handRecognizer = made; handState = 'ready'; handFailCount = 0; handRunCount = 0; handRunMs = 0;
        showToast('Hand signs ready. Hold a sign for one second.', 'success');
    } catch (err) {
        handState = 'failed'; handRecognizer = null;
        showToast('Hand signs could not be loaded (internet needed the first time).', 'warn');
    }
    handRenderStatus();
    return handState === 'ready';
}

// One look at the camera picture. Returns the sign's key, or null.
function handLook() {
    const t0 = performance.now(), stamp = Math.max(handLastStamp + 1, Math.round(t0));
    handLastStamp = stamp;
    let res = null;
    try {
        // a small copy of the picture is enough to read a hand, and much cheaper for the processor
        const w = Math.min(HAND_INPUT_W, videoEl.videoWidth), h = Math.round(w * videoEl.videoHeight / videoEl.videoWidth);
        if (handCanvas.width !== w || handCanvas.height !== h) { handCanvas.width = w; handCanvas.height = h; }
        handCtx.drawImage(videoEl, 0, 0, w, h);
        res = handRecognizer.recognizeForVideo(handCanvas, stamp); handFailCount = 0;
    }
    catch (err) { if (++handFailCount >= 5) { handState = 'failed'; showToast('Hand signs stopped (the model failed). Switch them off and on to try again.', 'warn'); handRenderStatus(); } return null; }
    const ms = performance.now() - t0;
    handRunMs = handRunCount ? handRunMs * 0.8 + ms * 0.2 : ms; handRunCount++;
    const g = res && res.gestures && res.gestures[0] && res.gestures[0][0];
    return (g && g.score >= HAND_MIN_SCORE && g.categoryName !== 'None' && HAND_SIGNS.some(s => s.key === g.categoryName)) ? g.categoryName : null;
}

function handShowPill(text, part, tone) {
    handPill.classList.remove('hidden');
    setText(handPillText, text);
    handPillBar.style.width = `${Math.round(clamp(part, 0, 1) * 100)}%`;
    handPillBar.className = `h-full rounded-full ${tone === 'done' ? 'bg-emerald-400' : 'bg-amber-300'}`;
}
// Called with every look: key = the sign seen (or null). Holds, fires, rests.
function handOnSign(key, now) {
    if (now < handRestUntil) { if (now > handPillHideAt) handPill.classList.add('hidden'); return; }
    const action = key ? handActionOf(key) : 'none';
    if (action === 'none') {
        // one missed look does not break a hold
        if (handHold && now - handHold.last > handGapMs()) handHold = null;
        if (!handHold) handPill.classList.add('hidden');
        return;
    }
    // a new hold: another sign, or the same sign after it was away (or the loop paused) for a moment
    if (!handHold || handHold.key !== key || now - handHold.last > handGapMs()) handHold = { key, since: now, last: now };
    handHold.last = now;
    const sign = HAND_SIGNS.find(s => s.key === key), part = (now - handHold.since) / HAND_HOLD_MS;
    if (part < 1) { handShowPill(`${sign.icon} Hold: ${HAND_ACTIONS[action].split(' (')[0]}`, part, 'hold'); return; }
    handHold = null; handRestUntil = now + HAND_REST_MS; handPillHideAt = now + 1600;
    handShowPill(`${sign.icon} ✓ ${HAND_ACTIONS[action].split(' (')[0]}`, 1, 'done');
    handRun(action);
}
// A snapshot without the preview window: nobody stands at the computer to close it
function handSnapshot() {
    if (!currentStream || videoEl.readyState < 2) return;
    const w = videoEl.videoWidth || 640, h = videoEl.videoHeight || 480;
    const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
    try {
        renderCompositeFrame(cap.getContext('2d'), w, h);
        cap.toBlob(b => { if (b) { downloadBlob(`camera-snapshot-${fileStamp()}.png`, b); showToast('📸 Snapshot saved to your downloads.', 'success'); } }, 'image/png');
    } catch (_) { showToast('Could not capture the snapshot.', 'error'); return; }
    shutterFlash.classList.remove('hidden'); setTimeout(() => shutterFlash.classList.add('hidden'), 130);
    playTone(1200, 0.06, 'sine', 0.08);
}
function handRun(action) {
    playTone(880, 0.07, 'sine', 0.07);
    if (action === 'snapshot') handSnapshot();
    else if (action === 'record') recordBtn.click();
    else if (action === 'detection') toggleDetectionBtn.click();
    else if (action === 'sound') soundBtn.click();
    else if (action === 'mirror') mirrorBtn.click();
    else if (action === 'fullscreen') stageFullBtn.click();
    else if (action === 'preset') { handPresetAt = (handPresetAt + 1) % HAND_PRESETS.length; HAND_PRESETS[handPresetAt].click(); showToast(`Preset: ${HAND_PRESETS[handPresetAt].textContent.trim()}`, 'info'); }
    else if (action === 'say') {
        const names = [], seen = new Set(); let unknown = 0;
        lastFaces.forEach(f => { const id = f.identity; if (id && id.matched) { if (!seen.has(id.name)) { seen.add(id.name); names.push(id.name); } } else unknown++; });
        const parts = names.slice(); if (unknown) parts.push(`${unknown} unknown ${unknown === 1 ? 'person' : 'people'}`);
        const text = parts.length ? `I see ${parts.join(' and ')}` : 'I see nobody';
        if (!guardSpeak(text)) showToast(text, 'info');
    }
}

// The loop: runs only while the switch is on. Camera off = it waits and looks at nothing.
function handTick() {
    handTimer = null;
    if (!handCfg.on) return;
    let wait = 1000;
    if (handState === 'ready' && currentStream && videoEl.readyState >= 2 && !document.hidden) {
        handOnSign(handLook(), performance.now());
        wait = clamp(handRunMs / HAND_TIME_SHARE, HAND_EVERY_MS, 1500); handWaitMs = wait;
        if (handRunCount % 8 === 1) handRenderStatus();
    } else if (!currentStream) { handHold = null; handPill.classList.add('hidden'); }
    handTimer = setTimeout(handTick, wait);
}
function handStart() {
    if (!handCfg.on) return;
    if (handState === 'failed') handState = 'off';
    handEnsureLoaded();
    if (!handTimer) handTimer = setTimeout(handTick, 300);
}
function handStop() {
    clearTimeout(handTimer); handTimer = null; handHold = null; handRestUntil = 0; handWaitMs = HAND_EVERY_MS;
    handPill.classList.add('hidden');
}
function handRenderStatus() {
    const text = !handCfg.on ? 'Off. Nothing is loaded and nothing runs.'
        : handState === 'loading' ? 'Loading the hand model (about 8 MB, first time only)…'
        : handState === 'failed' ? 'The hand model could not be loaded. Internet is needed the first time.'
        : handState !== 'ready' ? 'Starting…'
        : !currentStream ? 'Ready. Start the camera to use the signs.'
        : `On: about ${(1000 / clamp(handRunMs / HAND_TIME_SHARE, HAND_EVERY_MS, 1500)).toFixed(1)} looks a second, ${Math.round(handRunMs)} ms each.`;
    setText(handStatus, text);
}
function handRenderRows() {
    handRows.textContent = '';
    HAND_SIGNS.forEach(s => {
        const row = document.createElement('label');
        row.className = 'flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800';
        const name = document.createElement('span'); name.className = 'w-28 shrink-0 text-xs font-semibold text-slate-200'; name.textContent = `${s.icon} ${s.label}`;
        const sel = document.createElement('select');
        sel.className = 'flex-1 min-w-0 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200'; sel.dataset.handSign = s.key;
        Object.keys(HAND_ACTIONS).forEach(a => { const o = document.createElement('option'); o.value = a; o.textContent = HAND_ACTIONS[a]; sel.appendChild(o); });
        sel.value = handActionOf(s.key);
        sel.addEventListener('change', () => { if (sel.value === 'none') delete handCfg.map[s.key]; else handCfg.map[s.key] = sel.value; handSave(); });
        row.append(name, sel); handRows.appendChild(row);
    });
}
handToggle.addEventListener('change', () => {
    handCfg.on = handToggle.checked; handSave();
    if (handCfg.on) handStart(); else handStop();
    handRenderStatus();
});

handToggle.checked = handCfg.on;
handRenderRows(); handRenderStatus();
if (handCfg.on) handStart();
