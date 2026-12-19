// Camera Studio - moods.js
// Eye and mouth maths, mood scores, face-shape cues, vibe guesses, resting face
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 12. LANDMARK MATH, MOODS, ADVANCED TEMPORAL VIBE & RESTING BASELINE
// =========================================================================
function ptDist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function computeEAR(pts) {
    if (!pts || pts.length < 6) return 0.3;
    const h = ptDist(pts[0], pts[3]);
    return h > 0.001 ? (ptDist(pts[1], pts[5]) + ptDist(pts[2], pts[4])) / (2 * h) : 0.3;
}
function computeMAR(pts) {
    if (!pts || pts.length < 20) return { outer: 0.1, inner: 0.05 };
    const h = ptDist(pts[0], pts[6]);
    if (h <= 0.001) return { outer: 0.1, inner: 0.05 };
    return { outer: ((ptDist(pts[2], pts[10]) + ptDist(pts[4], pts[8])) / 2) / h, inner: ptDist(pts[14], pts[18]) / h };
}
function computeBrowAsymmetry(pos) {
    if (!pos || pos.length < 68) return 0;
    const lW = Math.max(1, ptDist(pos[36], pos[39])), rW = Math.max(1, ptDist(pos[42], pos[45]));
    return Math.abs((ptDist(pos[19], pos[37]) / lW) - (ptDist(pos[24], pos[44]) / rW));
}
function ramp(x, lo, hi) { return clamp((x - lo) / (hi - lo), 0, 1); }

// Plain-object stand-in for a face-api FaceLandmarks68 (v18 tracker builds its own points)
function makeLandmarkView(positions) {
    return {
        positions,
        getJawOutline: () => positions.slice(0, 17),
        getLeftEyeBrow: () => positions.slice(17, 22),
        getRightEyeBrow: () => positions.slice(22, 27),
        getNose: () => positions.slice(27, 36),
        getLeftEye: () => positions.slice(36, 42),
        getRightEye: () => positions.slice(42, 48),
        getMouth: () => positions.slice(48, 68)
    };
}

// Face shape from the 68 points: head-tilt corrected and measured in "eye distance" units,
// so the numbers do not change when the person moves closer / further or tilts the head.
function computeFaceGeometry(pos, pxScale = 1) {
    if (!pos || pos.length < 68) return null;
    const avg = (a, b) => { let x = 0, y = 0; for (let i = a; i < b; i++) { x += pos[i].x; y += pos[i].y; } return { x: x / (b - a), y: y / (b - a) }; };
    const lc = avg(36, 42), rc = avg(42, 48);
    const iod = Math.hypot(rc.x - lc.x, rc.y - lc.y);
    if (!(iod > 4)) return null;
    const cos = (rc.x - lc.x) / iod, sin = (rc.y - lc.y) / iod, mx = (lc.x + rc.x) / 2, my = (lc.y + rc.y) / 2;
    const fx = p => ((p.x - mx) * cos + (p.y - my) * sin) / iod;      // along the eye line
    const fy = p => (-(p.x - mx) * sin + (p.y - my) * cos) / iod;     // down the face
    const lip = (fy(pos[62]) + fy(pos[66])) / 2, cL = fy(pos[48]), cR = fy(pos[54]);
    const bL = (fy(pos[37]) + fy(pos[38])) / 2 - (fy(pos[18]) + fy(pos[19]) + fy(pos[20])) / 3;
    const bR = (fy(pos[43]) + fy(pos[44])) / 2 - (fy(pos[23]) + fy(pos[24]) + fy(pos[25])) / 3;
    return {
        iodPx: iod * pxScale,                     // face size on the real video (for the size gate)
        curve: lip - (cL + cR) / 2,               // + = mouth corners pulled up
        asym: cR - cL,                            // one mouth corner higher than the other
        width: fx(pos[54]) - fx(pos[48]),         // mouth width
        brow: (bL + bR) / 2,                      // brow height above the eyes
        browAsym: bL - bR,                        // one brow higher
        gap: fx(pos[22]) - fx(pos[21]),           // distance between the inner brow ends
        open: fy(pos[66]) - fy(pos[62]),          // inner lip opening
        yaw: fx(pos[30]),                         // nose tip sideways (head turn)
        pitch: fy(pos[30])                        // nose tip up / down (nod)
    };
}

