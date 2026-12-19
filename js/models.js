// Camera Studio - models.js
// Loads the AI libraries and models only when they are needed
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 5. LAZY MODEL LOADER
// =========================================================================
let aiLibrariesPromise = null;

function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src; s.async = true;
        s.onload = () => resolve(true);
        s.onerror = () => { s.remove(); reject(new Error(`Could not download ${src}`)); };
        document.head.appendChild(s);
    });
}

// Downloads the AI scripts on first use (nothing heavy at page start). Safe to call many times.
function waitForLibraries() {
    if (aiLibrariesPromise) return aiLibrariesPromise;
    aiLibrariesPromise = (async () => {
        if (typeof faceapi === 'undefined') await loadScriptOnce(FACE_API_SCRIPT_URL);
        // One shared TensorFlow.js: COCO-SSD uses the copy bundled inside face-api
        if (typeof window.tf === 'undefined') window.tf = faceapi.tf;
        if (typeof cocoSsd === 'undefined') await loadScriptOnce(COCO_SSD_SCRIPT_URL);
        let gpuOk = false;
        try { gpuOk = await window.tf.setBackend('webgl'); } catch (_) {}
        if (!gpuOk) {
            try { await window.tf.setBackend('cpu'); } catch (_) {}
            showToast('WebGL is not available — AI will run slowly on the CPU.', 'warn');
        }
        try { await window.tf.ready(); } catch (_) {}
        return true;
    })().catch(err => {
        console.warn('AI libraries failed to load:', err);
        aiLibrariesPromise = null; // allow a retry (for example after the internet comes back)
        return false;
    });
    return aiLibrariesPromise;
}

function updateModelStatusBadges(loadingName = '') {
    const cnt = Object.values(modelLoaded).filter(Boolean).length;
    modelsLoadedBadge.textContent = `Models: ${cnt}/${TOTAL_MODEL_COUNT}`;
    if (loadingName) {
        aiStatusBadge.textContent = `Loading ${loadingName}...`;
        aiStatusBadge.classList.remove('hidden');
        headerSub.textContent = `Downloading ${loadingName} weights (cached after first load)...`;
    } else {
        aiStatusBadge.classList.add('hidden');
        headerSub.textContent = cnt === 0
            ? '100% local in-browser AI • Lazy-loaded models (0/8 on startup)'
            : `100% local in-browser AI • ${cnt}/${TOTAL_MODEL_COUNT} models loaded in memory`;
    }

    if (modelLoaded.recognition) {
        const engOk = liveIdEngine === 'accurate_ssd' ? (modelLoaded.ssdFace && modelLoaded.fullLandmark) : modelLoaded.tinyLandmark;
        if (isFaceRecogEnabled && !engOk) {
            faceIdStatusBadge.textContent = 'Face ID: Loading...';
            faceIdStatusBadge.className = 'px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-200 animate-pulse';
        } else {
            faceIdStatusBadge.textContent = 'Face ID: Ready';
            faceIdStatusBadge.className = 'px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-500/40 text-[10px] font-bold text-indigo-200';
        }
    } else if (modelPromises.recognition) {
        faceIdStatusBadge.textContent = 'Face ID: Loading...';
        faceIdStatusBadge.className = 'px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-200 animate-pulse';
    } else {
        faceIdStatusBadge.textContent = isFaceRecogEnabled ? 'Face ID: Standby' : 'Face ID: Idle';
        faceIdStatusBadge.className = 'px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300';
    }
}

// The graphics chip must build its programs the first time each model runs (this takes seconds).
// Doing it here, with a clear message, avoids a silent freeze in the middle of live detection.
async function warmUpModel(key, label) {
    try {
        // Only the nets that run on every live frame are warmed up (Face ID compiles on its first real use)
        if (!window.tf || window.tf.getBackend() !== 'webgl' || !['tinyFace', 'tinyLandmark', 'expression', 'ageGender'].includes(key)) return;
        aiStatusBadge.textContent = `Warming up ${label}...`;
        aiStatusBadge.classList.remove('hidden');
        headerSub.textContent = `Preparing ${label} on the graphics chip (slow only the first time)...`;
        await new Promise(r => setTimeout(r, 40));   // let the message paint first
        const side = FACE_NET_SIZE;
        const c = document.createElement('canvas'); c.width = side; c.height = side;
        const cx = c.getContext('2d'); cx.fillStyle = '#777'; cx.fillRect(0, 0, side, side);
        if (key === 'tinyFace') {
            const sp = SPEED_PROFILES[speedProfile] || SPEED_PROFILES.balanced;
            await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: isTurboMode ? sp.tinyInput : Math.max(320, sp.tinyInput), scoreThreshold: 0.6 }));
        } else if (key === 'tinyLandmark') await runNetOnCanvas(c, t => faceapi.detectFaceLandmarksTiny(t));
        else if (key === 'expression') await runNetOnCanvas(c, t => faceapi.nets.faceExpressionNet.predictExpressions(t));
        else if (key === 'ageGender') await runNetOnCanvas(c, t => faceapi.nets.ageGenderNet.predictAgeAndGender(t));
    } catch (_) { /* warm-up is optional */ }
}

