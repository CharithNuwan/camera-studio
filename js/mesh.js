// Camera Studio - mesh.js
// "Precise Mood": the face mesh model (about 470 points and 50 expression scores per face), and the
// "Personal Mood Memory": each saved person's own normal face and range, kept with their profile.
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// FACE MESH (MediaPipe Face Landmarker, Apache-2.0) - loaded only when the switch is on
// =========================================================================
const MESH_LIB_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs';
const MESH_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const MESH_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const MESH_EVERY_MS = 110;          // fastest pace: about 9 times a second (never on every camera frame)
const MESH_TIME_SHARE = 0.15;       // the mesh may use about 15% of the time: a slow device runs it less often
// The handful of face movements taken from the 50 expression scores
const MESH_FEATURES = ['smile', 'frown', 'lopside', 'browUp', 'browDown', 'browDiff', 'eyeWide', 'jawOpen', 'squint', 'sneer'];
const MESH_SIGNED = { lopside: true, browDiff: true };      // left-minus-right numbers (can be + or -)
const MOOD_FLOOR_KEYS = ['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised'];
const MOOD_MEMORY_ANGLES = ['Front', 'Left', 'Right'];      // angles that count for "mood memory complete"

let meshLandmarker = null, meshState = 'off';               // off | loading | ready | failed
let meshDelegates = ['GPU', 'CPU'];                         // tried in this order
let meshInputMaxW = 0;                                      // 0 = the camera picture as it is; else it is shrunk to this width first
const meshCanvas = document.createElement('canvas'), meshCtx = meshCanvas.getContext('2d');
let meshLastRunTs = 0, meshLastStamp = 0, meshFailCount = 0, meshRunMs = 0, meshRunCount = 0;
let moodMemoryDirty = false, moodMemoryLastSaveTs = 0;

// How long to wait between two mesh runs on THIS device (one run costs ~15 ms on a fast device, ~110 ms on a slow one)
function getMeshIntervalMs() { return clamp(meshRunMs / MESH_TIME_SHARE, MESH_EVERY_MS, 1200); }

async function ensureFaceMeshLoaded() {
    if (meshState === 'ready' || meshState === 'loading') return meshState === 'ready';
    meshState = 'loading';
    try {
        const lib = await import(MESH_LIB_URL);
        const fileset = await lib.FilesetResolver.forVisionTasks(MESH_WASM_URL);
        const make = delegate => lib.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MESH_MODEL_URL, delegate },
            runningMode: 'VIDEO', numFaces: 4, outputFaceBlendshapes: true,
            minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4, minTrackingConfidence: 0.4
        });
        let made = null, lastErr = null;
        for (const d of meshDelegates) { try { made = await make(d); if (d === 'CPU' && !meshInputMaxW) meshInputMaxW = 960; break; } catch (e) { lastErr = e; } }
        if (!made) throw lastErr || new Error('no delegate');
        meshLandmarker = made;
        meshState = 'ready'; meshFailCount = 0; meshRunCount = 0; meshRunMs = 0;
        showToast('Precise Mood ready (face mesh loaded).', 'success');
    } catch (err) {
        meshState = 'failed'; meshLandmarker = null;
        showToast('Face mesh could not be loaded (internet needed the first time). Mood works as before.', 'warn');
    }
    return meshState === 'ready';
}

function meshFeaturesFromBlendshapes(b) {
    const g = k => b[k] || 0, avg2 = (a, c) => (g(a) + g(c)) / 2;
    return {
        smile: avg2('mouthSmileLeft', 'mouthSmileRight'),
        frown: avg2('mouthFrownLeft', 'mouthFrownRight'),
        lopside: g('mouthSmileLeft') - g('mouthSmileRight'),
        browUp: Math.max(g('browInnerUp'), avg2('browOuterUpLeft', 'browOuterUpRight')),
        browDown: avg2('browDownLeft', 'browDownRight'),
        browDiff: (g('browOuterUpLeft') - g('browDownLeft')) - (g('browOuterUpRight') - g('browDownRight')),
        eyeWide: avg2('eyeWideLeft', 'eyeWideRight'),
        jawOpen: g('jawOpen'),
        squint: avg2('eyeSquintLeft', 'eyeSquintRight'),
        sneer: avg2('noseSneerLeft', 'noseSneerRight')
    };
}

