// Camera Studio - profiles.js
// Saved faces: browser database, profile maths, photo quality, thumbnails
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 6. INDEXEDDB STORAGE & PROFILE MATH
// =========================================================================
function openProfilesDb() {
    return new Promise(resolve => {
        if (!window.indexedDB) return resolve(null);
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = e => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'nameLower' });
            };
            req.onsuccess = e => resolve(e.target.result);
            req.onerror = () => resolve(null);
        } catch (_) { resolve(null); }
    });
}

function euclideanDistance(a, b) {
    let sum = 0; const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) { const d = a[i] - b[i]; sum += d * d; }
    return Math.sqrt(sum);
}

function computeCentroid(vectors) {
    if (!vectors || !vectors.length) return null;
    const sum = new Array(128).fill(0);
    vectors.forEach(v => { for (let i = 0; i < 128; i++) sum[i] += v[i]; });
    for (let i = 0; i < 128; i++) sum[i] /= vectors.length;
    return sum;
}

function recomputeProfileDerivedStats(prof) {
    prof.centroid = computeCentroid(prof.descriptors);
    if (prof.centroid && prof.descriptors.length >= 3) {
        const dists = prof.descriptors.map(d => euclideanDistance(d, prof.centroid));
        const avg = dists.reduce((a, b) => a + b, 0) / dists.length;
        prof.sampleOutlierFlags = dists.map(d => d > Math.max(0.55, avg + 0.18));
    } else prof.sampleOutlierFlags = prof.descriptors.map(() => false);
    // v21 angle profile: which pictures belong to which head angle, and a centre point per angle
    prof.poseIdx = {}; prof.poseCentroids = {};
    prof.descriptors.forEach((_, i) => { const k = getSamplePose(prof, i); (prof.poseIdx[k] = prof.poseIdx[k] || []).push(i); });
    Object.keys(prof.poseIdx).forEach(k => { prof.poseCentroids[k] = computeCentroid(prof.poseIdx[k].map(i => prof.descriptors[i])); });
}

// ---- v21 angle profile helpers ----
function getSamplePose(prof, i) {
    const m = prof.samplesMeta[i];
    return (m && PROFILE_ANGLES.includes(m.pose)) ? m.pose : 'Front';
}
// The angles this person already has at least one picture of
function getProfileAngles(prof) {
    return PROFILE_ANGLES.filter(a => prof.poseIdx && prof.poseIdx[a] && prof.poseIdx[a].length);
}
function describeProfileAngles(prof) {
    const have = getProfileAngles(prof);
    return `${PROFILE_ANGLES.map(a => `${a} ${have.includes(a) ? '✓' : '–'}`).join('  ')}  (${have.length}/${PROFILE_ANGLES.length})`;
}
// How much of this person the app has learned, 0-100: head angles (a second picture per angle counts a bit
// more) and - when Personal Mood Memory is on - their normal face for Front / Left / Right.
function getProfileProgressPct(prof) {
    const face = PROFILE_ANGLES.reduce((s, a) => { const c = ((prof.poseIdx && prof.poseIdx[a]) || []).length; return s + (c >= 2 ? 1 : (c === 1 ? 0.7 : 0)); }, 0) / PROFILE_ANGLES.length;
    if (!isMoodMemoryEnabled) return Math.round(face * 100);
    return Math.round(65 * face + 0.35 * getMoodMemoryPct(prof));
}
// How good one saved picture is (higher = better; 0 or less = the first to go)
function sampleStrength(prof, i) {
    const m = prof.samplesMeta[i] || {};
    if (prof.sampleOutlierFlags && prof.sampleOutlierFlags.length === prof.descriptors.length && prof.sampleOutlierFlags[i]) return -1000;
    return (m.quality === 'Dark' || m.quality === 'Soft' || m.quality === 'Imported') ? 0 : (m.sharpness || 100);
}
function weakestSampleIndex(prof, indices) {
    let weak = indices[0], score = Infinity;
    indices.forEach(i => { const sc = sampleStrength(prof, i); if (sc < score) { score = sc; weak = i; } });
    return weak;
}
// Too many pictures: the angle that is most over its share gives up its weakest one
// (so a rare angle - one Left picture - is never pushed out by a pile of Front pictures)
function trimProfileSamples(prof) {
    while (prof.descriptors.length > PROFILE_MAX_SAMPLES) {
        const groups = {};
        prof.descriptors.forEach((_, i) => { const k = getSamplePose(prof, i); (groups[k] = groups[k] || []).push(i); });
        const over = k => groups[k].length - PROFILE_ANGLE_CAP[k];
        const k = Object.keys(groups).sort((a, b) => over(b) - over(a))[0];
        const drop = weakestSampleIndex(prof, groups[k]);
        prof.descriptors.splice(drop, 1); prof.samplesMeta.splice(drop, 1);
        if (prof.sampleOutlierFlags) prof.sampleOutlierFlags.splice(drop, 1);
    }
}