const GEO_SHAPE_KEYS = ['curve', 'asym', 'width', 'brow', 'browAsym', 'gap', 'yaw', 'pitch'];
// Smallest "wobble" assumed for each shape number (in eye-distance units)
const GEO_NOISE_FLOOR = { curve: 0.008, asym: 0.010, width: 0.018, brow: 0.012, browAsym: 0.010, gap: 0.012, yaw: 0.02, pitch: 0.02 };

function getActiveRestingGeometry(face) {
    if (!isUseRestingBaselineEnabled) return null;
    const found = getActiveRestingBaselineForFace(face);
    const g = found && found.baseline && found.baseline.geo;
    return (g && typeof g.curve === 'number' && typeof g.ear === 'number') ? g : null;
}

// Turns the face shape into small 0..1 "cues" (smile, frown, smirk, brows...) by comparing it with
// THIS person's resting face. The resting face comes from "Calibrate Resting Face" when available,
// otherwise it is learned quietly while the mood net says the face is neutral.
function updateTrackMoodCues(track, metrics, smoothedExpr, face, now) {
    if (!isMoodCuesEnabled || !track || !metrics) return null;
    if (!metrics.geo) { metrics.cueState = 'small'; return null; }
    const g = metrics.geo;
    const dt = clamp(now - (track.geoTs || now), 0, 500); track.geoTs = now;
    if (!track.geoEma) { track.geoEma = { ...g }; track.geoPrev = { ...g }; track.geoNoise = {}; }
    else {
        GEO_SHAPE_KEYS.forEach(k => {
            // Frame-to-frame jitter = measurement noise (a real expression stays for a while, jitter does not)
            const jump = g[k] - track.geoPrev[k];
            track.geoNoise[k] = (track.geoNoise[k] || 0) + (jump * jump / 2 - (track.geoNoise[k] || 0)) * Math.min(1, dt / 5000);
            track.geoPrev[k] = g[k];
            track.geoEma[k] += (g[k] - track.geoEma[k]) * 0.35;
        });
        track.geoEma.open += (g.open - track.geoEma.open) * 0.6;
        track.geoEma.iodPx = g.iodPx;
    }
    const e = track.geoEma;

    // Learn this person's resting shape quietly while the mood net says "neutral"
    const looksNeutral = smoothedExpr && (smoothedExpr.neutral || 0) >= 0.80 && e.open < 0.10 && metrics.avgEAR > 0.17 && e.iodPx >= 26;
    if (looksNeutral) {
        if (!track.geoBase) track.geoBase = { ...e, ear: metrics.avgEAR, ms: 0 };
        const b = track.geoBase, quick = b.ms < 1500;
        GEO_SHAPE_KEYS.forEach(k => {
            const dev = e[k] - b[k];
            let rate = quick ? dt / 600 : dt / 40000;
            // A resting mouth is the least-smiling one: learn "less smile" faster than "more smile"
            if (!quick && (k === 'curve' || k === 'width') && dev < 0) rate *= 5;
            b[k] += dev * Math.min(1, rate);
        });
        b.ear += (metrics.avgEAR - b.ear) * Math.min(1, quick ? dt / 600 : dt / 40000);
        b.ms += dt;
    } else if (!track.geoBase || track.geoBase.ms < 1500) track.cueWaitMs = (track.cueWaitMs || 0) + dt;

    const calibrated = getActiveRestingGeometry(face);
    const base = calibrated || (track.geoBase && track.geoBase.ms >= 1500 ? track.geoBase : null);
    if (!base) { metrics.cueState = e.iodPx < 26 ? 'small' : ((track.cueWaitMs || 0) > 12000 ? 'needcal' : 'learning'); return null; }

    const sizeW = ramp(e.iodPx, 26, 46);    // small / far faces: landmarks are too rough for fine cues
    const poseW = (1 - ramp(Math.abs(e.yaw - base.yaw), 0.10, 0.24)) * (1 - ramp(Math.abs(e.pitch - base.pitch), 0.10, 0.24));
    const w = sizeW * poseW;
    if (w <= 0.02) { metrics.cueState = sizeW <= 0.02 ? 'small' : 'pose'; return null; }

    // A change only counts when it is clearly bigger than this camera's jitter (noisy picture = less sensitive)
    const sig = k => Math.max(GEO_NOISE_FLOOR[k], 1.5 * Math.sqrt(track.geoNoise[k] || 0));
    const rise = (x, k, lo, span) => { const s = sig(k), a = Math.max(lo, 2.5 * s); return ramp(x, a, a + Math.max(span, 3 * s)); };
    const d = k => e[k] - base[k];
    metrics.cueState = 'on';
    return {
        smile: w * clamp(0.5 * rise(d('curve'), 'curve', 0.02, 0.05) + 0.6 * rise(d('width'), 'width', 0.03, 0.09), 0, 1),
        frown: w * rise(-d('curve'), 'curve', 0.03, 0.07) * (1 - ramp(d('width'), 0.02, 0.08)),
        smirk: w * rise(Math.abs(d('asym')), 'asym', 0.035, 0.065) * (1 - ramp(e.open, 0.10, 0.22)),
        browRaise: w * rise(d('brow'), 'brow', 0.03, 0.07),
        furrow: w * clamp(0.55 * rise(-d('brow'), 'brow', 0.025, 0.055) + 0.55 * rise(-d('gap'), 'gap', 0.03, 0.07), 0, 1),
        browAsym: w * rise(Math.abs(d('browAsym')), 'browAsym', 0.04, 0.07),
        eyeWide: w * ramp(metrics.avgEAR / Math.max(0.12, base.ear || 0.28) - 1, 0.12, 0.35),
        mouthOpen: sizeW * ramp(e.open, 0.08, 0.28),
        weight: w, calibrated: Boolean(calibrated)
    };
}