async function loadSingleModel(key) {
    if (modelLoaded[key]) return true;
    if (modelPromises[key]) return modelPromises[key];
    const labels = {
        coco: 'Body (COCO-SSD)', tinyFace: 'Face Detector', tinyLandmark: '68pt Tiny Landmarks',
        ssdFace: 'SSD Accurate Face', fullLandmark: '68pt Full Landmarks', expression: 'Moods',
        recognition: 'Face ID', ageGender: 'Age & Gender'
    };
    modelPromises[key] = (async () => {
        if (!(await waitForLibraries())) throw new Error('AI scripts failed to load.');
        updateModelStatusBadges(labels[key] || key);
        if (key === 'coco') cocoModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        else if (key === 'tinyFace') await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL);
        else if (key === 'tinyLandmark') await faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL);
        else if (key === 'ssdFace') await faceapi.nets.ssdMobilenetv1.loadFromUri(FACE_MODEL_URL);
        else if (key === 'fullLandmark') await faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL);
        else if (key === 'expression') await faceapi.nets.faceExpressionNet.loadFromUri(FACE_MODEL_URL);
        else if (key === 'recognition') await faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL);
        else if (key === 'ageGender') await faceapi.nets.ageGenderNet.loadFromUri(FACE_MODEL_URL);
        await warmUpModel(key, labels[key] || key);
        modelLoaded[key] = true;
        return true;
    })().catch(err => {
        console.warn('Model load failed:', key, err);
        delete modelPromises[key];
        showToast(`Failed to load ${labels[key] || key}.`, 'error');
        return false;
    }).finally(() => {
        if (modelLoaded[key]) delete modelPromises[key];
        updateModelStatusBadges('');
    });
    return modelPromises[key];
}

async function ensureModels(keys) {
    const res = await Promise.all(keys.map(k => loadSingleModel(k)));
    return res.every(Boolean);
}

function isLiveFaceIdModelReady() {
    if (!modelLoaded.recognition) return false;
    return liveIdEngine === 'accurate_ssd'
        ? (modelLoaded.ssdFace && modelLoaded.fullLandmark)
        : (modelLoaded.tinyFace && modelLoaded.tinyLandmark);
}

function getNeededLiveModels() {
    const need = new Set();
    if (isFullBodyEnabled) need.add('coco');
    const needsFace = isFaceBoxEnabled || isEyeTrackingEnabled || isMoodTrackingEnabled ||
        isAgeGenderEnabled || isFaceRecogEnabled || isBattleEnabled || isLieMeterEnabled ||
        laughGameActive || blinkGameActive || isAutoSmileEnabled || isDrowsyAlarmEnabled ||
        arPropMode !== 'none' || privacyMaskMode !== 'none';
    if (needsFace) {
        need.add('tinyFace');
        if (isEyeTrackingEnabled || isMoodTrackingEnabled || isAgeGenderEnabled || isFaceRecogEnabled ||
            isLieMeterEnabled || blinkGameActive || isDrowsyAlarmEnabled || arPropMode !== 'none') {
            need.add('tinyLandmark');
        }
    }
    if (isMoodTrackingEnabled || isBattleEnabled || laughGameActive || isAutoSmileEnabled || arPropMode === 'mood_emoji' || arPropMode === 'party') {
        need.add('expression');
        need.add('tinyLandmark');   // v18: moods always use the landmark-aligned face crop
    }
    if (isFaceRecogEnabled) {
        need.add('recognition');
        if (liveIdEngine === 'accurate_ssd') { need.add('ssdFace'); need.add('fullLandmark'); }
    }
    if (isAgeGenderEnabled) need.add('ageGender');
    return Array.from(need);
}

function setDetectionEnabled(enabled) {
    isDetectionEnabled = enabled;
    toggleDetectionBtn.textContent = isDetectionEnabled ? 'Detection: ON' : 'Detection: OFF';
    toggleDetectionBtn.className = isDetectionEnabled
        ? 'px-3.5 py-2 rounded-xl bg-emerald-600/25 border border-emerald-500/45 text-emerald-200 text-xs font-bold cursor-pointer transition'
        : 'px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer transition';
    if (!isDetectionEnabled) {
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        lastPredictions = []; lastFaces = []; lastMoodDetections = []; liveTracks = [];
        updateDetectionUI([], [], []);
    } else {
        const needed = getNeededLiveModels();
        if (needed.length) ensureModels(needed);
    }
}

function activateDetectionForFeature(label = '') {
    const needed = getNeededLiveModels();
    if (needed.length) {
        if (!isDetectionEnabled) setDetectionEnabled(true);
        ensureModels(needed).then(() => {
            if (label && currentStream) showToast(`${label} ready!`, 'success');
            updateModelStatusBadges('');
        });
    }
    applyCameraEnhancement();
    redrawCurrentOverlay();
    updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
}
