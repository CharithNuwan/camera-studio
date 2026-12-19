// Camera Studio - overlay.js
// Face tracking helpers and everything drawn over the camera picture
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 13. TRACKING & EMA
// =========================================================================
function computeBoxIoU(a, b) {
    const inter = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    if (!inter) return 0;
    const union = a.width * a.height + b.width * b.height - inter;
    return union > 0 ? inter / union : 0;
}
// Do two boxes sit on the SAME face? (a big overlap, or the smaller box lies mostly inside the bigger one)
function isSameFaceBox(a, b) {
    const inter = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    if (!inter) return false;
    const areaA = a.width * a.height, areaB = b.width * b.height;
    return inter / (areaA + areaB - inter) > 0.4 || inter / Math.max(1, Math.min(areaA, areaB)) >= 0.6;
}
function invalidateTrackIdentities() {
    liveTracks.forEach(t => { t.votes = []; t.identity = null; t.lastDescTs = 0; });
    redrawCurrentOverlay(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
}
function matchTracksToRawFaces(rawFaces) {
    const now = Date.now(), used = new Set();
    const matched = rawFaces.map(rf => {
        const box = rf.detection ? rf.detection.box : rf.box; if (!box) return null;
        let best = null, bestScore = 0;
        for (const tr of liveTracks) {
            if (used.has(tr.id)) continue;
            const iou = computeBoxIoU(box, tr.box);
            if (iou >= 0.22 && iou > bestScore) { bestScore = iou; best = tr; }
        }
        if (!best) {
            best = { id: nextTrackId++, box: { x: box.x, y: box.y, width: box.width, height: box.height }, votes: [], identity: null, age: null, gender: null, emaScores: null, vibeWindow: [], advVibe: null, lastSeen: now, lastDescTs: 0 };
            liveTracks.push(best);
        } else { best.box = { x: box.x, y: box.y, width: box.width, height: box.height }; best.lastSeen = now; }
        used.add(best.id); return best;
    });
    liveTracks = liveTracks.filter(t => (now - t.lastSeen) < 2500);
    return matched;
}
function smoothExpressionsWithEma(track, rawExpr) {
    if (!rawExpr) return null;
    if (!track) return rawExpr;
    if (!track.emaScores) { track.emaScores = { ...rawExpr }; return track.emaScores; }
    const out = {}, alpha = moodEmaAlpha;
    Object.keys(rawExpr).forEach(k => {
        out[k] = (typeof track.emaScores[k] === 'number' ? track.emaScores[k] : rawExpr[k]) * (1 - alpha) + rawExpr[k] * alpha;
    });
    track.emaScores = out; return out;
}

// =========================================================================
// 14. LIVE OVERLAY RENDERING
// =========================================================================
function getCoordinateMapper(targetW, targetH, useCoverFit) {
    const srcW = Math.max(1, lastDetWidth), srcH = Math.max(1, lastDetHeight);
    if (!useCoverFit) return { scaleX: targetW / srcW, scaleY: targetH / srcH, offsetX: 0, offsetY: 0 };
    // v19: "Fill" crops the picture to the frame (cover), "Fit" shows all of it with bars (contain)
    let scale, offsetX = 0, offsetY = 0;
    const frameIsWider = (targetW / targetH) > (srcW / srcH), fill = frameFit !== 'contain';
    if (frameIsWider === fill) { scale = targetW / srcW; offsetY = (targetH - srcH * scale) / 2; }
    else { scale = targetH / srcH; offsetX = (targetW - srcW * scale) / 2; }
    return { scaleX: scale, scaleY: scale, offsetX, offsetY };
}

function drawPrivacyMask(ctx, x, y, w, h, tl, br) {
    if (privacyMaskMode === 'none' || w <= 2 || h <= 2) return;
    ctx.save(); drawRoundedRectPath(ctx, x, y, w, h, 14); ctx.clip();
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
        const sx = Math.max(0, (tl[0] / lastDetWidth) * vw), sy = Math.max(0, (tl[1] / lastDetHeight) * vh);
        const sw = Math.min(vw - sx, ((br[0] - tl[0]) / lastDetWidth) * vw), sh = Math.min(vh - sy, ((br[1] - tl[1]) / lastDetHeight) * vh);
        if (sw > 2 && sh > 2) {
            const mw = privacyMaskMode === 'pixelate' ? 10 : 12, mh = Math.max(6, Math.min(18, Math.round(mw * (sh / sw))));
            maskCanvas.width = mw; maskCanvas.height = mh; maskCtx.clearRect(0, 0, mw, mh);
            maskCtx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, mw, mh);
            ctx.imageSmoothingEnabled = (privacyMaskMode === 'blur');
            if (isMirrored) { ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(maskCanvas, 0, 0, mw, mh, 0, 0, w, h); }
            else ctx.drawImage(maskCanvas, 0, 0, mw, mh, x, y, w, h);
            ctx.imageSmoothingEnabled = true; ctx.restore(); return;
        }
    }
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)'; ctx.fillRect(x, y, w, h); ctx.restore();
}

