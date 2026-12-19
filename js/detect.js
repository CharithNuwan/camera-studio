// Camera Studio - detect.js
// The live detection loop (find faces once, then follow them)
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 17. LIVE DETECTION LOOP
// =========================================================================
// ---- v20 Face ID: every followed face is checked on its OWN sharp crop ----
// (Before v20 the whole picture was shrunk, faces were searched again and then matched back to the followed
//  faces by position - a missed face could hand its neighbour's name to the wrong person.)

// The same eyes-and-mouth centred square face-api cuts for its recognition net, but taken from the
// full-size camera frame. Returns where the crop sits (full-frame pixels and inside the 150px picture).
function drawTrackIdCrop(track, kx, ky, vw, vh, filter) {
    const p = track.pts;
    if (!p) return null;
    const avg = (a, b) => { let x = 0, y = 0; for (let i = a; i < b; i++) { x += p[i].x * kx; y += p[i].y * ky; } return { x: x / (b - a), y: y / (b - a) }; };
    const le = avg(36, 42), re = avg(42, 48), mo = avg(48, 68);
    const size = Math.floor(((Math.hypot(mo.x - le.x, mo.y - le.y) + Math.hypot(mo.x - re.x, mo.y - re.y)) / 2) / 0.45);
    const x = Math.floor(Math.max(0, (le.x + re.x + mo.x) / 3 - 0.5 * size)), y = Math.floor(Math.max(0, (le.y + re.y + mo.y) / 3 - 0.43 * size));
    const w = Math.min(size, vw - x), h = Math.min(size, vh - y);
    if (!(w >= 20 && h >= 20)) return null;
    const sc = ID_NET_SIZE / Math.max(w, h), dw = w * sc, dh = h * sc, dx = (ID_NET_SIZE - dw) / 2, dy = (ID_NET_SIZE - dh) / 2;
    idCropCtx.filter = 'none'; idCropCtx.fillStyle = '#000'; idCropCtx.fillRect(0, 0, ID_NET_SIZE, ID_NET_SIZE);
    idCropCtx.filter = filter || 'none';
    idCropCtx.drawImage(frameCanvas, x, y, w, h, dx, dy, dw, dh);
    idCropCtx.filter = 'none';
    return { x, y, width: w, height: h, dx, dy, dw, dh };
}

// One Face ID "look" at one followed face: its 128-number face print + how clear the picture was
async function readTrackFaceIdSample(tr, kx, ky, vw, vh, now) {
    let box, stats;
    if ((now - (tr.idBrightTs || 0)) >= 2000) {
        // Measure the plain picture first: a dark face gets the same automatic brightening as before
        box = drawTrackIdCrop(tr, kx, ky, vw, vh, 'none');
        if (!box) return null;
        stats = computeCropSharpnessAndBrightness(idCropCanvas, box.dx, box.dy, box.dw, box.dh);
        tr.idBrightness = stats.brightness; tr.idBrightTs = now;
        const filter = buildAutoIdFilter(tr.idBrightness);
        if (filter !== 'none') { drawTrackIdCrop(tr, kx, ky, vw, vh, filter); stats = computeCropSharpnessAndBrightness(idCropCanvas, box.dx, box.dy, box.dw, box.dh); }
    } else {
        box = drawTrackIdCrop(tr, kx, ky, vw, vh, buildAutoIdFilter(tr.idBrightness));
        if (!box) return null;
        stats = computeCropSharpnessAndBrightness(idCropCanvas, box.dx, box.dy, box.dw, box.dh);
    }
    const desc = await runNetOnCanvas(idCropCanvas, t => faceapi.nets.faceRecognitionNet.computeFaceDescriptor(t));
    if (!desc || desc.length !== 128) return null;
    const yp = getYawPitchPose(makeLandmarkView(tr.pts));     // head angle of this look (which "slot" it belongs to)
    return {
        vec: Array.from(desc), box: { x: box.x, y: box.y, width: box.width, height: box.height },
        detBox: { x: box.x / kx, y: box.y / ky, width: box.width / kx, height: box.height / ky },
        stats, pose: yp.pose, yaw: yp.yaw, ts: now
    };
}