// Runs the mesh on the camera picture and hands every followed face its own expression numbers.
// (boxes are compared in "detection picture" units: targetW x targetH)
function runFaceMeshStep(tracks, targetW, targetH, now) {
    if (!isMeshMoodEnabled || !tracks.length) return;
    if (meshState === 'off') { ensureFaceMeshLoaded(); return; }
    if (meshState !== 'ready' || !meshLandmarker || (now - meshLastRunTs) < getMeshIntervalMs()) return;
    meshLastRunTs = now;
    let res;
    const t0 = performance.now();
    try {
        meshLastStamp = Math.max(meshLastStamp + 1, t0);          // time stamps must always go up
        let src = videoEl;
        const vw = videoEl.videoWidth || 0, vh = videoEl.videoHeight || 0;
        if (meshInputMaxW > 0 && vw > meshInputMaxW) {
            const w = meshInputMaxW, h = Math.round(vh * w / vw);
            if (meshCanvas.width !== w || meshCanvas.height !== h) { meshCanvas.width = w; meshCanvas.height = h; }
            meshCtx.drawImage(videoEl, 0, 0, w, h); src = meshCanvas;
        }
        res = meshLandmarker.detectForVideo(src, meshLastStamp);
        meshFailCount = 0;
    } catch (err) {
        if (++meshFailCount >= 3) { meshState = 'failed'; showToast('Face mesh stopped working on this device. Mood works as before.', 'warn'); }
        return;
    }
    // The first runs are a slow warm-up (seconds) and must not set the pace; one odd slow run counts as 400 ms at most
    if (++meshRunCount > 2) { const took = Math.min(400, performance.now() - t0); meshRunMs = meshRunMs ? meshRunMs * 0.7 + took * 0.3 : took; }
    const found = [];
    (res.faceLandmarks || []).forEach((lm, i) => {
        const cats = res.faceBlendshapes && res.faceBlendshapes[i] ? res.faceBlendshapes[i].categories : null;
        if (!cats || !lm.length) return;
        let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
        for (const p of lm) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
        found.push({ box: { x: x0 * targetW, y: y0 * targetH, width: (x1 - x0) * targetW, height: (y1 - y0) * targetH }, cats });
    });
    const used = new Set();
    tracks.forEach(tr => {
        let best = -1, bestIou = 0.25;
        found.forEach((f, i) => { if (used.has(i)) return; const iou = computeBoxIoU(f.box, tr.box); if (iou > bestIou) { bestIou = iou; best = i; } });
        if (best < 0) return;
        used.add(best);
        const b = {}; found[best].cats.forEach(c => { b[c.categoryName] = c.score; });
        const f = meshFeaturesFromBlendshapes(b);
        const gapMs = getMeshIntervalMs(), follow = gapMs > 300 ? 0.8 : 0.5;      // few readings: follow each one more closely
        if (!tr.meshEma || (now - (tr.meshTs || 0)) > Math.max(1500, 3 * gapMs)) tr.meshEma = f;
        else MESH_FEATURES.forEach(k => { tr.meshEma[k] += (f[k] - tr.meshEma[k]) * follow; });
        tr.meshTs = now;
    });
}