function computeEyeMetrics(landmarks, pxScale = 1) {
    if (!landmarks) return null;
    const leftEye = landmarks.getLeftEye(), rightEye = landmarks.getRightEye(), mouth = landmarks.getMouth(), nose = landmarks.getNose();
    const centerOf = pts => { let sx = 0, sy = 0; pts.forEach(p => { sx += p.x; sy += p.y; }); return { x: sx / pts.length, y: sy / pts.length }; };
    const lEAR = computeEAR(leftEye), rEAR = computeEAR(rightEye), marObj = computeMAR(mouth);
    return {
        leftEye, rightEye, leftCenter: centerOf(leftEye), rightCenter: centerOf(rightEye),
        noseTip: nose && nose[3] ? nose[3] : null, mouth, mouthCenter: centerOf(mouth),
        leftEAR: lEAR, rightEAR: rEAR, avgEAR: (lEAR + rEAR) / 2,
        mar: marObj.outer, marInner: marObj.inner, browAsym: computeBrowAsymmetry(landmarks.positions),
        geo: computeFaceGeometry(landmarks.positions, pxScale), cues: null, stickyKey: null
    };
}
function getClosedEyeThreshold(face) {
    const base = face && face.identity && face.identity.baselineEAR ? face.identity.baselineEAR : null;
    return base ? clamp(base * 0.72, 0.16, 0.23) : 0.205;
}
function estimateEyeDirection(face) {
    const m = face && face.metrics; if (!m || !m.noseTip) return 'Center';
    const midX = (m.leftCenter.x + m.rightCenter.x) / 2, midY = (m.leftCenter.y + m.rightCenter.y) / 2;
    const d = Math.max(1, ptDist(m.leftCenter, m.rightCenter));
    const horiz = isMirrored ? -((m.noseTip.x - midX) / d) : ((m.noseTip.x - midX) / d);
    const dy = (m.noseTip.y - midY) / d;
    if (horiz < -0.17) return 'Looking Right';
    if (horiz > 0.17) return 'Looking Left';
    if (dy > 0.80) return 'Looking Down';
    if (dy < 0.42) return 'Looking Up';
    return 'Center';
}