// focus (v28 crowd mode only) = the one face that was prepared for a look on this frame
async function runTrackFaceIdStep(tracks, activeProfiles, kx, ky, vw, vh, sp, now, focus) {
    const ready = focus ? tracks.filter(tr => !tr.lost && (tr.pts || tr.idDist)) : tracks.filter(tr => tr.pts && !tr.lost);
    const waiting = focus ? focus.filter(tr => tr.pts) : ready.filter(tr => isTrackIdDue(tr, now, sp.faceIdCacheMs)).sort((a, b) => (a.lastDescTs || 0) - (b.lastDescTs || 0));
    if (!waiting.length) return;
    // One face per frame keeps the picture smooth; a face that has no name yet may take a second slot
    const due = focus ? waiting : waiting.slice(0, waiting.some(tr => !tr.identity) ? 2 : 1);
    let fresh = false;
    try {
        for (const tr of due) {
            tr.lastDescTs = now;
            const sample = await readTrackFaceIdSample(tr, kx, ky, vw, vh, now);
            if (!sample) {
                if (!tr.identity) tr.identity = makeUnknownIdentity(999, 'Face not clear enough for ID');
                tr.lastDescTs = now - sp.faceIdCacheMs + 450;     // try again soon
                continue;
            }
            tr.idSample = sample;
            const row = computeProfileDistanceRow(sample.vec, activeProfiles, sample.pose), prev = tr.idDist || {}, next = {};
            activeProfiles.forEach((it, i) => {
                const key = it.profile.nameLower, old = prev[key];
                // Smooth over the last looks; a sudden big change (another person stepped in) is taken at once
                next[key] = (typeof old === 'number' && Math.abs(row[i] - old) <= 0.22) ? old + (row[i] - old) * ID_DIST_ALPHA : row[i];
            });
            tr.idDist = next; tr.idFresh = true; fresh = true;
        }
        if (!fresh) return;
        assignLiveTrackIdentities(ready, activeProfiles);
        updateFaceIdDebugFromTracks(ready);
        // Self-learning helpers (both use this frame's pictures, so they run before the next frame is grabbed)
        if (!isBusyWithModalFlow && !focus) {             // (crowd mode only names people: nothing is saved or learned)
            await tryAutoEnrollUnknown(due, ready, vw, vh, now);
            await tryAutoImproveMatchedProfiles(due, ready, vw, vh, now);
        }
    } catch (idErr) {
        setFaceIdDebug('Face ID error', (idErr && idErr.message) || '', 'rose');
    }
}

// ---- v18 fast engine helpers ----
function joinCanvasFilters(a, b) {
    const parts = [a, b].filter(f => f && f !== 'none');
    return parts.length ? parts.join(' ') : 'none';
}

// Copying a camera frame into a canvas is the expensive part (~6 ms), so it is done ONCE per frame;
// every face crop is then cut from this copy (cheap).
function grabVideoFrame(vw, vh) {
    if (frameGrabbedFor === liveFrameCounter) return;
    if (frameCanvas.width !== vw || frameCanvas.height !== vh) { frameCanvas.width = vw; frameCanvas.height = vh; }
    frameCtx.drawImage(videoEl, 0, 0, vw, vh);
    frameGrabbedFor = liveFrameCounter;
}