// Text typed by the user for a saved person (group, note): one line, cut to a sane length
function cleanProfileText(v, max) { return (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max); }

// Two saved entries of one person become one: "from" is added to "into" and removed from the list
function joinProfiles(from, into) {
    into.descriptors.push(...from.descriptors); into.samplesMeta.push(...from.samplesMeta);
    trimProfileSamples(into);
    if (!into.baselineEAR && from.baselineEAR) into.baselineEAR = from.baselineEAR;
    if (!into.restingBaseline && from.restingBaseline) into.restingBaseline = from.restingBaseline;
    if (!into.moodMemory && from.moodMemory) into.moodMemory = from.moodMemory;
    if (!into.group && from.group) into.group = from.group;
    if (!into.note && from.note) into.note = from.note;
    into.enabled = true; into.updatedAt = new Date().toISOString();
    recomputeProfileDerivedStats(into);
    enrolledProfiles = enrolledProfiles.filter(p => p !== from);
    moodLogMove(from.nameLower, into.name);      // js/moodlog.js: the mood history of both becomes one
    // an earlier "wrong name" correction for this name is no longer wanted
    liveTracks.forEach(t => { if (t.rejectedNames) t.rejectedNames.delete(into.nameLower); });
    pendingNewFaces.forEach(c => c.rejected.delete(into.nameLower));
}

function normalizeProfile(p, idx = 0) {
    const descs = Array.isArray(p.descriptors) ? p.descriptors.filter(d => Array.isArray(d) && d.length === 128) : [];
    const meta = Array.isArray(p.samplesMeta) ? p.samplesMeta.slice(0, descs.length) : [];
    while (meta.length < descs.length) {
        meta.push({ quality: 'Imported', pose: 'Front', sharpness: null, brightness: null, thumb: null, source: 'import', createdAt: p.updatedAt || new Date().toISOString() });
    }
    const prof = {
        name: (p.name || 'Unnamed').trim(),
        nameLower: (p.name || 'Unnamed').trim().toLowerCase(),
        descriptors: descs,
        samplesMeta: meta,
        enabled: p.enabled !== false,
        colorIdx: typeof p.colorIdx === 'number' ? p.colorIdx : idx,
        baselineEAR: (typeof p.baselineEAR === 'number' && p.baselineEAR >= 0.19 && p.baselineEAR <= 0.42) ? p.baselineEAR : null,
        restingBaseline: (p.restingBaseline && typeof p.restingBaseline === 'object') ? p.restingBaseline : null,
        moodMemory: (p.moodMemory && typeof p.moodMemory === 'object' && p.moodMemory.v === 1 && p.moodMemory.angles) ? p.moodMemory : null,
        group: cleanProfileText(p.group, 24), note: cleanProfileText(p.note, 200),      // v30: group and note
        updatedAt: p.updatedAt || new Date().toISOString()
    };
    recomputeProfileDerivedStats(prof);
    return prof;
}

