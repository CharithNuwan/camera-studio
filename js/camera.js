// Camera Studio - camera.js
// Camera start / stop / flip and the camera frame (shape, size, pin, full screen)
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 11. CAMERA START / STOP
// =========================================================================
async function populateCameraList() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
        const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
        if (!cams.length) return;
        const prev = cameraSelect.value;
        cameraSelect.innerHTML = '';
        cams.forEach((c, i) => {
            const opt = document.createElement('option');
            opt.value = c.deviceId; opt.textContent = c.label || `Camera ${i + 1}`;
            cameraSelect.appendChild(opt);
        });
        if (prev && cams.some(c => c.deviceId === prev)) cameraSelect.value = prev;
        flipCameraBtn.classList.toggle('hidden', cams.length < 2 && !isPhoneLike);
    } catch (_) {}
}

function syncCanvasSizes() {
    const rect = cameraStage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr)), h = Math.max(1, Math.round(rect.height * dpr));
    if (overlayCanvas.width !== w || overlayCanvas.height !== h) { overlayCanvas.width = w; overlayCanvas.height = h; }
    const pr = polygraphCanvas.getBoundingClientRect();
    if (pr.width > 0 && pr.height > 0) {
        const pw = Math.round(pr.width * dpr), ph = Math.round(pr.height * dpr);
        if (polygraphCanvas.width !== pw || polygraphCanvas.height !== ph) { polygraphCanvas.width = pw; polygraphCanvas.height = ph; }
    }
}

// ---- v19: camera frame layout (shape / fit / size / pin / full screen) ----
function getStageAspect() {
    const fixed = FRAME_SHAPES[frameShape];
    if (fixed) return fixed;
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    return (currentStream && vw > 0 && vh > 0) ? clamp(vw / vh, 0.42, 2.4) : 16 / 9;
}

function applyStageLayout(save) {
    cameraStage.style.setProperty('--stage-ar', getStageAspect().toFixed(4));
    cameraStage.style.setProperty('--stage-scale', (frameSizePct / 100).toFixed(2));
    cameraStage.style.setProperty('--stage-maxvh', isFramePinned ? '50' : '85');
    videoEl.style.objectFit = frameFit === 'contain' ? 'contain' : 'cover';
    stageDock.classList.toggle('is-pinned', isFramePinned && !isStageFull);
    stageDock.classList.toggle('is-full', isStageFull);
    document.body.classList.toggle('stage-full-open', isStageFull);

    frameShapeSelect.value = frameShape; frameFitSelect.value = frameFit;
    frameSizeSlider.value = String(frameSizePct); frameSizeVal.textContent = `${frameSizePct}%`;
    framePinBtn.textContent = isFramePinned ? 'Pin on Top: ON' : 'Pin on Top: OFF';
    framePinBtn.classList.toggle('bg-indigo-600', isFramePinned); framePinBtn.classList.toggle('border-indigo-400', isFramePinned);
    framePinBtn.classList.toggle('text-white', isFramePinned);
    framePinBtn.classList.toggle('bg-slate-800', !isFramePinned); framePinBtn.classList.toggle('border-slate-700', !isFramePinned);
    stageFullIconOpen.classList.toggle('hidden', isStageFull); stageFullIconClose.classList.toggle('hidden', !isStageFull);
    stageFullBtn.title = isStageFull ? 'Exit full screen' : 'Full screen';
    stageFullBtn.setAttribute('aria-label', stageFullBtn.title);

    if (save) {
        try { localStorage.setItem(STORAGE_KEYS.FRAME_LAYOUT, JSON.stringify({ frameShape, frameFit, frameSizePct, isFramePinned })); } catch (_) {}
    }
    lastCanvasSyncPerf = performance.now(); syncCanvasSizes(); redrawCurrentOverlay();
}

function loadFrameLayout() {
    try {
        const cfg = JSON.parse(localStorage.getItem(STORAGE_KEYS.FRAME_LAYOUT) || 'null');
        if (!cfg) return;
        if (Object.prototype.hasOwnProperty.call(FRAME_SHAPES, cfg.frameShape)) frameShape = cfg.frameShape;
        if (cfg.frameFit === 'cover' || cfg.frameFit === 'contain') frameFit = cfg.frameFit;
        if (typeof cfg.frameSizePct === 'number' && Number.isFinite(cfg.frameSizePct)) frameSizePct = clamp(Math.round(cfg.frameSizePct), 30, 100);
        if (typeof cfg.isFramePinned === 'boolean') isFramePinned = cfg.isFramePinned;
    } catch (_) {}
}

function setStageFull(on) {
    isStageFull = Boolean(on);
    applyStageLayout(false);
    // Also ask the browser to hide its own bars where it can (not on iPhone — the page view still fills the screen there)
    try {
        const root = document.documentElement;
        if (isStageFull && root.requestFullscreen && !document.fullscreenElement) {
            const p = root.requestFullscreen(); if (p && p.catch) p.catch(() => {});
        } else if (!isStageFull && document.fullscreenElement && document.exitFullscreen) {
            const p = document.exitFullscreen(); if (p && p.catch) p.catch(() => {});
        }
    } catch (_) {}
}