// "Subtle Boost": the mood net is over-confident (Neutral 99%, everything else 0%).
// This softens it so weak moods become visible, and takes a little weight off Neutral.
function applySubtleBoost(expr) {
    const b = moodSubtleBoost, out = {};
    if (!(b > 0)) { CORE_MOOD_KEYS.forEach(k => { out[k] = expr[k] || 0; }); return out; }
    const gamma = 1 - 0.5 * b; let sum = 0;
    CORE_MOOD_KEYS.forEach(k => { const v = Math.pow(Math.max(0, expr[k] || 0), gamma); out[k] = v; sum += v; });
    if (sum > 0) CORE_MOOD_KEYS.forEach(k => { out[k] /= sum; });
    out.neutral *= (1 - 0.35 * b);
    return out;
}
// Combine two independent hints ("either one is enough")
function orMix(a, b) { return 1 - (1 - clamp(a, 0, 1)) * (1 - clamp(b, 0, 1)); }

function computeAllMoodScores(expr, metrics, closedThresh = 0.205, isStaticPhoto = false) {
    const s = {};
    const cues = (!isStaticPhoto && (isMoodCuesEnabled || isMeshMoodEnabled) && metrics && metrics.cues) ? metrics.cues : null;
    const geo = metrics && metrics.geo ? metrics.geo : null;
    if (expr) {
        // Raw net values drive the rules below, boosted values are what gets shown / ranked
        const rH = expr.happy || 0, rSu = expr.surprised || 0, rSa = expr.sad || 0, rF = expr.fearful || 0, rD = expr.disgusted || 0;
        const soft = applySubtleBoost(expr);
        CORE_MOOD_KEYS.forEach(k => { s[k] = soft[k]; });

        if (cues) {
            // Face-shape evidence measured against this person's own resting face
            s.happy = orMix(s.happy, 0.80 * cues.smile);
            s.surprised = orMix(s.surprised, 0.55 * Math.min(cues.browRaise, Math.max(cues.eyeWide, cues.mouthOpen)));
            s.sad = orMix(s.sad, 0.45 * cues.frown * (1 - cues.smile));
            const pull = Math.max(0.80 * cues.smile, 0.60 * cues.smirk, 0.50 * cues.frown, 0.45 * cues.browRaise, 0.45 * cues.furrow);
            s.neutral *= (1 - 0.6 * pull);

            // Smirk = ONE mouth corner lifts (a mild even smile stays "Happy")
            if (cues.smirk >= 0.25 && cues.smile < 0.75) s.smirk = clamp((0.30 + 0.62 * cues.smirk) * (rH > 0.75 ? 0.6 : 1), 0, 0.95);
            if (rH >= 0.55 && Math.max(cues.mouthOpen, cues.browRaise) >= 0.6) s.excited = Math.min(0.98, 0.5 * rH + 0.5 * Math.max(cues.mouthOpen, cues.browRaise));
            if (cues.frown >= 0.4 && Math.max(cues.furrow, cues.browRaise) >= 0.35 && (rSa + rF) >= 0.10) s.worried = clamp(0.35 + 0.55 * Math.min(cues.frown, Math.max(cues.furrow, cues.browRaise)), 0, 0.95);
            if (cues.browAsym >= 0.4) s.skeptical = clamp(0.35 + 0.55 * cues.browAsym, 0, 0.92);
            if (cues.mesh) {
                // v22: evidence only the face mesh can give (nose wrinkle, narrowed eyes)
                s.disgusted = orMix(s.disgusted, 0.45 * cues.sneer * (1 - cues.smile));
                s.angry = orMix(s.angry, 0.40 * Math.min(cues.furrow, Math.max(cues.squint, cues.sneer)) * (1 - cues.smile));
            }
        } else if (rH >= 0.18 && rH < 0.42) {
            // No resting face known (photo / first seconds): old rule, but only when the mouth is visibly lopsided
            const lopsided = !geo || geo.iodPx < 26 || Math.abs(geo.asym) >= 0.035;
            if (lopsided) s.smirk = 0.44 + (rH - 0.18) * 0.45;
        }
        if (rH > 0.40 && rSu > 0.28) s.excited = Math.max(s.excited || 0, Math.min(0.98, rH * 0.7 + rSu * 0.7));
        if (rSa > 0.24 && rF > 0.18) s.worried = Math.max(s.worried || 0, Math.min(0.96, rSa * 0.8 + rF * 0.8));
        if (rD > 0.22 && rSu > 0.20) s.skeptical = Math.max(s.skeptical || 0, 0.68);
    }
    if (metrics) {
        const oneClosed = (metrics.leftEAR < closedThresh && metrics.rightEAR > closedThresh + 0.04) || (metrics.rightEAR < closedThresh && metrics.leftEAR > closedThresh + 0.04);
        if (oneClosed) s.winking = 0.90;
        if (isStaticPhoto) { if (metrics.avgEAR < closedThresh - 0.01 && !oneClosed) s.sleepy = 0.86; }
        else if (metrics.avgEAR < closedThresh - 0.01 && !oneClosed && eyesCurrentlyClosed && (Date.now() - eyesClosedSince) >= moodHoldMs) s.sleepy = 0.88;
        // A big laugh also opens the mouth wide — do not call that a yawn
        if (metrics.marInner > 0.48 || metrics.mar > 0.72) s.yawning = 0.92 * (1 - clamp(((expr && expr.happy) || 0) * 1.2, 0, 0.85));
        if (!cues && metrics.browAsym > 0.24) s.skeptical = Math.max(s.skeptical || 0, 0.72);
    }
    return s;
}
function getMoodSummary(expr, metrics, closedThresh = 0.205, isStaticPhoto = false) {
    if (!expr && !metrics) return null;
    const scores = computeAllMoodScores(expr, metrics, closedThresh, isStaticPhoto);
    let bestKey = null, bestVal = moodConfidenceFloor;
    Object.entries(scores).forEach(([k, v]) => { if (enabledMoods[k] && MOOD_CONFIG[k] && v > bestVal) { bestVal = v; bestKey = k; } });
    // Label stability: the mood already shown stays until another one is clearly ahead (no flicker)
    const sticky = (!isStaticPhoto && metrics) ? metrics.stickyKey : null;
    if (sticky && bestKey && sticky !== bestKey && enabledMoods[sticky] && MOOD_CONFIG[sticky] &&
        (scores[sticky] || 0) > moodConfidenceFloor && (bestVal - scores[sticky]) < 0.08) {
        bestKey = sticky; bestVal = scores[sticky];
    }
    return bestKey ? { key: bestKey, ...MOOD_CONFIG[bestKey], confidencePct: Math.min(99, Math.round(bestVal * 100)), scores } : null;
}