async function loadProfiles() {
    dbInstance = await openProfilesDb();
    if (dbInstance) {
        usingIndexedDb = true;
        storageModeBadge.textContent = 'IndexedDB';
        storageModeBadge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300';
        const loaded = await new Promise(resolve => {
            try {
                const tx = dbInstance.transaction(DB_STORE, 'readonly');
                const req = tx.objectStore(DB_STORE).getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => resolve([]);
            } catch (_) { resolve([]); }
        });
        if (loaded.length) {
            enrolledProfiles = loaded.map((p, i) => normalizeProfile(p, i)).filter(p => p.descriptors.length > 0);
            return;
        }
        try {
            const raw = localStorage.getItem(STORAGE_KEYS.PROFILES_FALLBACK);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length) {
                    enrolledProfiles = parsed.map((p, i) => normalizeProfile(p, i)).filter(p => p.descriptors.length > 0);
                    await saveProfiles();
                    return;
                }
            }
        } catch (_) {}
        enrolledProfiles = [];
    } else {
        usingIndexedDb = false;
        storageModeBadge.textContent = 'localStorage';
        try {
            const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.PROFILES_FALLBACK) || '[]');
            enrolledProfiles = Array.isArray(parsed) ? parsed.map((p, i) => normalizeProfile(p, i)).filter(p => p.descriptors.length > 0) : [];
        } catch (_) { enrolledProfiles = []; }
    }
}

async function saveProfiles() {
    enrolledProfiles.forEach(p => { p.nameLower = p.name.toLowerCase(); recomputeProfileDerivedStats(p); });
    if (usingIndexedDb && dbInstance) {
        await new Promise(resolve => {
            try {
                const tx = dbInstance.transaction(DB_STORE, 'readwrite');
                const store = tx.objectStore(DB_STORE);
                store.clear();
                enrolledProfiles.forEach(p => store.put({
                    name: p.name, nameLower: p.nameLower, descriptors: p.descriptors, samplesMeta: p.samplesMeta,
                    enabled: p.enabled !== false, colorIdx: p.colorIdx, baselineEAR: p.baselineEAR,
                    restingBaseline: p.restingBaseline || null, moodMemory: p.moodMemory || null, group: p.group || '', note: p.note || '', updatedAt: p.updatedAt
                }));
                tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(false);
            } catch (_) { resolve(false); }
        });
    } else {
        try {
            localStorage.setItem(STORAGE_KEYS.PROFILES_FALLBACK, JSON.stringify(enrolledProfiles.map(p => ({
                name: p.name, descriptors: p.descriptors, enabled: p.enabled !== false, colorIdx: p.colorIdx,
                baselineEAR: p.baselineEAR, restingBaseline: p.restingBaseline || null, moodMemory: p.moodMemory || null, group: p.group || '', note: p.note || '', updatedAt: p.updatedAt
            }))));
        } catch (_) {}
    }
    cloudNoteLocalChange();   // js/cloud.js: when signed in, the change also goes to the cloud a little later
}

// =========================================================================
// 7. QUALITY, POSE BUCKETS, FACE-ROI BACKLIGHT & THUMBNAILS
// =========================================================================
function computeCropSharpnessAndBrightness(canvas, x, y, w, h) {
    const cx = Math.max(0, Math.floor(x)), cy = Math.max(0, Math.floor(y));
    const cw = Math.max(8, Math.min(canvas.width - cx, Math.floor(w)));
    const ch = Math.max(8, Math.min(canvas.height - cy, Math.floor(h)));
    if (cw < 8 || ch < 8) return { brightness: 120, sharpness: 0 };
    const sw = 64, sh = 64;
    roiCanvas.width = sw; roiCanvas.height = sh;
    roiCtx.filter = 'none';
    roiCtx.drawImage(canvas, cx, cy, cw, ch, 0, 0, sw, sh);
    const d = roiCtx.getImageData(0, 0, sw, sh).data;
    const gray = new Float32Array(sw * sh);
    let sumLum = 0;
    for (let i = 0; i < gray.length; i++) {
        const lum = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
        gray[i] = lum; sumLum += lum;
    }
    let lapSum = 0, lapSq = 0, cnt = 0;
    for (let r = 1; r < sh - 1; r++) {
        for (let c = 1; c < sw - 1; c++) {
            const idx = r * sw + c;
            const lap = -4 * gray[idx] + gray[idx - 1] + gray[idx + 1] + gray[idx - sw] + gray[idx + sw];
            lapSum += lap; lapSq += lap * lap; cnt++;
        }
    }
    const mean = lapSum / cnt;
    return { brightness: Math.round(sumLum / gray.length), sharpness: Math.round((lapSq / cnt) - mean * mean) };
}

