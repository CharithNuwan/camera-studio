// Camera Studio - stats.js
// Mood chart, session logger and the live numbers shown on the page
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 16. SESSION MOOD CHART, SESSION LOGGER & LIVE STATS UI
// =========================================================================
let lastInferenceMs = 0;
let photoAnalysisToken = 0;

function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function fileStamp() { return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19); }

function renderMoodSummaryChart(force = false) {
    const now = Date.now();
    if (!force && now - lastMoodChartRenderTs < 500) return;
    lastMoodChartRenderTs = now;
    const entries = Object.entries(moodDurationMs).filter(([k, ms]) => MOOD_CONFIG[k] && ms > 0).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((a, [, ms]) => a + ms, 0);
    if (!total) {
        moodSummaryBars.innerHTML = '<p class="text-slate-500">Enable Mood &amp; Smile to track session totals.</p>';
        return;
    }
    moodSummaryBars.innerHTML = entries.slice(0, 6).map(([k, ms]) => {
        const cfg = MOOD_CONFIG[k], pct = Math.round((ms / total) * 100);
        return `<div><div class="flex justify-between text-[11px] mb-0.5"><span class="text-slate-200 font-semibold">${cfg.emoji} ${cfg.label}</span><span class="font-mono text-slate-400">${pct}% • ${Math.round(ms / 1000)}s</span></div><div class="w-full h-2 rounded-full bg-slate-900 overflow-hidden"><div class="h-full rounded-full" style="width:${pct}%;background:${cfg.bg};"></div></div></div>`;
    }).join('');
}

function renderLogPreview() {
    logCountBadge.textContent = `${sessionLogs.length} row${sessionLogs.length === 1 ? '' : 's'}`;
    logPreviewList.innerHTML = '';
    if (!sessionLogs.length) {
        const p = document.createElement('p'); p.className = 'text-slate-500';
        p.textContent = isAutoLogEnabled ? 'Auto-Log is ON — waiting for the camera and detection...' : 'Auto-Log is OFF.';
        logPreviewList.appendChild(p);
        return;
    }
    sessionLogs.slice(-5).reverse().forEach(r => {
        const p = document.createElement('p');
        p.textContent = `${new Date(r.time).toLocaleTimeString()} | ${r.identity} | ${r.mood} | Stress ${r.stressPct}%`;
        logPreviewList.appendChild(p);
    });
}

function logSessionSample(faces, primaryMood) {
    const now = Date.now();
    if (lastMoodTickTs > 0 && isMoodTrackingEnabled && primaryMood && currentStream && isDetectionEnabled) {
        moodDurationMs[primaryMood.key] = (moodDurationMs[primaryMood.key] || 0) + Math.min(2000, Math.max(0, now - lastMoodTickTs));
        renderMoodSummaryChart();
    }
    lastMoodTickTs = now;
    if (!isAutoLogEnabled || !currentStream || !isDetectionEnabled || now - lastLogTimestamp < 1000) return;
    lastLogTimestamp = now;
    const matched = faces.filter(f => f.identity && f.identity.matched).map(f => f.identity.name);
    const unk = faces.filter(f => f.identity && !f.identity.matched && !f.identity.loading).length;
    const parts = [...new Set(matched)];
    if (unk > 0 && isShowUnknownEnabled) parts.push(unk > 1 ? `Unknown Person x${unk}` : 'Unknown Person');
    const adv = (isAdvancedVibeEnabled && faces.length && faces[0].advVibe) ? faces[0].advVibe : null;
    sessionLogs.push({
        time: new Date().toISOString(),
        identity: parts.join('|') || 'None',
        faces: faces.length,
        mood: (isMoodTrackingEnabled && primaryMood) ? primaryMood.label : 'None',
        vibe: adv ? adv.vibe.replace('Guess: ', '') : ((isMoodTrackingEnabled && primaryMood && primaryMood.vibe) ? primaryMood.vibe.replace('Guess: ', '') : ''),
        gaze: (faces.length && faces[0].metrics) ? estimateEyeDirection(faces[0]) : 'None',
        blinksPerMin: blinkTimestamps.length,
        stressPct: isLieMeterEnabled ? Math.round(smoothedStress) : 0,
        voiceEnergyPct: isMicEnabled ? currentMicEnergy : 0,
        pitchHz: isMicEnabled ? currentPitchHz : 0,
        age: faces.length && faces[0].age ? Math.round(faces[0].age) : '',
        gender: faces.length && faces[0].gender ? faces[0].gender : ''
    });
    if (sessionLogs.length > 3600) sessionLogs.shift();
    renderLogPreview();
}