function drawArProps(ctx, targetW, face, x, y, w, h, mapPt, moodSummary) {
    if (arPropMode === 'none' || !face.metrics) return;
    const lEye = mapPt(face.metrics.leftCenter), rEye = mapPt(face.metrics.rightCenter);
    const eyeDist = Math.max(12, Math.hypot(rEye.x - lEye.x, rEye.y - lEye.y));
    const eyeMidX = (lEye.x + rEye.x) / 2, eyeMidY = (lEye.y + rEye.y) / 2;
    const angle = Math.atan2(rEye.y - lEye.y, rEye.x - lEye.x);

    if (arPropMode === 'sunglasses' || arPropMode === 'party') {
        ctx.save(); ctx.translate(eyeMidX, eyeMidY); ctx.rotate(angle);
        const gW = eyeDist * 0.72, gH = eyeDist * 0.36;
        ctx.fillStyle = '#0f172a'; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
        drawRoundedRectPath(ctx, -eyeDist * 0.88, -gH * 0.45, gW, gH, 4); ctx.fill(); ctx.stroke();
        drawRoundedRectPath(ctx, eyeDist * 0.16, -gH * 0.45, gW, gH, 4); ctx.fill(); ctx.stroke();
        ctx.fillRect(-eyeDist * 0.18, -gH * 0.28, eyeDist * 0.36, 4);
        ctx.restore();
    }
    if (arPropMode === 'lasers' || arPropMode === 'party') {
        ctx.save();
        const beamAngle = angle + Math.PI * 0.08, beamLen = Math.max(120, w * 1.45);
        const dx = Math.cos(beamAngle) * beamLen * (isMirrored ? -1 : 1), dy = Math.sin(beamAngle) * beamLen * 0.35 + h * 0.28;
        ctx.strokeStyle = '#ef4444'; ctx.shadowColor = '#f43f5e'; ctx.shadowBlur = 16; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(lEye.x, lEye.y); ctx.lineTo(lEye.x + dx, lEye.y + dy); ctx.moveTo(rEye.x, rEye.y); ctx.lineTo(rEye.x + dx, rEye.y + dy); ctx.stroke();
        ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
    }
    if (arPropMode === 'halo' || arPropMode === 'party') {
        ctx.save();
        if (moodSummary && TENSION_MOODS.has(moodSummary.key)) {
            ctx.font = `${Math.round(Math.max(26, w * 0.26))}px sans-serif`; ctx.textAlign = 'center';
            ctx.fillText('⚡', eyeMidX, Math.max(30, y - 16));
        } else {
            ctx.strokeStyle = '#facc15'; ctx.shadowColor = '#fbbf24'; ctx.shadowBlur = 14; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.ellipse(eyeMidX, Math.max(18, y - 22), w * 0.32, Math.max(7, h * 0.055), 0, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
    }
    if (arPropMode === 'mood_emoji' || arPropMode === 'party') {
        ctx.save(); ctx.font = `${Math.round(Math.max(28, w * 0.24))}px sans-serif`; ctx.textAlign = 'center';
        ctx.fillText(moodSummary ? moodSummary.emoji : '🙂', Math.min(targetW - 22, x + w + 20), Math.max(34, y + h * 0.25 + Math.sin(Date.now() * 0.005) * 5));
        ctx.restore();
    }
}

function shouldFilterToSelectedOnly() {
    return isFaceRecogEnabled && (!isShowUnknownEnabled || faceFilterMode === 'selected_only');
}
function getVisibleFaceEntries(faces, moods) {
    if (!shouldFilterToSelectedOnly()) return { visibleFaces: faces, visibleMoods: moods, hiddenCount: 0 };
    const visibleFaces = [], visibleMoods = []; let hiddenCount = 0;
    faces.forEach((f, i) => {
        if (f.identity && (f.identity.matched || f.identity.loading)) { visibleFaces.push(f); visibleMoods.push(moods[i] || { expressions: null, metrics: f.metrics }); }
        else hiddenCount++;
    });
    return { visibleFaces, visibleMoods, hiddenCount };
}
function sortFacesScreenLeftToRight(faces, moods) {
    return faces.map((face, idx) => {
        const rawCx = (face.topLeft[0] + face.bottomRight[0]) / 2;
        return { face, mood: moods[idx] || null, screenCx: isMirrored ? (lastDetWidth - rawCx) : rawCx };
    }).sort((a, b) => a.screenCx - b.screenCx);
}

function drawFaceAndEyesOnCanvas(ctx, width, height, useCoverFit) {
    if (!isDetectionEnabled) return;
    const { visibleFaces, visibleMoods } = getVisibleFaceEntries(lastFaces, lastMoodDetections);
    const visiblePreds = shouldFilterToSelectedOnly()
        ? lastPredictions.filter(pred => {
            const [rx, ry, rw, rh] = pred.bbox;
            return visibleFaces.some(f => {
                const fcx = (f.topLeft[0] + f.bottomRight[0]) / 2, fcy = (f.topLeft[1] + f.bottomRight[1]) / 2;
                return fcx >= rx && fcx <= rx + rw && fcy >= ry && fcy <= ry + rh;
            });
        }) : lastPredictions;

    if (cameraTheme === 'cyber') {
        ctx.save(); ctx.strokeStyle = 'rgba(34,211,238,0.5)'; ctx.lineWidth = 3;
        const s = 26, p = 14;
        ctx.beginPath();
        ctx.moveTo(p, p + s); ctx.lineTo(p, p); ctx.lineTo(p + s, p);
        ctx.moveTo(width - p - s, p); ctx.lineTo(width - p, p); ctx.lineTo(width - p, p + s);
        ctx.moveTo(p, height - p - s); ctx.lineTo(p, height - p); ctx.lineTo(p + s, height - p);
        ctx.moveTo(width - p - s, height - p); ctx.lineTo(width - p, height - p); ctx.lineTo(width - p, height - p - s);
        ctx.stroke(); ctx.restore();
    }

    const { scaleX, scaleY, offsetX, offsetY } = getCoordinateMapper(width, height, useCoverFit);

    if (isFullBodyEnabled && visiblePreds.length) {
        ctx.save();
        visiblePreds.forEach(pred => {
            const [rawX, rawY, rawW, rawH] = pred.bbox;
            const w = rawW * scaleX, h = rawH * scaleY;
            let x = rawX * scaleX + offsetX; const y = rawY * scaleY + offsetY;
            if (isMirrored) x = width - x - w;
            const mf = visibleFaces.find(f => {
                const cx = (f.topLeft[0] + f.bottomRight[0]) / 2, cy = (f.topLeft[1] + f.bottomRight[1]) / 2;
                return cx >= rawX && cx <= rawX + rawW && cy >= rawY && cy <= rawY + rawH;
            });
            const unk = isFaceRecogEnabled && isShowUnknownEnabled && !(mf && mf.identity && (mf.identity.matched || mf.identity.loading));
            ctx.strokeStyle = unk ? '#fb7185' : '#10b981'; ctx.lineWidth = 3;
            drawRoundedRectPath(ctx, x, y, w, h, 10); ctx.stroke();
            const label = `${unk ? '❓ Unknown Person' : 'Person'} ${Math.round(pred.score * 100)}%`;
            ctx.font = '700 12px Inter, sans-serif';
            const tw = ctx.measureText(label).width, px = clamp(x, 6, width - tw - 22), py = y > 28 ? y - 28 : y + 6;
            ctx.fillStyle = unk ? '#be123c' : '#059669';
            drawRoundedRectPath(ctx, px, py, tw + 16, 22, 6); ctx.fill();
            ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle'; ctx.fillText(label, px + 8, py + 11);
        });
        ctx.restore();
    }

    if (visibleFaces.length) {
        const mapPt = pt => ({ x: isMirrored ? width - (pt.x * scaleX + offsetX) : (pt.x * scaleX + offsetX), y: pt.y * scaleY + offsetY });
        const sortedEntries = isBattleEnabled ? sortFacesScreenLeftToRight(visibleFaces, visibleMoods) : visibleFaces.map((face, idx) => ({ face, mood: visibleMoods[idx] || null }));

        ctx.save();
        sortedEntries.forEach(({ face, mood }, idx) => {
            const [tx, ty] = face.topLeft, [bx, by] = face.bottomRight;
            const w = (bx - tx) * scaleX, h = (by - ty) * scaleY;
            let x = tx * scaleX + offsetX; const y = ty * scaleY + offsetY;
            if (isMirrored) x = width - x - w;

            if (privacyMaskMode !== 'none') drawPrivacyMask(ctx, x, y, w, h, face.topLeft, face.bottomRight);

            const id = face.identity || null;
            const isLoadingId = Boolean(id && id.loading);
            const isKnown = Boolean(id && id.matched);
            const isUnknown = Boolean(id && !id.matched && !id.loading);

            const boxColor = isKnown ? id.border : (isLoadingId ? '#818cf8' : (isUnknown ? id.border : (isBattleEnabled ? (idx === 0 ? '#818cf8' : '#fb7185') : '#818cf8')));
            const pillBg = isKnown ? id.bg : (isLoadingId ? '#4f46e5' : (isUnknown ? id.bg : (isBattleEnabled ? (idx === 0 ? '#4f46e5' : '#be123c') : '#475569')));
            const moodInfo = (mood && isMoodTrackingEnabled) ? getMoodSummary(mood.expressions, mood.metrics, getClosedEyeThreshold(face), false) : null;

            const drawPill = (txt, bg, isBottom = false) => {
                ctx.font = '700 12px Inter, sans-serif';
                const tw = ctx.measureText(txt).width, pw = tw + 16, ph = 24;
                const px = clamp(x, 6, width - pw - 6);
                const py = isBottom ? Math.min(height - ph - 6, y + h + 6) : Math.max(6, y > ph + 6 ? y - ph - 4 : y + 6);
                ctx.fillStyle = bg; drawRoundedRectPath(ctx, px, py, pw, ph, 7); ctx.fill();
                ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle'; ctx.fillText(txt, px + 8, py + ph / 2);
            };

            if (face.focus) {      // v30: the tapped face gets a second, dashed ring
                ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.5; ctx.setLineDash([9, 6]);
                drawRoundedRectPath(ctx, x - 7, y - 7, w + 14, h + 14, 17); ctx.stroke(); ctx.setLineDash([]);
            }
            if (isFaceBoxEnabled || isFaceRecogEnabled || isKnown || isLoadingId || isBattleEnabled || (isUnknown && isShowUnknownEnabled)) {
                ctx.strokeStyle = boxColor; ctx.lineWidth = isKnown ? 3.5 : 2.5;
                drawRoundedRectPath(ctx, x, y, w, h, 12); ctx.stroke();

                const parts = [];
                if (isBattleEnabled && idx < 2) parts.push(idx === 0 ? 'P1' : 'P2');
                if (id) {
                    if (isLoadingId) parts.push('⏳ Loading ID...');
                    else if (isKnown) {
                        const dStr = (isShowMatchDistEnabled && id.distance < 99) ? ` (${id.distance.toFixed(3)})` : '';
                        parts.push(`👋 ${id.name} ${id.confidencePct}%${dStr}`);
                    } else {
                        const dStr = (isShowMatchDistEnabled && id.distance < 99) ? ` (dist ${id.distance.toFixed(3)})` : '';
                        parts.push(`❓ Unknown Person${dStr}`);
                    }
                } else if (isFaceBoxEnabled) {
                    parts.push(`Face ${Math.round((face.probability || 0) * 100)}%`);
                }
                if (isAgeGenderEnabled && face.age) parts.push(`~${Math.round(face.age)}y ${face.gender === 'male' ? 'M' : 'F'}`);
                if (parts.length) drawPill((face.focus ? '★ ' : '') + parts.join(' • '), pillBg, false);
            }

            if (moodInfo) {
                const adv = (isAdvancedVibeEnabled && face.advVibe) ? face.advVibe : null;
                const moodLabel = isShowVibeOnBoxEnabled && (adv || moodInfo.vibe)
                    ? `${adv ? adv.emoji : moodInfo.emoji} ${(adv ? adv.vibe : moodInfo.vibe).replace('Guess: ', '')} (${moodInfo.confidencePct}%)`
                    : `${moodInfo.emoji} ${moodInfo.label} ${moodInfo.confidencePct}%`;
                drawPill(moodLabel, moodInfo.bg, true);
            }

            // v22: learning progress (0-100%) inside the bottom of the face box; a fully captured person shows nothing
            if (face.learn && w >= 40) {
                const L = face.learn, isNew = L.kind === 'new', bx0 = x + 6, bw = w - 12, by0 = y + h - 10;
                const label = isNew ? (L.wait ? `New person ${L.pct}% • look at the camera` : `Learning new person ${L.pct}%`) : `Profile ${L.pct}%`;
                ctx.font = '700 10px Inter, sans-serif';
                const lw = ctx.measureText(label).width + 10, lx = clamp(x + (w - lw) / 2, 4, Math.max(4, width - lw - 4)), ly = by0 - 19;
                ctx.fillStyle = 'rgba(2,6,23,0.75)'; drawRoundedRectPath(ctx, lx, ly, lw, 15, 5); ctx.fill();
                ctx.fillStyle = isNew ? '#fcd34d' : '#6ee7b7'; ctx.textBaseline = 'middle'; ctx.fillText(label, lx + 5, ly + 8);
                ctx.fillStyle = 'rgba(2,6,23,0.75)'; drawRoundedRectPath(ctx, bx0, by0, bw, 5, 2.5); ctx.fill();
                if (L.pct > 0) { ctx.fillStyle = isNew ? '#f59e0b' : '#10b981'; drawRoundedRectPath(ctx, bx0, by0, Math.max(5, bw * Math.min(1, L.pct / 100)), 5, 2.5); ctx.fill(); }
            }

            if (isEyeTrackingEnabled && face.metrics && privacyMaskMode === 'none') {
                const lPt = mapPt(face.metrics.leftCenter), rPt = mapPt(face.metrics.rightCenter);
                if (idx === 0) {
                    eyeTrail.push({ lx: lPt.x, ly: lPt.y, rx: rPt.x, ry: rPt.y });
                    if (eyeTrail.length > 14) eyeTrail.shift();
                    if (eyeTrail.length > 1) {
                        ctx.strokeStyle = 'rgba(34,211,238,0.35)'; ctx.lineWidth = 2;
                        ctx.beginPath(); eyeTrail.forEach((p, ti) => ti === 0 ? ctx.moveTo(p.lx, p.ly) : ctx.lineTo(p.lx, p.ly)); ctx.stroke();
                        ctx.beginPath(); eyeTrail.forEach((p, ti) => ti === 0 ? ctx.moveTo(p.rx, p.ry) : ctx.lineTo(p.rx, p.ry)); ctx.stroke();
                    }
                }
                ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2;
                [lPt, rPt].forEach(pt => {
                    ctx.beginPath(); ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2); ctx.stroke();
                    ctx.fillStyle = '#67e8f9'; ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2); ctx.fill();
                });
            }

            if (arPropMode !== 'none') drawArProps(ctx, width, face, x, y, w, h, mapPt, moodInfo);
        });
        ctx.restore();
    }
}