// Small extra hint for the Vibe Guess when the label is Neutral but the face shape moved a little
function getCueVibeHint(key, metrics) {
    const c = ((isMoodCuesEnabled || isMeshMoodEnabled) && metrics && metrics.cues) ? metrics.cues : null;
    if (!c || key !== 'neutral') return null;
    if (c.smile >= 0.30) return { vibe: 'Guess: Calm with a hint of a smile', emoji: '🙂' };
    if (c.smirk >= 0.40) return { vibe: 'Guess: Calm, slightly amused', emoji: '😏' };
    if (c.browRaise >= 0.45) return { vibe: 'Guess: Curious / attentive', emoji: '🧐' };
    if (c.furrow >= 0.45) return { vibe: 'Guess: Focused / concentrating', emoji: '🤔' };
    if (c.frown >= 0.45) return { vibe: 'Guess: A little low or tired', emoji: '😕' };
    return null;
}

// Two simple meters for the mood panel: positivity (-1..1) and energy (0..1)
function computeValenceEnergy(scores, metrics) {
    if (!scores) return null;
    const c = ((isMoodCuesEnabled || isMeshMoodEnabled) && metrics && metrics.cues) ? metrics.cues : null;
    const pos = Math.max(scores.happy || 0, scores.excited || 0, 0.6 * (scores.smirk || 0));
    const neg = Math.max(scores.sad || 0, scores.angry || 0, scores.fearful || 0, scores.disgusted || 0, scores.worried || 0);
    const valence = clamp(pos - neg + (c ? 0.25 * c.smile - 0.2 * c.frown : 0), -1, 1);
    let energy = Math.max(scores.surprised || 0, scores.excited || 0, 0.75 * (scores.happy || 0), scores.angry || 0, scores.fearful || 0);
    if (c) energy += 0.3 * c.mouthOpen + 0.25 * c.browRaise;
    energy = 0.12 + 0.88 * clamp(energy, 0, 1);
    if ((scores.sleepy || 0) > 0.5 || (scores.yawning || 0) > 0.5) energy = Math.min(energy, 0.08);
    return { valence, energy: clamp(energy, 0, 1) };
}
function getTopMoods(expr, metrics, count = 3, isStaticPhoto = false) {
    return Object.entries(computeAllMoodScores(expr, metrics, 0.205, isStaticPhoto))
        .filter(([k, v]) => MOOD_CONFIG[k] && v > 0.03)
        .sort((a, b) => b[1] - a[1]).slice(0, count)
        .map(([k, v]) => ({ key: k, ...MOOD_CONFIG[k], pct: Math.min(99, Math.round(v * 100)) }));
}
function isFaceSmiling(moodEntry, summary) {
    return Boolean((summary && summary.isSmiling) || (moodEntry && moodEntry.expressions && (moodEntry.expressions.happy || 0) >= 0.42));
}