// Runs the 68-point net on ONE followed face. The crop comes straight from the full-resolution video
// (sharper than the small detection canvas). Returns the 68 points in detection-canvas units.
async function readTrackLandmarks(track, kx, ky) {
    const b = track.box, sx = b.x * kx, sy = b.y * ky, sw = b.width * kx, sh = b.height * ky;
    if (!(sw >= 12 && sh >= 12)) return null;
    const scale = FACE_NET_SIZE / Math.max(sw, sh), dw = sw * scale, dh = sh * scale;
    const dx = (FACE_NET_SIZE - dw) / 2, dy = (FACE_NET_SIZE - dh) / 2;
    lmCropCtx.filter = 'none'; lmCropCtx.fillStyle = '#000'; lmCropCtx.fillRect(0, 0, FACE_NET_SIZE, FACE_NET_SIZE);
    lmCropCtx.filter = joinCanvasFilters(buildEnhanceFilterString(), track.boostFilter);
    lmCropCtx.drawImage(frameCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
    lmCropCtx.filter = 'none';
    const lm = await runNetOnCanvas(lmCropCanvas, t => faceapi.detectFaceLandmarksTiny(t));
    const src = lm && lm.positions;
    if (!src || src.length < 68) return null;
    const pts = new Array(68);
    for (let i = 0; i < 68; i++) pts[i] = { x: (sx + (src[i].x - dx) / scale) / kx, y: (sy + (src[i].y - dy) / scale) / ky };
    return pts;
}

// Feeds a small canvas to a face-api net as a GPU tensor (skips face-api's extra canvas copy)
async function runNetOnCanvas(canvas, fn) {
    const t = faceapi.tf.browser.fromPixels(canvas);
    try { return await fn(t); } finally { t.dispose(); }
}

// Moves the followed box together with the landmarks, so the slow face finder is only needed now and then.
// finderBox = what the face finder said on this frame (null on "follow" frames).
function followBoxFromLandmarks(track, pts, finderBox, detW, detH) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < 68; i++) {
        const p = pts[i];
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    const lw = maxX - minX, lh = maxY - minY;
    if (!(lw > 3 && lh > 3)) { track.lost = true; return; }
    const refFrom = b => {
        const ref = { ox: (b.x - minX) / lw, oy: (b.y - minY) / lh, sw: b.width / lw, sh: b.height / lh };
        return (ref.sw > 0.6 && ref.sw < 2.6 && ref.sh > 0.6 && ref.sh < 2.6 && Math.abs(ref.ox) < 1.2 && Math.abs(ref.oy) < 1.2) ? ref : null;
    };
    // "How does the finder's box sit around this face's landmark cloud?" — averaged over time,
    // so the shown box glides with the landmarks instead of jumping whenever the finder runs.
    const fresh = refFrom(finderBox || track.box);
    if (!track.lmRef) { track.lmRef = fresh; if (finderBox) track.box = { ...finderBox }; return; }
    if (finderBox && fresh) {
        const r0 = track.lmRef, k = 0.3;
        track.lmRef = { ox: r0.ox + (fresh.ox - r0.ox) * k, oy: r0.oy + (fresh.oy - r0.oy) * k, sw: r0.sw + (fresh.sw - r0.sw) * k, sh: r0.sh + (fresh.sh - r0.sh) * k };
    }
    const r = track.lmRef, ob = track.box;
    const nw = r.sw * lw, nh = r.sh * lh, nx = minX + r.ox * lw, ny = minY + r.oy * lh;
    const ratio = nw / Math.max(1, ob.width), cx = nx + nw / 2, cy = ny + nh / 2;
    const jump = Math.hypot(cx - (ob.x + ob.width / 2), cy - (ob.y + ob.height / 2));
    if (ratio < 0.65 || ratio > 1.5 || cx < 0 || cy < 0 || cx > detW || cy > detH || jump > ob.width * 0.6) {
        if (finderBox) { track.box = { ...finderBox }; track.lmRef = fresh; }   // trust the finder and start over
        else track.lost = true;
        return;
    }
    const a = 0.6;
    track.box = { x: ob.x + (nx - ob.x) * a, y: ob.y + (ny - ob.y) * a, width: ob.width + (nw - ob.width) * a, height: ob.height + (nh - ob.height) * a };
}

// The same square "aligned" crop face-api uses for the mood / age nets (eyes + mouth centred).
function drawAlignedFaceCrop(track, kx, ky, vw, vh, withBoost) {
    const p = track.pts;
    if (!p) return false;
    const avg = (a, b) => { let x = 0, y = 0; for (let i = a; i < b; i++) { x += p[i].x * kx; y += p[i].y * ky; } return { x: x / (b - a), y: y / (b - a) }; };
    const le = avg(36, 42), re = avg(42, 48), mo = avg(48, 68);
    const size = ((Math.hypot(mo.x - le.x, mo.y - le.y) + Math.hypot(mo.x - re.x, mo.y - re.y)) / 2) / 0.45;
    const x = Math.max(0, (le.x + re.x + mo.x) / 3 - 0.5 * size), y = Math.max(0, (le.y + re.y + mo.y) / 3 - 0.43 * size);
    const w = Math.min(size, vw - x), h = Math.min(size, vh - y);
    if (!(w >= 10 && h >= 10)) return false;
    const sc = FACE_NET_SIZE / Math.max(w, h);
    alignCtx.filter = 'none'; alignCtx.fillStyle = '#000'; alignCtx.fillRect(0, 0, FACE_NET_SIZE, FACE_NET_SIZE);
    alignCtx.filter = joinCanvasFilters(buildEnhanceFilterString(), withBoost ? track.boostFilter : '');
    alignCtx.drawImage(frameCanvas, x, y, w, h, 0, 0, w * sc, h * sc);
    alignCtx.filter = 'none';
    return true;
}

