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
                    restingBaseline: p.restingBaseline || null, updatedAt: p.updatedAt
                }));
                tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(false);
            } catch (_) { resolve(false); }
        });
    } else {
        try {
            localStorage.setItem(STORAGE_KEYS.PROFILES_FALLBACK, JSON.stringify(enrolledProfiles.map(p => ({
                name: p.name, descriptors: p.descriptors, enabled: p.enabled !== false, colorIdx: p.colorIdx,
                baselineEAR: p.baselineEAR, restingBaseline: p.restingBaseline || null, updatedAt: p.updatedAt
            }))));
        } catch (_) {}
    }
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

function makeFaceThumbnail(sourceEl, box, srcW, srcH, size = 84) {
    try {
        const px = box.width * 0.22, py = box.height * 0.22;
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