// pad = how much extra room around the box (0 = the face only, nothing of a neighbour)
function makeFaceThumbnail(sourceEl, box, srcW, srcH, size = 84, pad = 0.22) {
    try {
        const px = box.width * pad, py = box.height * pad;
        const sx = clamp(box.x - px, 0, srcW - 4), sy = clamp(box.y - py, 0, srcH - 4);
        const sw = clamp(box.width + px * 2, 4, srcW - sx), sh = clamp(box.height + py * 2, 4, srcH - sy);
        const tc = document.createElement('canvas'); tc.width = size; tc.height = size;
        tc.getContext('2d').drawImage(sourceEl, sx, sy, sw, sh, 0, 0, size, size);
        return tc.toDataURL('image/jpeg', 0.78);
    } catch (_) { return null; }
}

function buildAutoIdFilter(sampleBrightness) {
    let b = isEnhanceEnabled ? enhanceBrightness : 100;
    let c = isEnhanceEnabled ? enhanceContrast : 100;
    let s = isEnhanceEnabled ? enhanceSaturation : 100;
    if (isFaceRoiBoostEnabled && sampleBrightness < 102) {
        b = Math.max(b, clamp(Math.round((124 / Math.max(28, sampleBrightness)) * 100), 112, 165));
        c = Math.max(c, 114); s = Math.max(s, 106);
    }
    return (b === 100 && c === 100 && s === 100) ? 'none' : `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
}

function getYawPitchPose(landmarks) {
    if (!landmarks) return { yaw: 0, pitch: 0.6, pose: 'Front' };
    const le = landmarks.getLeftEye(), re = landmarks.getRightEye(), nose = landmarks.getNose();
    if (!le.length || !re.length || !nose[3]) return { yaw: 0, pitch: 0.6, pose: 'Front' };
    const avg = pts => pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
    const lc = avg(le), rc = avg(re);
    const eyeDist = Math.max(1, Math.hypot(rc.x - lc.x, rc.y - lc.y));
    // Measured along the line of the eyes, so a TILTED head (ear towards the shoulder) is not mistaken
    // for a head turned to the side
    const ux = (rc.x - lc.x) / eyeDist, uy = (rc.y - lc.y) / eyeDist;
    const nx = nose[3].x - (lc.x + rc.x) / 2, ny = nose[3].y - (lc.y + rc.y) / 2;
    const yaw = (nx * ux + ny * uy) / eyeDist;
    const pitch = (ny * ux - nx * uy) / eyeDist;
    let pose = 'Front';
    if (yaw < -0.16) pose = 'Left';
    else if (yaw > 0.16) pose = 'Right';
    else if (pitch < 0.44) pose = 'Up';
    else if (pitch > 0.78) pose = 'Down';
    return { yaw, pitch, pose };
}

function classifySampleQuality(stats, yawRatio) {
    if (stats.brightness < 55) return 'Dark';
    if (stats.brightness > 225) return 'Bright';
    if (Math.abs(yawRatio) > 0.24) return 'Side Angle';
    if (stats.sharpness < 80) return 'Soft';
    return 'Good';
}