// Face-ROI Backlight Boost: measured on the (un-boosted) aligned crop about once per second per face.
// Returns true when a boost filter is active for this face.
function refreshTrackBacklightBoost(track, now) {
    track.lastBoostCheckTs = now;
    if (!isFaceRoiBoostEnabled) { track.boostFilter = ''; return false; }
    probeCtx.drawImage(alignCanvas, 16, 16, 80, 80, 0, 0, 16, 16);
    const d = probeCtx.getImageData(0, 0, 16, 16).data;
    let sum = 0, cnt = 0;
    for (let i = 0; i < d.length; i += 4) { sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; cnt++; }
    const br = cnt ? sum / cnt : 128;
    if (br < 92) track.boostFilter = `brightness(${Math.round(clamp((122 / Math.max(25, br)) * 100, 115, 195) / 10) * 10}%) contrast(118%) saturate(108%)`;
    else if (br > 205) track.boostFilter = 'brightness(85%) contrast(118%) saturate(108%)';
    else track.boostFilter = '';
    return Boolean(track.boostFilter);
}

function prepareAlignedCrop(track, kx, ky, vw, vh, now) {
    if ((now - (track.lastBoostCheckTs || 0)) >= 1000) {
        if (!drawAlignedFaceCrop(track, kx, ky, vw, vh, false)) return false;
        return refreshTrackBacklightBoost(track, now) ? drawAlignedFaceCrop(track, kx, ky, vw, vh, true) : true;
    }
    return drawAlignedFaceCrop(track, kx, ky, vw, vh, true);
}

function isTrackIdDue(tr, now, cacheMs) {
    if (!tr.identity || tr.identity.loading) return true;
    const since = now - (tr.lastDescTs || 0);
    // A new face that is being learned is looked at more often, so its 6 samples come in a few seconds
    if (!tr.identity.matched && (isAutoEnrollUnknownEnabled || pendingNewFaces.some(c => c.forced)) && now >= (tr.newFaceQuietUntil || 0)) return since >= Math.min(cacheMs, 450);
    // A name confirmed by 3 identical checks is re-checked less often
    const confirmed = tr.identity.matched && tr.votes.length >= 3 && tr.votes.every(v => v && v.matched && v.name === tr.identity.name);
    return since >= (confirmed ? Math.min(cacheMs * 3, 6000) : cacheMs);
}

// ---- v28 experimental "Everyone (names only)" mode ----
// The face finder runs on every frame and gives every face a box. Only ONE face per frame gets the
// detailed look (its landmarks, then its Face ID crop), so the work per frame does not grow with the crowd.
function isCrowdIdDue(tr, now, cacheMs) {
    if (!tr.identity || tr.identity.loading) return true;
    const since = now - (tr.lastDescTs || 0);
    if (!tr.identity.matched) return since >= CROWD_RECHECK_UNKNOWN_MS;
    const confirmed = tr.votes.length >= 3 && tr.votes.every(v => v && v.matched && v.name === tr.identity.name);
    return since >= (confirmed ? CROWD_RECHECK_KNOWN_MS : cacheMs);
}
// Picks the face whose turn it is and reads its landmarks. Returns [that face] or [].
async function prepareCrowdFocus(canId, kx, ky, vw, vh, sp, now) {
    for (const tr of activeFaceTracks) { tr.lastSeen = now; tr.pts = null; tr.metrics = null; tr.rawExpr = null; tr.lost = false; }
    if (!canId) return [];
    // faces without a name first, then the one that waited longest; a re-check gives way on every other frame
    const next = activeFaceTracks.filter(tr => isCrowdIdDue(tr, now, sp.faceIdCacheMs))
        .sort((a, b) => ((a.identity ? 1 : 0) - (b.identity ? 1 : 0)) || ((a.lastDescTs || 0) - (b.lastDescTs || 0)))[0];
    if (!next || (next.identity && (liveFrameCounter % 2))) return [];
    grabVideoFrame(vw, vh);
    next.pts = await readTrackLandmarks(next, kx, ky);
    if (next.pts) return [next];
    next.lastDescTs = now;
    if (!next.identity) next.identity = makeUnknownIdentity(999, 'Face not clear enough for ID');
    return [];
}