// Advanced Temporal + Mixed Vibe Engine & Personal Resting-Face Baseline
function getActiveRestingBaselineForFace(face) {
    if (face && face.identity && face.identity.matched) {
        const prof = enrolledProfiles.find(p => p.nameLower === face.identity.name.toLowerCase());
        if (prof && prof.restingBaseline) return { baseline: prof.restingBaseline, label: prof.name };
    }
    if (sessionRestingBaseline) return { baseline: sessionRestingBaseline, label: 'Session' };
    return null;
}

function updateRestingBaselineStatusLabel(activeFace = null) {
    if (!restingBaselineStatus) return;
    const found = getActiveRestingBaselineForFace(activeFace);
    if (found) {
        restingBaselineStatus.textContent = `Baseline: ${found.label}${isUseRestingBaselineEnabled ? ' (ON)' : ' (Saved)'}`;
        setCls(restingBaselineStatus, isUseRestingBaselineEnabled ? 'text-[10px] font-mono text-cyan-300 font-semibold' : 'text-[10px] font-mono text-slate-400');
    } else {
        const savedCnt = enrolledProfiles.filter(p => p.restingBaseline).length;
        restingBaselineStatus.textContent = savedCnt > 0 ? `Baseline: ${savedCnt} profile(s)` : 'Baseline: None';
        setCls(restingBaselineStatus, 'text-[10px] font-mono text-slate-400');
    }
}

function applyRestingBaselineAdjustment(expr, face) {
    if (!isUseRestingBaselineEnabled || !expr) return expr;
    const found = getActiveRestingBaselineForFace(face);
    if (!found || !found.baseline) return expr;
    const base = found.baseline, adj = {};
    Object.keys(expr).forEach(k => {
        const raw = expr[k] || 0, b = base[k] || 0;
        adj[k] = k === 'neutral' ? clamp(raw - Math.max(0, b - 0.55) * 0.30, 0, 1) : clamp(raw - b * 0.65, 0, 1);
    });
    return adj;
}