function redrawCurrentOverlay() {
    // Measuring the page layout is slow, so do it a few times per second (and on every window resize)
    const nowSync = performance.now();
    if (nowSync - lastCanvasSyncPerf > 350 || overlayCanvas.width < 8) { lastCanvasSyncPerf = nowSync; syncCanvasSizes(); }
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    overlayCtx.save(); overlayCtx.scale(dpr, dpr);
    drawFaceAndEyesOnCanvas(overlayCtx, overlayCanvas.width / dpr, overlayCanvas.height / dpr, true);
    overlayCtx.restore();
}

function renderCompositeFrame(ctx, w, h) {
    ctx.save(); ctx.filter = buildVideoCssFilter();
    if (isMirrored) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(videoEl, 0, 0, w, h);
    ctx.restore(); ctx.filter = 'none';
    // Keep the live eye-trail (screen coordinates) separate from snapshot / recording frames
    const liveTrail = eyeTrail; eyeTrail = [];
    try { drawFaceAndEyesOnCanvas(ctx, w, h, false); } finally { eyeTrail = liveTrail; }
}

// =========================================================================
// v30 "FOCUS": tap a face on the camera picture and the side panels, the games and the log follow that
// face (it becomes the first face of every frame). Tap it again, or the yellow pill, to release.
// =========================================================================
const FOCUS_LOST_MS = 4000;             // an unnamed face gone this long: the focus is released
const FOCUS_NAMED_LOST_MS = 60000;      // a named person may come back within this time and is focused again
function updateFocusPill() {
    focusPill.classList.toggle('hidden', focusTrackId === null);
    if (focusTrackId !== null) setText(focusPill, `★ Focus: ${focusName || 'this face'}  ✕`);
}
function clearFocus(quiet) {
    if (focusTrackId === null) return;
    focusTrackId = null; focusName = null; updateFocusPill();
    lastFaces.forEach(f => { f.focus = false; });
    if (!quiet) showToast('Focus released.', 'info');
    redrawCurrentOverlay();
}
function toggleFocusTrack(tr) {
    if (focusTrackId === tr.id) { clearFocus(false); return; }
    focusTrackId = tr.id; focusName = (tr.identity && tr.identity.matched) ? tr.identity.name : null; focusSeenTs = Date.now();
    lastFaces.forEach(f => { f.focus = f.trackId === tr.id; });
    updateFocusPill(); redrawCurrentOverlay();
    showToast(`★ Focus on ${focusName || 'this face'}. Tap the face again to release.`, 'info');
}
// Called by the live loop for every frame, after the list of faces is built
function applyFocusOrder(faces, moods) {
    if (focusTrackId === null) return;
    const now = Date.now();
    let i = faces.findIndex(f => f.trackId === focusTrackId);
    if (i < 0 && focusName) {            // the person left and came back: followed again by name
        i = faces.findIndex(f => f.identity && f.identity.matched && f.identity.name === focusName);
        if (i >= 0) focusTrackId = faces[i].trackId;
    }
    if (i < 0) { if (now - focusSeenTs > (focusName ? FOCUS_NAMED_LOST_MS : FOCUS_LOST_MS)) clearFocus(true); return; }
    focusSeenTs = now;
    const f = faces[i]; f.focus = true;
    const name = (f.identity && f.identity.matched) ? f.identity.name : null;
    if (name && name !== focusName) { focusName = name; updateFocusPill(); }
    if (i > 0) { faces.unshift(faces.splice(i, 1)[0]); moods.unshift(moods.splice(i, 1)[0]); }
}