// v18 live loop: the slow face FINDER runs only now and then; in between, each known face is FOLLOWED
// with the small landmark net (and the mood net) on a tight crop. About 3x faster than finding every frame.
async function detectFrame() {
    // Safety net: if one AI frame ever hangs (GPU hiccup), let the loop start again after 25 s
    if (isDetectingFrame && performance.now() - lastDetectRunPerf > 25000) isDetectingFrame = false;
    if (!currentStream || videoEl.readyState < 2 || !isDetectionEnabled || isDetectingFrame) return;
    const needed = getNeededLiveModels();
    if (!needed.length) {
        if (lastFaces.length || lastPredictions.length) {
            lastPredictions = []; lastFaces = []; lastMoodDetections = []; liveTracks = []; activeFaceTracks = [];
            redrawCurrentOverlay(); updateDetectionUI([], [], []);
        }
        return;
    }
    const sp = SPEED_PROFILES[speedProfile] || SPEED_PROFILES.balanced, nowPerf = performance.now();
    if (sp.minIntervalMs > 0 && (nowPerf - lastDetectRunPerf) < sp.minIntervalMs) return;
    lastDetectRunPerf = nowPerf; isDetectingFrame = true;
    const t0 = performance.now(), frameStream = currentStream, myFrame = ++liveFrameCounter;
    try {
        const vw = videoEl.videoWidth || 640, vh = videoEl.videoHeight || 480;
        const targetW = isCrowdMode ? Math.min(vw, CROWD_DET_W) : (isTurboMode ? sp.detW : Math.min(Math.max(480, sp.detW), vw));
        const targetH = Math.max(1, Math.round(targetW * (vh / vw)));
        if (detCanvas.width !== targetW || detCanvas.height !== targetH) { detCanvas.width = targetW; detCanvas.height = targetH; liveTracks = []; }
        const kx = vw / targetW, ky = vh / targetH, now = Date.now();
        activeFaceTracks = activeFaceTracks.filter(t => liveTracks.includes(t));   // tracks cleared elsewhere (stop / toggles)

        let detCanvasFresh = false;
        const refreshDetCanvas = () => {
            if (detCanvasFresh) return;
            grabVideoFrame(vw, vh);
            detCtx.filter = buildEnhanceFilterString(); detCtx.drawImage(frameCanvas, 0, 0, targetW, targetH); detCtx.filter = 'none';
            detCanvasFresh = true;
        };

        const wantFace = needed.includes('tinyFace') && modelLoaded.tinyFace;
        const runLM = wantFace && modelLoaded.tinyLandmark && needed.includes('tinyLandmark');
        const runExpr = !isCrowdMode && runLM && modelLoaded.expression && needed.includes('expression');   // (crowd mode: no mood)

        // Is the (slow) face finder due on this frame?
        const anchorDue = wantFace && (isCrowdMode || !runLM || forceRedetect || !activeFaceTracks.length || (now - lastFullDetectTs) >= sp.redetectMs);

        // ---- Body detection (heavy: only now and then while faces are also being followed,
        //      and not on the same frame as the face finder, to avoid one long stutter) ----
        let personPreds = [];
        if (isFullBodyEnabled && modelLoaded.coco && cocoModel) {
            const sinceBody = now - lastCocoTs;
            if (!wantFace || (sinceBody >= sp.cocoMs && (!anchorDue || !activeFaceTracks.length || sinceBody >= sp.cocoMs * 2))) {
                refreshDetCanvas();
                cachedPersonPreds = (await cocoModel.detect(detCanvas, maxFacesLimit * 2, Math.min(confidenceThreshold, 0.5)))
                    .filter(p => p.class === 'person' && p.score >= confidenceThreshold).slice(0, maxFacesLimit);
                lastCocoTs = now;
            }
            personPreds = cachedPersonPreds;
        } else { cachedPersonPreds = []; lastCocoTs = 0; }

        const detectedFaces = [], moodDets = [];
        if (wantFace) {
            const activeProfiles = getActiveProfiles(), idModelReady = isLiveFaceIdModelReady();

            // ---- 1. Face finder: only when nothing is followed yet, a face was lost, or the timer is up ----
            const isAnchorFrame = anchorDue;
            if (isAnchorFrame) {
                const followedBefore = activeFaceTracks.slice(), boxBefore = new Map(followedBefore.map(t => [t, t.box]));
                refreshDetCanvas();
                const opts = new faceapi.TinyFaceDetectorOptions({
                    inputSize: isCrowdMode ? CROWD_FINDER_INPUT : (isTurboMode ? sp.tinyInput : Math.max(320, sp.tinyInput)),
                    scoreThreshold: clamp(confidenceThreshold - 0.18, 0.14, 0.28)
                });
                const dets = ((await faceapi.detectAllFaces(detCanvas, opts)) || [])
                    .filter(d => d && d.box)
                    .sort((a, b) => (b.box.width * b.box.height) - (a.box.width * a.box.height))
                    .slice(0, maxFacesLimit);
                const matched = matchTracksToRawFaces(dets.map(d => ({ detection: d })));
                matched.forEach((tr, i) => {
                    if (!tr) return;
                    tr.score = dets[i].score || 0; tr.lost = false; tr.missed = 0;
                    tr.finderBox = { ...tr.box };
                    // A face that is already followed keeps its smooth box (the finder only confirms it is still there)
                    const pb = boxBefore.get(tr);
                    if (pb && tr.lmRef && computeBoxIoU(pb, tr.box) >= 0.45) tr.box = pb;
                    // (crowd mode has no landmark-following: the finder's box is only smoothed a little)
                    else if (isCrowdMode && pb && computeBoxIoU(pb, tr.box) >= 0.45) tr.box = { x: pb.x + (tr.box.x - pb.x) * 0.6, y: pb.y + (tr.box.y - pb.y) * 0.6, width: pb.width + (tr.box.width - pb.width) * 0.6, height: pb.height + (tr.box.height - pb.height) * 0.6 };
                });
                activeFaceTracks = matched.filter(Boolean);
                lastFullDetectTs = now; forceRedetect = false;
                // The finder "blinks" sometimes: a followed face it missed stays for up to 2 quick re-checks
                followedBefore.forEach(tr => {
                    if (activeFaceTracks.includes(tr)) return;
                    const cx = tr.box.x + tr.box.width / 2, cy = tr.box.y + tr.box.height / 2;
                    const covered = dets.some(d => cx >= d.box.x && cx <= d.box.x + d.box.width && cy >= d.box.y && cy <= d.box.y + d.box.height);
                    if (runLM && !covered && !tr.lost && (tr.missed || 0) < 2 && activeFaceTracks.length < maxFacesLimit) {
                        tr.missed = (tr.missed || 0) + 1; tr.finderBox = null;
                        activeFaceTracks.push(tr); forceRedetect = true;
                    }
                });
            }

            // ---- 2. Follow each face: landmarks every frame, mood net every Nth frame, age now and then ----
            const crowdCanId = isCrowdMode && runLM && isFaceRecogEnabled && idModelReady && activeProfiles.length > 0;
            const crowdFocus = isCrowdMode ? await prepareCrowdFocus(crowdCanId, kx, ky, vw, vh, sp, now) : null;
            let ageBudget = 1;
            if (!isCrowdMode && runLM && activeFaceTracks.length) grabVideoFrame(vw, vh);
            for (const tr of (isCrowdMode ? [] : activeFaceTracks)) {
                tr.lastSeen = now;
                if (!runLM) { tr.pts = null; tr.metrics = null; continue; }
                const pts = await readTrackLandmarks(tr, kx, ky);
                if (!pts) { tr.pts = null; tr.metrics = null; continue; }
                followBoxFromLandmarks(tr, pts, isAnchorFrame ? (tr.finderBox || null) : null, targetW, targetH);
                tr.finderBox = null;
                if (tr.lost) { forceRedetect = true; continue; }   // keep the last good points for this frame
                tr.pts = pts;
                tr.metrics = computeEyeMetrics(makeLandmarkView(pts), kx);

                let alignReady = false;
                const ensureAligned = () => { if (!alignReady) alignReady = prepareAlignedCrop(tr, kx, ky, vw, vh, now); return alignReady; };
                if (!runExpr) tr.rawExpr = null;
                else if (!tr.rawExpr || ((liveFrameCounter + tr.id) % sp.exprEvery) === 0) {
                    if (ensureAligned()) {
                        const ex = await runNetOnCanvas(alignCanvas, t => faceapi.nets.faceExpressionNet.predictExpressions(t));
                        if (ex) { tr.rawExpr = { ...ex }; tr.exprFresh = true; }
                    }
                }
                if (isAgeGenderEnabled && modelLoaded.ageGender && ageBudget > 0 &&
                    (now - (tr.lastAgeTs || 0)) >= ((tr.ageSamples || 0) >= 4 ? 3000 : 900) && ensureAligned()) {
                    ageBudget--; tr.lastAgeTs = now;
                    try {
                        const ag = await runNetOnCanvas(alignCanvas, t => faceapi.nets.ageGenderNet.predictAgeAndGender(t));
                        if (ag && typeof ag.age === 'number') {
                            tr.age = (typeof tr.age === 'number') ? (tr.age * 0.7 + ag.age * 0.3) : ag.age;
                            if (!tr.gender || (ag.genderProbability || 0) >= 0.62) tr.gender = ag.gender;
                            tr.ageSamples = (tr.ageSamples || 0) + 1;
                        }
                    } catch (_) {}
                }
            }

            // Two boxes on the same face (the finder sometimes starts a second one): keep the older one
            if (activeFaceTracks.length > 1) {
                const extra = new Set();
                for (let i = 0; i < activeFaceTracks.length; i++) {
                    for (let j = i + 1; j < activeFaceTracks.length; j++) {
                        const a = activeFaceTracks[i], b = activeFaceTracks[j];
                        if (!extra.has(a) && !extra.has(b) && isSameFaceBox(a.box, b.box)) extra.add(a.id > b.id ? a : b);
                    }
                }
                if (extra.size) { activeFaceTracks = activeFaceTracks.filter(t => !extra.has(t)); liveTracks = liveTracks.filter(t => !extra.has(t)); }
            }

            // ---- 3. Face ID: each followed face on its own sharp crop (v20) ----
            if (isCrowdMode) {
                if (crowdCanId) { if (crowdFocus.length) await runTrackFaceIdStep(activeFaceTracks, activeProfiles, kx, ky, vw, vh, sp, now, crowdFocus); }
                else if (isFaceRecogEnabled && !idModelReady) setFaceIdDebug('Downloading Face ID model...', '', 'amber');
                else if (isFaceRecogEnabled) { setFaceIdDebug('No active profiles', 'Save people in a normal mode first', 'amber'); activeFaceTracks.forEach(tr => { tr.identity = makeUnknownIdentity(); }); }
                activeFaceTracks.forEach(tr => { tr.pts = null; });
            } else if (isFaceRecogEnabled && idModelReady && (activeProfiles.length || isAutoEnrollUnknownEnabled || pendingNewFaces.some(c => c.forced))) {
                if (runLM && activeFaceTracks.length) await runTrackFaceIdStep(activeFaceTracks, activeProfiles, kx, ky, vw, vh, sp, now);
            } else if (isFaceRecogEnabled && !idModelReady) {
                setFaceIdDebug('Downloading Face ID model...', '', 'amber');
            } else if (isFaceRecogEnabled && !activeProfiles.length && !isAutoEnrollUnknownEnabled) {
                setFaceIdDebug('No active profiles', 'Tick a saved profile, Enroll, or turn on Auto-Save Unknown', 'amber');
                activeFaceTracks.forEach(tr => { tr.identity = makeUnknownIdentity(); });
            }

            // v22 "Precise Mood": the face mesh gives every followed face its fine expression numbers
            if (runExpr && isMoodTrackingEnabled) runFaceMeshStep(activeFaceTracks, targetW, targetH, now);

            // ---- 4. Build the face list for the overlay and the panels ----
            for (const tr of activeFaceTracks) {
                const box = tr.box, metrics = runLM ? (tr.metrics || null) : null;
                const face = {
                    topLeft: [box.x, box.y], bottomRight: [box.x + box.width, box.y + box.height],
                    probability: tr.score || 0,
                    trackId: tr.id,
                    metrics,
                    identity: isFaceRecogEnabled ? (!idModelReady ? makeLoadingIdentity() : (tr.identity ? tr.identity : (crowdCanId ? Object.assign(makeLoadingIdentity(), { name: 'Checking…', reason: 'Waiting for its turn' }) : (activeProfiles.length || isAutoEnrollUnknownEnabled ? makeLoadingIdentity() : makeUnknownIdentity())))) : null,
                    age: isAgeGenderEnabled ? tr.age : null,
                    gender: isAgeGenderEnabled ? tr.gender : null,
                    advVibe: null,
                    learn: isCrowdMode ? null : getTrackLearnProgress(tr, now)          // v21: "learning" progress drawn on the face
                };
                let smoothed = null;
                if (runExpr && tr.rawExpr) {
                    smoothed = (tr.exprFresh || !tr.emaScores) ? smoothExpressionsWithEma(tr, tr.rawExpr) : tr.emaScores;
                    tr.exprFresh = false;
                }
                const adjusted = applyMoodMemoryToExpressions(applyRestingBaselineAdjustment(smoothed, face), smoothed, tr, face, now);
                const closedThresh = getClosedEyeThreshold(face);
                if (metrics) {
                    metrics.cues = (runExpr && isMoodTrackingEnabled) ? addMeshCues(updateTrackMoodCues(tr, metrics, smoothed, face, now), tr, metrics, now) : null;
                    metrics.stickyKey = tr.stableMoodKey || null;
                }
                if (isMoodTrackingEnabled && (adjusted || metrics)) {
                    const stable = getMoodSummary(adjusted, metrics, closedThresh, false);
                    tr.stableMoodKey = stable ? stable.key : null;
                    face.moodKey = tr.stableMoodKey;                 // v30: read by the mood history
                    if (metrics) metrics.stickyKey = tr.stableMoodKey;
                    if (isAdvancedVibeEnabled) face.advVibe = updateTemporalVibeForTrack(tr, adjusted, metrics, closedThresh);
                }
                detectedFaces.push(face);
                moodDets.push({ expressions: adjusted, rawExpressions: smoothed, metrics });
            }
            applyFocusOrder(detectedFaces, moodDets);                // v30: a tapped face goes first
            lastFaceError = '';
        } else activeFaceTracks = [];

        // Camera was stopped / restarted or detection switched off while this frame was running
        if (currentStream !== frameStream || !isDetectionEnabled || myFrame !== liveFrameCounter) return;

        lastDetWidth = targetW; lastDetHeight = targetH;
        lastPredictions = personPreds; lastFaces = detectedFaces; lastMoodDetections = moodDets;
        // Smoothed, because "finder" frames are slower than "follow" frames
        const frameMs = performance.now() - t0;
        lastInferenceMs = Math.round(lastInferenceMs > 0 ? lastInferenceMs * 0.8 + frameMs * 0.2 : frameMs);

        // Per-frame logic: blinks, drowsiness, lie cue, games, booth & session log
        const { visibleFaces, visibleMoods } = getVisibleFaceEntries(lastFaces, lastMoodDetections);
        const primaryMood = visibleMoods.length
            ? getMoodSummary(visibleMoods[0].expressions, visibleMoods[0].metrics, getClosedEyeThreshold(visibleFaces[0]), false)
            : null;
        const seenCount = Math.max(isFullBodyEnabled ? personPreds.length : 0, visibleFaces.length);
        if (seenCount > 0 && previousPersonCount === 0) playPersonAlertChime();
        previousPersonCount = seenCount;
        updateEyeClosureAndBlinks(visibleFaces, primaryMood);
        updateLieCueMeter(visibleFaces, primaryMood);
        updateGamesAndBooth(visibleFaces, visibleMoods, primaryMood);
        logSessionSample(visibleFaces, primaryMood);
        visitsUpdate(lastFaces, isFullBodyEnabled ? personPreds.length : 0, Date.now());
        moodLogUpdate(lastFaces, Date.now());

        redrawCurrentOverlay();
        // Side panels refresh a few times per second (at once when a face, name or mood changes)
        const uiSig = `${lastFaces.length}|${personPreds.length}|${primaryMood ? primaryMood.key : ''}|` +
            lastFaces.map(f => (f.identity ? (f.identity.loading ? '?' : (f.identity.matched ? f.identity.name : '-')) : '')).join(',');
        const nowUi = performance.now();
        if (uiSig !== lastUiSignature || (nowUi - lastUiRefreshPerf) >= sp.uiMs) {
            lastUiSignature = uiSig; lastUiRefreshPerf = nowUi;
            updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
        }

        framesSinceLastFps++;
        const nowP2 = performance.now();
        if (nowP2 - lastFpsUpdateTime >= 1000) {
            const fps = Math.round((framesSinceLastFps * 1000) / (nowP2 - lastFpsUpdateTime));
            fpsBadge.textContent = `${fps} FPS • ${lastInferenceMs} ms`;
            framesSinceLastFps = 0; lastFpsUpdateTime = nowP2;
        }
    } catch (err) {
        lastFaceError = err && err.message ? err.message : 'Detection error';
        console.warn('Detection frame failed:', err);
    } finally {
        if (myFrame === liveFrameCounter) isDetectingFrame = false;   // (a frame the watchdog gave up on must not unlock a newer one)
        // Start the next AI frame right away instead of waiting for the next screen refresh
        // (saves up to 16 ms per frame). Paused automatically while the tab is hidden.
        if (currentStream && isDetectionEnabled && !document.hidden) setTimeout(detectFrame, 0);
    }
}

function mainLoop() {
    if (!currentStream) return;
    if (isDetectionEnabled) detectFrame();
    else if (fpsBadge.textContent !== 'Live • Fast') fpsBadge.textContent = 'Live • Fast';
    if (isRecording && videoEl.readyState >= 2) {
        const rw = videoEl.videoWidth || 640, rh = videoEl.videoHeight || 480;
        if (recordCanvas.width !== rw || recordCanvas.height !== rh) { recordCanvas.width = rw; recordCanvas.height = rh; }
        renderCompositeFrame(recordCtx, rw, rh);
    }
    animationFrameId = requestAnimationFrame(mainLoop);
}