function detectMixedExpressionGuess(scores) {
    if (!scores) return null;
    const ranked = Object.entries(scores).filter(([k, v]) => enabledMoods[k] && MOOD_CONFIG[k] && v >= 0.20).sort((a, b) => b[1] - a[1]);
    if (ranked.length < 2) return null;
    const [k1, v1] = ranked[0], [k2, v2] = ranked[1];
    if (v1 < Math.max(0.32, moodConfidenceFloor) || v2 < 0.22) return null;
    const pair = new Set([k1, k2]), pairLabel = `${MOOD_CONFIG[k1].label} + ${MOOD_CONFIG[k2].label}`;
    if (pair.has('happy') && pair.has('sad')) return { pairLabel, emoji: '🥹', vibe: 'Guess: Bittersweet / Polite smile' };
    if (pair.has('happy') && pair.has('surprised')) return { pairLabel, emoji: '🤩', vibe: 'Guess: Delighted / Pleasantly surprised' };
    if (pair.has('sad') && pair.has('fearful')) return { pairLabel, emoji: '😰', vibe: 'Guess: Worried / Overwhelmed' };
    if (pair.has('angry') && pair.has('disgusted')) return { pairLabel, emoji: '😤', vibe: 'Guess: Strongly frustrated / Annoyed' };
    if (pair.has('neutral') && (pair.has('skeptical') || pair.has('angry'))) return { pairLabel, emoji: '🤔', vibe: 'Guess: Deeply focused / Thinking hard' };
    if (pair.has('neutral') && (pair.has('sleepy') || pair.has('yawning'))) return { pairLabel, emoji: '🥱', vibe: 'Guess: Low energy / Fatigued' };
    if (pair.has('happy') && pair.has('smirk')) return { pairLabel, emoji: '😏', vibe: 'Guess: Playful / Amused' };
    if (k1 !== 'neutral' && k2 !== 'neutral') return { pairLabel, emoji: MOOD_CONFIG[k1].emoji, vibe: `Guess: Mixed (${MOOD_CONFIG[k1].label} & ${MOOD_CONFIG[k2].label})` };
    return null;
}

function updateTemporalVibeForTrack(track, adjExpr, metrics, closedThresh) {
    if (!track) return null;
    const now = Date.now();
    const primary = getMoodSummary(adjExpr, metrics, closedThresh, false);
    const scores = primary ? primary.scores : computeAllMoodScores(adjExpr, metrics, closedThresh, false);
    const primaryKey = primary ? primary.key : 'neutral';

    if (!Array.isArray(track.vibeWindow)) track.vibeWindow = [];
    const lastEntry = track.vibeWindow[track.vibeWindow.length - 1];
    if (!lastEntry || (now - lastEntry.ts) >= 250) {
        track.vibeWindow.push({ ts: now, key: primaryKey });
        const cutoff = now - 12000;
        while (track.vibeWindow.length && track.vibeWindow[0].ts < cutoff) track.vibeWindow.shift();
    }

    let durationMs = 0;
    for (let i = track.vibeWindow.length - 1; i >= 0; i--) {
        if (track.vibeWindow[i].key === primaryKey) durationMs = now - track.vibeWindow[i].ts;
        else break;
    }
    const durationSec = durationMs / 1000;
    // How long did the mood BEFORE the current one last? (a "fleeting" smile must really have been short)
    const vw = track.vibeWindow;
    let curStart = vw.length - 1;
    while (curStart > 0 && vw[curStart - 1].key === vw[curStart].key) curStart--;
    let prevStart = curStart - 1;
    while (prevStart > 0 && vw[prevStart - 1].key === vw[prevStart].key) prevStart--;
    const prevSegSec = curStart > 0 ? (vw[curStart].ts - vw[prevStart].ts) / 1000 : 0;
    const seq = []; let transitions = 0;
    for (let i = 0; i < track.vibeWindow.length; i++) {
        const k = track.vibeWindow[i].key;
        if (!seq.length || seq[seq.length - 1] !== k) { if (seq.length) transitions++; seq.push(k); }
    }

    const mixed = detectMixedExpressionGuess(scores);
    let vibeText = primary && primary.vibe ? primary.vibe : 'Guess: Calm & steady';
    let emoji = primary ? primary.emoji : '😐';
    let tag = mixed ? mixed.pairLabel : 'Single';

    const r3 = seq.slice(-3).join('>'), r2 = seq.slice(-2).join('>');
    const smirkCount = seq.filter(k => k === 'smirk').length;
    if (mixed) { vibeText = mixed.vibe; emoji = mixed.emoji; }
    else if (r3 === 'neutral>surprised>happy' || r3 === 'surprised>happy>excited') { vibeText = 'Guess: Pleasantly surprised / Delighted'; emoji = '🤩'; tag = 'Transition'; }
    else if (r2 === 'happy>neutral' && durationSec < 2.2 && prevSegSec > 0 && prevSegSec < 2.5) { vibeText = 'Guess: Quick polite smile (just faded)'; emoji = '🙂'; tag = 'Fleeting'; }
    else if (smirkCount >= 2 && (primaryKey === 'smirk' || primaryKey === 'neutral')) { vibeText = 'Guess: Holding back a laugh / Playful'; emoji = '😏'; tag = 'Recurring'; }
    else if (primary && primary.vibe) {
        const durPrefix = durationSec >= 4.0 ? 'Sustained' : (durationSec < 1.5 ? 'Brief' : 'Steady');
        const hint = getCueVibeHint(primaryKey, metrics);
        if (hint) { vibeText = `${hint.vibe} (${durPrefix})`; emoji = hint.emoji; tag = 'Subtle'; }
        else vibeText = `${primary.vibe} (${durPrefix})`;
    }

    track.advVibe = {
        vibe: vibeText, emoji, tag, durationSec, transitions,
        activity: transitions >= 5 ? 'Animated' : (transitions >= 2 ? 'Engaged' : 'Steady'),
        confidencePct: primary ? primary.confidencePct : 0
    };
    return track.advVibe;
}