// ---- A "normal face" model: for every movement its resting value (n) and how far this person usually goes (hi) ----
function makeMoodModel() { return { ms: 0, n: {}, hi: {} }; }
function learnMoodModel(m, f, dt) {
    const quick = m.ms < 2500;
    MESH_FEATURES.forEach(k => {
        const v = f[k];
        if (typeof m.n[k] !== 'number') { m.n[k] = v; m.hi[k] = 0; return; }
        const dev = v - m.n[k];
        // The resting value of a movement is its LOWEST usual value: it follows "less" quickly and "more"
        // very slowly, so a long smile does not become the new normal. Left-right numbers use a slow average.
        const tau = quick ? 800 : (MESH_SIGNED[k] ? 60000 : (dev < 0 ? 2500 : 240000));
        m.n[k] += dev * Math.min(1, dt / tau);
        const far = Math.abs(v - m.n[k]);
        m.hi[k] += (far - m.hi[k]) * Math.min(1, dt / (far > m.hi[k] ? 1500 : 300000));
    });
    m.ms += dt;
}
// Turns the movements into 0..1 cues, measured from this model's normal face
function meshCuesFromModel(f, m) {
    const knowsRange = m.ms > 20000;
    // a person with small expressions gets a smaller scale (their own range), never below minSpan
    const span = (k, def, minSpan) => (knowsRange && m.hi[k] > 0) ? clamp(0.8 * m.hi[k], minSpan, def) : def;
    const up = (k, dead, def, minSpan) => ramp(f[k] - m.n[k], dead, dead + span(k, def, minSpan));
    const side = (k, dead, def, minSpan) => ramp(Math.abs(f[k] - m.n[k]), dead, dead + span(k, def, minSpan));
    const smile = up('smile', 0.06, 0.40, 0.16), mouthOpen = up('jawOpen', 0.06, 0.40, 0.18);
    return {
        smile,
        frown: up('frown', 0.04, 0.20, 0.08) * (1 - smile),
        smirk: side('lopside', 0.08, 0.25, 0.12) * (1 - ramp(f.jawOpen - m.n.jawOpen, 0.15, 0.40)),
        browRaise: up('browUp', 0.07, 0.35, 0.15),
        furrow: up('browDown', 0.06, 0.30, 0.12),
        browAsym: side('browDiff', 0.10, 0.35, 0.15),
        eyeWide: up('eyeWide', 0.06, 0.30, 0.12),
        mouthOpen,
        squint: up('squint', 0.08, 0.35, 0.15),
        sneer: up('sneer', 0.06, 0.30, 0.12)
    };
}

// =========================================================================
// PERSONAL MOOD MEMORY (only when its switch is on; kept inside the person's profile)
// =========================================================================
function isTrackNameSteady(tr) {
    return Boolean(tr && tr.identity && tr.identity.matched && tr.votes && tr.votes.length >= 3 && tr.votes.every(v => v && v.matched && v.name === tr.identity.name));
}
// The memory of the person on this face, for the head angle they show right now (null if not sure who it is)
function getTrackMoodMemoryAngle(tr, create) {
    if (!isMoodMemoryEnabled || !isFaceRecogEnabled || !tr.pts || !isTrackNameSteady(tr)) return null;
    const prof = enrolledProfiles.find(p => p.nameLower === tr.identity.name.toLowerCase());
    if (!prof) return null;
    const pose = getYawPitchPose(makeLandmarkView(tr.pts)).pose;
    if (!prof.moodMemory || prof.moodMemory.v !== 1) { if (!create) return null; prof.moodMemory = { v: 1, angles: {} }; }
    let a = prof.moodMemory.angles[pose];
    if (!a) { if (!create) return null; a = prof.moodMemory.angles[pose] = { ms: 0, floor: {}, mesh: makeMoodModel() }; }
    if (!a.mesh) a.mesh = makeMoodModel();
    if (!a.floor) a.floor = {};
    return a;
}
function getMoodMemoryPct(prof) {
    const mm = prof && prof.moodMemory;
    return Math.round(100 * MOOD_MEMORY_ANGLES.reduce((s, a) => s + Math.min(1, ((mm && mm.angles && mm.angles[a] && mm.angles[a].ms) || 0) / 8000), 0) / MOOD_MEMORY_ANGLES.length);
}
function saveMoodMemorySoon(now, force) {
    if (!moodMemoryDirty || (!force && (now - moodMemoryLastSaveTs) < 30000)) return;
    moodMemoryDirty = false; moodMemoryLastSaveTs = now;
    saveProfiles().catch(() => {});
}