function buildAiSummaryText() {
    if (!sessionLogs.length) return '';
    const people = {}, moods = {}, gaze = {};
    let sSum = 0, sMax = 0, bSum = 0;
    sessionLogs.forEach(r => {
        r.identity.split('|').forEach(nm => { if (nm && nm !== 'None') people[nm] = (people[nm] || 0) + 1; });
        if (r.mood && r.mood !== 'None') moods[r.mood] = (moods[r.mood] || 0) + 1;
        if (r.gaze && r.gaze !== 'None') gaze[r.gaze] = (gaze[r.gaze] || 0) + 1;
        sSum += r.stressPct; if (r.stressPct > sMax) sMax = r.stressPct; bSum += r.blinksPerMin;
    });
    const n = sessionLogs.length;
    const fmt = m => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${Math.round((v / n) * 100)}%`).join(', ') || 'None';
    return [
        `Camera Studio Session Summary (${n}s logged)`,
        `People Seen: ${fmt(people)}`,
        `Moods: ${fmt(moods)}`,
        `Gaze Directions: ${fmt(gaze)}`,
        `Avg Stress Cue: ${Math.round(sSum / n)}% (Peak: ${sMax}%) | Avg Blinks/min: ${Math.round(bSum / n)}`
    ].join('\n');
}

// Only touch the page when something really changed (cheaper, and keeps the Tailwind watcher quiet)
function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
function setCls(node, cls) { if (node && node.className !== cls) node.className = cls; }

// 60-second mood ribbon: one coloured column per 250 ms, taller = more confident
function drawMoodTimeline(now = Date.now()) {
    const rect = moodTimelineCanvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
    if (moodTimelineCanvas.width !== w || moodTimelineCanvas.height !== h) { moodTimelineCanvas.width = w; moodTimelineCanvas.height = h; }
    moodTimelineCtx.clearRect(0, 0, w, h);
    const span = 60000, colW = Math.max(1, (w * 250) / span + 1), counts = {};
    let total = 0;
    moodTimeline.forEach(s => {
        if (!s.key || !MOOD_CONFIG[s.key]) return;
        const x = w - ((now - s.ts) / span) * w, bh = Math.max(3, h * (0.35 + 0.65 * s.conf));
        moodTimelineCtx.fillStyle = MOOD_CONFIG[s.key].bg;
        moodTimelineCtx.fillRect(x - colW, h - bh, colW, bh);
        counts[s.key] = (counts[s.key] || 0) + 1; total++;
    });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
    setText(moodTimelineLabel, total ? top.map(([k, n]) => `${MOOD_CONFIG[k].emoji} ${Math.round((n / total) * 100)}%`).join('  ') : '--');
}

// Positivity / Energy meters, shape-cue status and the 60s ribbon
function updateMoodInsightWidgets(scores, primaryMood, metrics) {
    const now = Date.now();
    const ve = computeValenceEnergy(scores, metrics);
    if (ve) {
        const v = Math.round(ve.valence * 100), half = Math.abs(ve.valence) * 50;
        setText(moodValenceVal, `${v > 0 ? '+' : ''}${v}`);
        moodValenceBar.style.left = `${ve.valence >= 0 ? 50 : 50 - half}%`;
        moodValenceBar.style.width = `${half}%`;
        moodValenceBar.style.background = ve.valence >= 0 ? '#10b981' : '#f43f5e';
        setText(moodEnergyVal, `${Math.round(ve.energy * 100)}%`);
        moodEnergyBar.style.width = `${Math.round(ve.energy * 100)}%`;
    } else {
        setText(moodValenceVal, '--'); moodValenceBar.style.width = '0%';
        setText(moodEnergyVal, '--'); moodEnergyBar.style.width = '0%';
    }

    let cueText = 'Shape cues: OFF';
    if (isMoodCuesEnabled) {
        const st = metrics ? metrics.cueState : '';
        if (!isMoodTrackingEnabled || !scores || !metrics) cueText = 'Shape cues: waiting for a face';
        else if (st === 'on') cueText = (metrics.cues && metrics.cues.calibrated) ? 'Shape cues: ON (calibrated face)' : 'Shape cues: ON (auto-learned)';
        else if (st === 'small') cueText = 'Shape cues: face too small / far';
        else if (st === 'pose') cueText = 'Shape cues: paused (head turned)';
        else if (st === 'needcal') cueText = 'Shape cues: press "Calibrate Resting Face" to start';
        else cueText = 'Shape cues: learning your resting face...';
    }
    if (isMeshMoodEnabled) cueText = describeMeshStatus(metrics);
    setText(moodCueStatus, cueText);

    if (isMoodTrackingEnabled && currentStream && isDetectionEnabled && (now - lastMoodTimelinePushTs) >= 250) {
        lastMoodTimelinePushTs = now;
        moodTimeline.push({ ts: now, key: primaryMood ? primaryMood.key : null, conf: primaryMood ? primaryMood.confidencePct / 100 : 0 });
        while (moodTimeline.length && moodTimeline[0].ts < now - 60000) moodTimeline.shift();
        drawMoodTimeline(now);
    }
}

// Pure UI refresh (safe to call any time: toggles, presets, camera stop, a few times per second while live)
function updateDetectionUI(predictions, faces, moodDetections) {
    predictions = predictions || []; faces = faces || []; moodDetections = moodDetections || [];
    const { visibleFaces, visibleMoods, hiddenCount } = getVisibleFaceEntries(faces, moodDetections);
    const activeItems = (isFullBodyEnabled && predictions.length) ? predictions : visibleFaces;
    statCount.textContent = String(activeItems.length);

    const matchedNames = [...new Set(visibleFaces.filter(f => f.identity && f.identity.matched).map(f => f.identity.name))];
    const loadingFaces = visibleFaces.filter(f => f.identity && f.identity.loading).length;
    const unkFaces = visibleFaces.filter(f => f.identity && !f.identity.matched && !f.identity.loading).length;
    const showUnk = isFaceRecogEnabled && isShowUnknownEnabled;
    const primary = visibleFaces[0] || null, primaryEntry = visibleMoods[0] || null;
    const closedThresh = getClosedEyeThreshold(primary);

    if (!isFaceRecogEnabled) statIdentity.textContent = 'Off';
    else if (!currentStream) statIdentity.textContent = 'Standby';
    else if (!isLiveFaceIdModelReady() || (loadingFaces && !matchedNames.length)) statIdentity.textContent = 'Loading...';
    else if (matchedNames.length) statIdentity.textContent = matchedNames.join(', ');
    else statIdentity.textContent = (showUnk && unkFaces) ? 'Unknown Person' : (visibleFaces.length ? 'No Match' : 'No Face');

    if (!isEyeTrackingEnabled) statEyeStatus.textContent = 'Off';
    else if (!primary || !primary.metrics) statEyeStatus.textContent = currentStream ? 'Searching' : 'Standby';
    else statEyeStatus.textContent = primary.metrics.avgEAR < closedThresh ? 'Eyes Closed' : estimateEyeDirection(primary);

    let primaryMood = null, moodScores = null;
    if (isMoodTrackingEnabled && primary && primaryEntry) {
        primaryMood = getMoodSummary(primaryEntry.expressions, primaryEntry.metrics, closedThresh, false);
        moodScores = primaryMood ? primaryMood.scores : computeAllMoodScores(primaryEntry.expressions, primaryEntry.metrics, closedThresh, false);
        statMoodStatus.textContent = primaryMood ? `${primaryMood.emoji} ${primaryMood.label}` : 'Hidden';
        updateLiveMoodPillBars(moodScores, primaryMood ? primaryMood.key : null);
    } else {
        statMoodStatus.textContent = isMoodTrackingEnabled ? 'No Face' : 'Off';
        updateLiveMoodPillBars(null, null);
    }
    updateMoodInsightWidgets(moodScores, primaryMood, (moodScores && primaryEntry) ? primaryEntry.metrics : null);

    const adv = (isAdvancedVibeEnabled && isMoodTrackingEnabled && primary && primary.advVibe) ? primary.advVibe : null;
    const cueHint = (!adv && primaryMood && primaryEntry) ? getCueVibeHint(primaryMood.key, primaryEntry.metrics) : null;
    if (adv || (primaryMood && primaryMood.vibe)) {
        const who = matchedNames.length ? matchedNames[0] : 'Face';
        const vibeText = adv ? adv.vibe : (cueHint ? cueHint.vibe : primaryMood.vibe);
        statVibeGuess.textContent = vibeText.replace('Guess: ', '');
        vibeGuessDetail.textContent = `${who} — ${vibeText}`;
    } else {
        statVibeGuess.textContent = '--';
        vibeGuessDetail.textContent = isMoodTrackingEnabled ? 'Waiting for mood...' : 'Enable Mood & Smile';
    }
    if (adv) {
        advVibeGuessText.textContent = `${adv.emoji} ${adv.vibe} • ${adv.activity}`;
        advVibeMixedBadge.textContent = adv.tag;
        advVibeDurationBadge.textContent = `${adv.durationSec.toFixed(1)}s`;
        advVibeShiftsBadge.textContent = `${adv.transitions} shift${adv.transitions === 1 ? '' : 's'}`;
    } else {
        advVibeGuessText.textContent = isMoodTrackingEnabled ? 'Observing 12s window...' : 'Enable Mood & Smile to start';
        advVibeMixedBadge.textContent = 'Single'; advVibeDurationBadge.textContent = '0.0s'; advVibeShiftsBadge.textContent = '0 shifts';
    }

    if (!isAgeGenderEnabled) statAgeGender.textContent = 'Off';
    else if (!primary) statAgeGender.textContent = 'No Face';
    else statAgeGender.textContent = primary.age ? `~${Math.round(primary.age)}y • ${primary.gender === 'male' ? 'M' : 'F'}` : 'Estimating...';

    updateRestingBaselineStatusLabel(primary);

    if (!currentStream) { statTopConfidence.textContent = '--'; return; }

    const neededModels = getNeededLiveModels();
    if (!isDetectionEnabled || !neededModels.length) {
        statTopConfidence.textContent = '--';
        setCls(detectionBannerDot, 'w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0');
        detectionBannerTitle.textContent = 'CAMERA LIVE';
        detectionBannerSub.textContent = neededModels.length ? 'Detection is OFF' : 'Pick a preset or toggle AI modules below';
        return;
    }
    if (neededModels.some(k => !modelLoaded[k]) && !activeItems.length) {
        statTopConfidence.textContent = '--';
        setCls(detectionBannerDot, 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse shrink-0');
        detectionBannerTitle.textContent = 'LOADING AI MODELS...';
        detectionBannerSub.textContent = 'First load downloads the weights (cached afterwards)';
        return;
    }
    if (activeItems.length) {
        const topScore = Math.max(...activeItems.map(it => it.score !== undefined ? it.score : (it.probability || 0)));
        statTopConfidence.textContent = `${Math.round(topScore * 100)}%`;
        statLastSeen.textContent = new Date().toLocaleTimeString();
        setCls(detectionBannerDot, `w-2.5 h-2.5 rounded-full shrink-0 ${(showUnk && unkFaces && !matchedNames.length) ? 'bg-rose-400' : 'bg-emerald-400'}`);
        if (matchedNames.length) detectionBannerTitle.textContent = `WELCOME, ${matchedNames.join(' & ').toUpperCase()}!`;
        else if (showUnk && unkFaces) detectionBannerTitle.textContent = `${unkFaces} UNKNOWN ${unkFaces === 1 ? 'PERSON' : 'PEOPLE'} DETECTED`;
        else detectionBannerTitle.textContent = `${activeItems.length} DETECTED`;
        detectionBannerSub.textContent = primaryMood ? `${primaryMood.emoji} ${primaryMood.label} • ${(adv ? adv.vibe : primaryMood.vibe)}` : `${Math.round(topScore * 100)}%`;
    } else {
        statTopConfidence.textContent = '--';
        setCls(detectionBannerDot, 'w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0');
        detectionBannerTitle.textContent = hiddenCount ? 'WAITING FOR SELECTED PEOPLE' : 'SCANNING...';
        detectionBannerSub.textContent = lastFaceError || '';
    }
}