async function calibrateRestingFaceBaseline() {
    if (isCalibratingResting) return;
    if (!currentStream) { showToast('Start the camera first to calibrate your resting face!', 'warn'); return; }
    isCalibratingResting = true; calibrateRestingBtn.disabled = true;
    if (!isMoodTrackingEnabled) { isMoodTrackingEnabled = true; moodTrackToggle.checked = true; activateDetectionForFeature('Mood & Smile'); }
    const samples = [], geoSamples = [];
    try {
        showToast('Relax your face for 3 seconds (natural resting look)...', 'info');
        for (let i = 0; i < 15; i++) {
            calibrateRestingBtn.textContent = `Relax face (${Math.ceil((15 - i) / 5)}s)...`;
            // Use the un-adjusted scores so an already active baseline is not subtracted twice
            const restSrc = lastMoodDetections.length && lastMoodDetections[0] ? (lastMoodDetections[0].rawExpressions || lastMoodDetections[0].expressions) : null;
            if (restSrc) samples.push({ ...restSrc });
            // v18: also remember the resting face SHAPE (mouth corners, brows) for the face-shape cues
            const restM = lastMoodDetections.length && lastMoodDetections[0] ? lastMoodDetections[0].metrics : null;
            if (restM && restM.geo && restM.geo.iodPx >= 26) geoSamples.push({ ...restM.geo, ear: restM.avgEAR });
            await new Promise(r => setTimeout(r, 200));
        }
        if (samples.length < 3) { showToast('No expression captured. Keep your face visible and retry.', 'warn'); return; }
        const avg = {};
        Object.keys(samples[0]).forEach(k => { avg[k] = samples.reduce((sum, s) => sum + (s[k] || 0), 0) / samples.length; });
        if (geoSamples.length >= 5) {
            avg.geo = {};
            [...GEO_SHAPE_KEYS, 'ear'].forEach(k => { avg.geo[k] = geoSamples.reduce((sum, s) => sum + (s[k] || 0), 0) / geoSamples.length; });
        }
        let target = 'Session';
        if (lastFaces.length && lastFaces[0].identity && lastFaces[0].identity.matched) {
            const prof = enrolledProfiles.find(p => p.nameLower === lastFaces[0].identity.name.toLowerCase());
            if (prof) { prof.restingBaseline = avg; prof.updatedAt = new Date().toISOString(); await saveProfiles(); target = prof.name; }
        }
        sessionRestingBaseline = avg;
        isUseRestingBaselineEnabled = true; useRestingBaselineToggle.checked = true;
        persistStartupDefaultsIfEnabled(); updateRestingBaselineStatusLabel(lastFaces[0] || null);
        showToast(`Resting face baseline saved for ${target}!`, 'success');
    } finally {
        isCalibratingResting = false; calibrateRestingBtn.disabled = false;
        calibrateRestingBtn.textContent = 'Calibrate Resting Face (3s)';
    }
}