// Part 1: what the mood net ALWAYS says about this person (a resting face that "looks sad") is taken off.
// rawExpr = the un-adjusted mood numbers (used for learning), expr = the numbers to correct.
function applyMoodMemoryToExpressions(expr, rawExpr, tr, face, now) {
    if (!isMoodMemoryEnabled || !expr || !rawExpr) return expr;
    const a = getTrackMoodMemoryAngle(tr, true);
    if (!a) return expr;
    const dt = clamp(now - (tr.mmTs || now), 0, 500); tr.mmTs = now;
    MOOD_FLOOR_KEYS.forEach(k => {
        const v = rawExpr[k] || 0;
        if (typeof a.floor[k] !== 'number') { a.floor[k] = v; return; }
        const dev = v - a.floor[k];
        a.floor[k] += dev * Math.min(1, dt / (dev < 0 ? 2500 : 240000));
    });
    a.ms += dt;
    if (dt > 0) moodMemoryDirty = true;
    saveMoodMemorySoon(now, false);
    // Not used until this angle was watched for 30 s; a "Calibrate Resting Face" baseline has priority
    if (a.ms < 30000 || (isUseRestingBaselineEnabled && getActiveRestingBaselineForFace(face))) return expr;
    const adj = { ...expr }; let freed = 0;
    MOOD_FLOOR_KEYS.forEach(k => {
        const cut = Math.min(expr[k] || 0, 0.8 * Math.min(0.6, a.floor[k] || 0));
        adj[k] = (expr[k] || 0) - cut; freed += cut;
    });
    adj.neutral = clamp((expr.neutral || 0) + freed, 0, 1);
    return adj;
}

// Part 2: the face-mesh cues. They are measured from this person's own normal face when the memory knows it,
// otherwise from a normal face learned during this session. Mixed with the older 68-point cues when both exist.
function addMeshCues(geoCues, tr, metrics, now) {
    if (!isMeshMoodEnabled || !tr.meshEma || (now - (tr.meshTs || 0)) > Math.max(700, 2.5 * getMeshIntervalMs())) return geoCues;
    const dt = clamp(now - (tr.meshLearnTs || now), 0, 500); tr.meshLearnTs = now;
    if (!tr.meshModel) tr.meshModel = makeMoodModel();
    learnMoodModel(tr.meshModel, tr.meshEma, dt);
    const a = getTrackMoodMemoryAngle(tr, true);
    if (a) { learnMoodModel(a.mesh, tr.meshEma, dt); if (dt > 0) moodMemoryDirty = true; }
    const personal = Boolean(a && a.mesh.ms >= 10000);
    const model = personal ? a.mesh : (tr.meshModel.ms >= 1500 ? tr.meshModel : null);
    if (!model) return geoCues;
    const mc = meshCuesFromModel(tr.meshEma, model), out = {};
    ['smile', 'frown', 'smirk', 'browRaise', 'furrow', 'browAsym', 'eyeWide', 'mouthOpen'].forEach(k => {
        out[k] = geoCues ? 0.65 * mc[k] + 0.35 * (geoCues[k] || 0) : mc[k];
    });
    out.squint = mc.squint; out.sneer = mc.sneer;
    out.weight = 1; out.calibrated = Boolean(geoCues && geoCues.calibrated); out.mesh = true; out.personal = personal;
    metrics.cueState = 'on';
    return out;
}

// One line for the mood panel
function describeMeshStatus(metrics) {
    if (meshState === 'loading' || meshState === 'off') return 'Face mesh: loading (one-time download)...';
    if (meshState === 'failed') return 'Face mesh: could not load — using shape cues';
    const c = metrics && metrics.cues;
    if (!c || !c.mesh) return 'Face mesh: ON — waiting for a face';
    return `Face mesh: ON (${c.personal ? "this person's own normal face" : 'normal face of this session'}) • ${(1000 / getMeshIntervalMs()).toFixed(1)}x/s (${Math.round(meshRunMs)} ms each)`;
}