// Keep the phone screen awake while the camera is live
async function requestWakeLock() {
    if (!('wakeLock' in navigator) || wakeLockSentinel || wakeLockPending || !currentStream || document.hidden) return;
    wakeLockPending = true;
    try {
        const lock = await navigator.wakeLock.request('screen');
        if (!currentStream) { try { lock.release(); } catch (_) {} }
        else { wakeLockSentinel = lock; lock.addEventListener('release', () => { if (wakeLockSentinel === lock) wakeLockSentinel = null; }); }
    } catch (_) {}
    wakeLockPending = false;
}
function releaseWakeLock() {
    const lock = wakeLockSentinel; wakeLockSentinel = null;
    try { if (lock) lock.release(); } catch (_) {}
}

// Front <-> back camera on phones; on a computer with several cameras it steps to the next one
async function flipCamera() {
    const track = currentStream ? currentStream.getVideoTracks()[0] : null;
    const cur = (track && track.getSettings) ? track.getSettings() : {};
    const knowsFacing = cur.facingMode === 'user' || cur.facingMode === 'environment';
    if (currentStream && !knowsFacing && cameraSelect.options.length > 1) {
        cameraSelect.selectedIndex = (cameraSelect.selectedIndex + 1) % cameraSelect.options.length;
        return startCamera(cameraSelect.value);
    }
    preferredFacing = (knowsFacing ? cur.facingMode : preferredFacing) === 'user' ? 'environment' : 'user';
    await startCamera('', preferredFacing);
    showToast(preferredFacing === 'user' ? 'Front camera' : 'Back camera', 'info');
}

async function startCamera(deviceId = '', facing = '') {
    hideError();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showError('Camera Unavailable', 'Your browser does not support webcam access on this URL. Use HTTPS or localhost.');
        return;
    }
    stopCamera();
    try {
        let stream = null;
        try {
            const constraints = deviceId
                ? { audio: false, video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } }
                : { audio: false, video: { facingMode: { ideal: facing || preferredFacing }, width: { ideal: 1280 }, height: { ideal: 720 } } };
            stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (_) {
            stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }
        currentStream = stream;
        videoEl.srcObject = stream;
        videoEl.classList.remove('hidden');
        await videoEl.play();
        // Phones can take the camera away (another app, a call): go back to a clean "offline" state
        const liveVideoTrack = stream.getVideoTracks()[0];
        if (liveVideoTrack) liveVideoTrack.addEventListener('ended', () => {
            if (currentStream !== stream) return;
            stopCamera(); showToast('The device stopped the camera. Press Start Camera again.', 'warn');
        });

        cameraPlaceholder.classList.add('hidden');
        detectionBanner.classList.remove('hidden');
        cameraStatusDot.className = 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse';
        cameraStatusText.textContent = 'LIVE';
        startBtn.disabled = true; stopBtn.disabled = false; snapshotBtn.disabled = false; recordBtn.disabled = false;

        applyCameraEnhancement(); applyStageLayout(false); requestWakeLock(); await populateCameraList();
        try {
            const liveTrack = stream.getVideoTracks()[0], liveId = liveTrack && liveTrack.getSettings ? liveTrack.getSettings().deviceId : '';
            if (liveId && Array.from(cameraSelect.options).some(o => o.value === liveId)) cameraSelect.value = liveId;
        } catch (_) {}
        const needed = getNeededLiveModels();
        if (needed.length) { setDetectionEnabled(true); ensureModels(needed); }
        else { detectionBannerTitle.textContent = 'CAMERA LIVE'; detectionBannerSub.textContent = 'Pick a preset or toggle AI modules below'; fpsBadge.textContent = 'Live • Fast'; }

        lastMoodTickTs = Date.now(); lastFpsUpdateTime = performance.now(); framesSinceLastFps = 0;
        if (animationFrameId) cancelAnimationFrame(animationFrameId);
        animationFrameId = requestAnimationFrame(mainLoop);
    } catch (err) {
        showError('Unable to Start Camera', err.message || 'Check camera permissions and close other apps using the webcam.');
    }
}

function stopCamera() {
    clearFocus(true);
    saveMoodMemorySoon(Date.now(), true);      // v22: keep what was learned about people's normal faces
    if (animationFrameId) { cancelAnimationFrame(animationFrameId); animationFrameId = null; }
    if (isRecording) stopRecording();
    if (laughGameActive) finishLaughGame(true);
    if (blinkGameActive) finishBlinkGame(true);
    if (verdictHideTimer) { clearTimeout(verdictHideTimer); verdictHideTimer = null; }
    isBusyWithModalFlow = false; isQuestionActive = false; askQuestionBtn.disabled = false;
    countdownOverlay.classList.add('hidden'); verdictStamp.classList.add('hidden');

    if (currentStream) { currentStream.getTracks().forEach(t => t.stop()); currentStream = null; }
    videoEl.srcObject = null; videoEl.classList.add('hidden');
    lastPredictions = []; lastFaces = []; lastMoodDetections = []; liveTracks = [];
    previousPersonCount = 0; eyesCurrentlyClosed = false; eyesClosedSince = 0; eyeTrail = [];
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

    cameraPlaceholder.classList.remove('hidden'); detectionBanner.classList.add('hidden');
    cameraStatusDot.className = 'w-2 h-2 rounded-full bg-slate-500'; cameraStatusText.textContent = 'OFFLINE';
    startBtn.disabled = false; stopBtn.disabled = true; snapshotBtn.disabled = true; recordBtn.disabled = true;
    fpsBadge.textContent = '-- FPS';
    updateDetectionUI([], [], []);
    updateLiveMoodPillBars(null, null);
    setFaceIdDebug(isFaceRecogEnabled ? 'Camera Offline' : 'Face ID Standby', '', 'slate');
    releaseWakeLock(); applyStageLayout(false);
}
