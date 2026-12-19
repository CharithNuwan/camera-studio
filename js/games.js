// Camera Studio - games.js
// Blinks, drowsy alarm, lie-cue meter, games, photo booth, session log samples
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 15. BLINKS, LIE CUE, GAMES, BOOTH & SESSION LOG
// =========================================================================
function updateEyeClosureAndBlinks(visibleFaces, primaryMood) {
    const now = Date.now();
    blinkTimestamps = blinkTimestamps.filter(t => t >= now - 60000);
    if (!visibleFaces.length || !visibleFaces[0].metrics) return;
    const m = visibleFaces[0].metrics, thresh = getClosedEyeThreshold(visibleFaces[0]);

    if (m.avgEAR < thresh) {
        if (!eyesCurrentlyClosed) {
            eyesCurrentlyClosed = true; eyesClosedSince = now;
            if (blinkGameActive) finishBlinkGame(false);
        } else if (isDrowsyAlarmEnabled && (now - eyesClosedSince) > drowsyHoldSeconds * 1000 && (now - lastDrowsyAlertTs) > 5000) {
            lastDrowsyAlertTs = now;
            drowsyStatusText.textContent = 'WAKE UP! Eyes closed too long!';
            drowsyStatusText.className = 'text-xs font-bold text-rose-400';
            playDrowsyChime(); showToast('Focus Alarm: Eyes closed too long!', 'warn');
        }
    } else if (eyesCurrentlyClosed) {
        const closedMs = now - eyesClosedSince; eyesCurrentlyClosed = false;
        if (closedMs >= 30 && closedMs <= 650) blinkTimestamps.push(now);
        if (isDrowsyAlarmEnabled && !drowsyResetTimer) {
            drowsyResetTimer = setTimeout(() => {
                drowsyResetTimer = null;
                if (isDrowsyAlarmEnabled) { drowsyStatusText.textContent = 'Monitoring eyes & yawns...'; drowsyStatusText.className = 'text-xs text-slate-400'; }
            }, 2500);
        }
    }
    if (isDrowsyAlarmEnabled && ((m.marInner > 0.48 || m.mar > 0.72) || (primaryMood && primaryMood.key === 'yawning')) && (now - lastDrowsyAlertTs) > 6000) {
        lastDrowsyAlertTs = now; drowsyStatusText.textContent = 'Yawn detected — quick break!'; playDrowsyChime();
    }
}

async function toggleMicrophone() {
    if (isMicEnabled) {
        if (micStream) micStream.getTracks().forEach(t => t.stop());
        micStream = null; micAnalyser = null; isMicEnabled = false; currentMicEnergy = 0; currentPitchHz = 0; pitchBaselineHz = 0;
        micToggleBtn.textContent = 'Mic: OFF'; lieVoiceEnergy.textContent = 'Mic Off'; liePitchShift.textContent = '-- Hz'; lieHesitation.textContent = '-- ms';
        return;
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        const ctx = ensureAudioCtx(); micStream = stream;
        micAnalyser = ctx.createAnalyser(); micAnalyser.fftSize = 1024;
        micDataBuffer = new Uint8Array(micAnalyser.fftSize); micFreqBuffer = new Uint8Array(micAnalyser.frequencyBinCount);
        ctx.createMediaStreamSource(stream).connect(micAnalyser);
        isMicEnabled = true; micToggleBtn.textContent = 'Mic: ON';
        showToast('Local microphone energy & pitch ON!', 'success');
    } catch (_) { showToast('Microphone permission denied.', 'error'); }
}

function sampleMicrophone() {
    if (!isMicEnabled || !micAnalyser || !micDataBuffer) { currentMicEnergy = 0; currentPitchHz = 0; return; }
    micAnalyser.getByteTimeDomainData(micDataBuffer);
    let sumSq = 0; for (let i = 0; i < micDataBuffer.length; i++) { const v = (micDataBuffer[i] - 128) / 128; sumSq += v * v; }
    currentMicEnergy = Math.min(100, Math.round(Math.sqrt(sumSq / micDataBuffer.length) * 320));
    if (currentMicEnergy > micNoiseFloor + 6 && audioCtx) {
        micAnalyser.getByteFrequencyData(micFreqBuffer);
        let maxVal = 0, maxIdx = 0; const binHz = audioCtx.sampleRate / micAnalyser.fftSize;
        for (let b = Math.floor(80 / binHz); b <= Math.min(micFreqBuffer.length - 1, Math.ceil(450 / binHz)); b++) {
            if (micFreqBuffer[b] > maxVal) { maxVal = micFreqBuffer[b]; maxIdx = b; }
        }
        if (maxVal > 45) { currentPitchHz = Math.round(maxIdx * binHz); if (!pitchBaselineHz) pitchBaselineHz = currentPitchHz; }
    }
}

function pushCueEvent(text) {
    cueEvents.unshift(`${new Date().toLocaleTimeString()} — ${text}`);
    if (cueEvents.length > 25) cueEvents.pop();
    cueTimelineList.innerHTML = '';
    cueEvents.forEach(item => {
        const p = document.createElement('p'); p.className = 'text-slate-300 border-b border-slate-800/70 pb-0.5'; p.textContent = item;
        cueTimelineList.appendChild(p);
    });
}

function drawPolygraphGraph() {
    syncCanvasSizes();
    const w = polygraphCanvas.width, h = polygraphCanvas.height; if (!w || !h) return;
    polygraphCtx.clearRect(0, 0, w, h); polygraphCtx.fillStyle = '#020617'; polygraphCtx.fillRect(0, 0, w, h);
    polygraphCtx.strokeStyle = 'rgba(51,65,85,0.45)'; polygraphCtx.lineWidth = 1;
    for (let g = 1; g < 4; g++) { polygraphCtx.beginPath(); polygraphCtx.moveTo(0, (h / 4) * g); polygraphCtx.lineTo(w, (h / 4) * g); polygraphCtx.stroke(); }
    if (polygraphHistory.length < 2) return;
    const step = w / 94;
    polygraphCtx.strokeStyle = 'rgba(34,211,238,0.8)'; polygraphCtx.lineWidth = 2; polygraphCtx.beginPath();
    polygraphHistory.forEach((pt, i) => {
        const x = w - (polygraphHistory.length - 1 - i) * step, y = h - (pt.voice / 100) * (h - 12) - 6;
        i === 0 ? polygraphCtx.moveTo(x, y) : polygraphCtx.lineTo(x, y);
    });
    polygraphCtx.stroke();
    const lastS = polygraphHistory[polygraphHistory.length - 1].stress;
    polygraphCtx.strokeStyle = lastS >= 65 ? '#f43f5e' : (lastS >= 35 ? '#f59e0b' : '#10b981');
    polygraphCtx.lineWidth = 3; polygraphCtx.beginPath();
    polygraphHistory.forEach((pt, i) => {
        const x = w - (polygraphHistory.length - 1 - i) * step, y = h - (pt.stress / 100) * (h - 12) - 6;
        i === 0 ? polygraphCtx.moveTo(x, y) : polygraphCtx.lineTo(x, y);
    });
    polygraphCtx.stroke();
}

function updateLieCueMeter(visibleFaces, primaryMood) {
    if (!isLieMeterEnabled) { lieStatusLabel.textContent = 'Meter Off'; return; }
    sampleMicrophone();
    const now = Date.now(), w6 = now - 6000;
    if (!visibleFaces.length) { lieStatusLabel.textContent = 'Searching for Face'; return; }
    const dir = estimateEyeDirection(visibleFaces[0]);
    if (dir !== lastGazeDir && dir !== 'Center') gazeShiftTimestamps.push(now);
    lastGazeDir = dir;
    if (primaryMood && primaryMood.key !== lastMoodKeyForShift) { moodShiftTimestamps.push(now); lastMoodKeyForShift = primaryMood.key; }
    gazeShiftTimestamps = gazeShiftTimestamps.filter(t => t >= w6);
    moodShiftTimestamps = moodShiftTimestamps.filter(t => t >= w6);

    const raw = Math.min(100,
        Math.min(30, gazeShiftTimestamps.length * 8) +
        Math.min(20, Math.max(0, blinkTimestamps.length - blinkBaselinePerMin) * 1.4) +
        Math.min(25, moodShiftTimestamps.length * 7) + ((primaryMood && TENSION_MOODS.has(primaryMood.key)) ? 18 : 0) +
        (isMicEnabled ? Math.min(22, Math.max(0, currentMicEnergy - micNoiseFloor) * 0.45) : 0)
    );
    // Time-based smoothing (same feel at 10 FPS and at 30 FPS)
    const keep = Math.pow(0.8, clamp(now - (lastStressTs || (now - 100)), 0, 1000) / 100);
    lastStressTs = now;
    smoothedStress = smoothedStress * keep + raw * (1 - keep);
    const pct = Math.round(smoothedStress);

    lieScoreText.textContent = `${pct}%`; lieScoreBar.style.width = `${pct}%`;
    lieGazeShifts.textContent = String(gazeShiftTimestamps.length);
    lieBlinksMin.textContent = String(blinkTimestamps.length);
    lieMoodShifts.textContent = String(moodShiftTimestamps.length);
    lieVoiceEnergy.textContent = isMicEnabled ? `${currentMicEnergy}%` : 'Mic Off';
    liePitchShift.textContent = (isMicEnabled && currentPitchHz > 0) ? `${currentPitchHz} Hz` : '-- Hz';
    lieStatusLabel.textContent = pct < 35 ? 'Calm / Steady' : (pct < 65 ? 'Mild Cues / Thinking' : 'High Tension Cues');
    setCls(lieScoreBar, `h-full transition-all duration-150 ${pct < 35 ? 'bg-emerald-500' : (pct < 65 ? 'bg-amber-500' : 'bg-rose-500')}`);

    if (pct >= 62 && now - lastCueEventTs > 4500) { lastCueEventTs = now; pushCueEvent(`${pct}% (${primaryMood ? primaryMood.label : 'Rapid Cues'})`); }
    if (isQuestionActive && questionStats) {
        questionStats.samples.push(pct); if (pct > questionStats.peak) questionStats.peak = pct;
        if (isMicEnabled && !questionFirstSpeechTs && currentMicEnergy > micNoiseFloor + 12) { questionFirstSpeechTs = now; lieHesitation.textContent = `${now - questionStartTs} ms`; }
    }
    if (now - lastPolygraphPushTs >= 160) {
        lastPolygraphPushTs = now;
        polygraphHistory.push({ stress: pct, voice: isMicEnabled ? currentMicEnergy : 0 });
        if (polygraphHistory.length > 94) polygraphHistory.shift();
        if (currentTab === 'tab-lie') drawPolygraphGraph();
    }
}

async function startQuestionRound() {
    if (!currentStream) { showToast('Start the camera first!', 'warn'); return; }
    if (isQuestionActive || isBusyWithModalFlow) return;
    if (!isLieMeterEnabled) { isLieMeterEnabled = true; lieMeterToggle.checked = true; activateDetectionForFeature('Lie Cue'); }
    isQuestionActive = true; askQuestionBtn.disabled = true;
    questionStartTs = Date.now(); questionFirstSpeechTs = 0; questionStats = { samples: [], peak: 0 };
    lieHesitation.textContent = isMicEnabled ? 'Listening...' : 'Mic Off';
    verdictStamp.classList.add('hidden');
    if (verdictHideTimer) clearTimeout(verdictHideTimer);

    for (let s = 5; s >= 1; s--) {
        if (!currentStream) break;
        questionStatusText.textContent = `${s}s left...`;
        countdownOverlay.classList.remove('hidden'); countdownNumber.textContent = String(s);
        countdownLabel.textContent = (questionInput.value || 'Answer Now!').slice(0, 34);
        await new Promise(r => setTimeout(r, 1000));
    }
    countdownOverlay.classList.add('hidden'); isQuestionActive = false; askQuestionBtn.disabled = false;
    if (!currentStream || !questionStats.samples.length) { showToast('No face seen during round.', 'warn'); return; }
    const avg = Math.round(questionStats.samples.reduce((a, b) => a + b, 0) / questionStats.samples.length), peak = questionStats.peak || 0;
    let verdict = 'CALM', cls = 'border-emerald-400 text-emerald-300'; playTone(660, 0.2);
    if (peak >= 68 || avg >= 58) { verdict = 'SUSPICIOUS!'; cls = 'border-rose-500 text-rose-400'; playBuzzer(); }
    else if (avg >= 42) { verdict = 'MAYBE...'; cls = 'border-amber-400 text-amber-300'; }
    else if (peak < 25) { verdict = 'POKER FACE'; cls = 'border-cyan-400 text-cyan-300'; }
    verdictStamp.firstElementChild.className = `stamp-pop px-7 py-4 rounded-2xl border-4 bg-slate-950/90 backdrop-blur-sm text-center shadow-2xl ${cls}`;
    verdictTitle.textContent = verdict; verdictSub.textContent = `Avg ${avg}% • Peak ${peak}% (For fun only)`;
    verdictStamp.classList.remove('hidden'); questionStatusText.textContent = `Verdict: ${verdict} (${avg}%)`;
    pushCueEvent(`VERDICT: ${verdict} (${avg}%)`);
    verdictHideTimer = setTimeout(() => verdictStamp.classList.add('hidden'), 3600);
}

function finishLaughGame(cancelled) {
    laughGameActive = false; const elapsed = (Date.now() - laughGameStart) / 1000; laughGameBtn.textContent = 'Start';
    if (!cancelled) {
        playBuzzer(); laughGameStatus.textContent = `Smiled at ${elapsed.toFixed(1)}s!`;
        if (elapsed > laughGameBestScore) { laughGameBestScore = elapsed; localStorage.setItem(STORAGE_KEYS.LAUGH_BEST, String(laughGameBestScore)); laughGameBest.textContent = `${elapsed.toFixed(1)}s`; showToast(`New Laugh record: ${elapsed.toFixed(1)}s!`, 'success'); }
    } else laughGameStatus.textContent = 'Stopped.';
}
function finishBlinkGame(cancelled) {
    blinkGameActive = false; const elapsed = (Date.now() - blinkGameStart) / 1000; blinkGameBtn.textContent = 'Start';
    if (!cancelled) {
        playBuzzer(); blinkGameStatus.textContent = `Blinked at ${elapsed.toFixed(1)}s!`;
        if (elapsed > blinkGameBestScore) { blinkGameBestScore = elapsed; localStorage.setItem(STORAGE_KEYS.BLINK_BEST, String(blinkGameBestScore)); blinkGameBest.textContent = `${elapsed.toFixed(1)}s`; showToast(`New Blink record: ${elapsed.toFixed(1)}s!`, 'success'); }
    } else blinkGameStatus.textContent = 'Stopped.';
}

function updateGamesAndBooth(visibleFaces, visibleMoods, primaryMood) {
    const now = Date.now();
    if (laughGameActive) {
        laughGameTimer.textContent = `${((now - laughGameStart) / 1000).toFixed(1)}s`;
        if (visibleMoods.length && isFaceSmiling(visibleMoods[0], primaryMood)) finishLaughGame(false);
    }
    if (blinkGameActive) blinkGameTimer.textContent = `${((now - blinkGameStart) / 1000).toFixed(1)}s`;
    if (isBattleEnabled && visibleFaces.length >= 2) {
        const ranked = sortFacesScreenLeftToRight(visibleFaces, visibleMoods).slice(0, 2).map((e, i) => ({
            name: (e.face.identity && e.face.identity.matched) ? e.face.identity.name : `P${i + 1}`,
            summary: e.mood ? getMoodSummary(e.mood.expressions, e.mood.metrics, getClosedEyeThreshold(e.face), false) : null,
            smilePct: e.mood && e.mood.expressions ? Math.round((e.mood.expressions.happy || 0) * 100) : 0
        }));
        const [p1, p2] = ranked;
        battleP1Name.textContent = p1.name; battleP2Name.textContent = p2.name;
        battleP1Status.textContent = p1.summary ? `${p1.summary.emoji} ${p1.smilePct}%` : `${p1.smilePct}%`;
        battleP2Status.textContent = p2.summary ? `${p2.summary.emoji} ${p2.smilePct}%` : `${p2.smilePct}%`;
        if (battleModeSelect.value === 'smile_race' && now - lastBattlePointTs > 1200) {
            if (p1.smilePct > 55 && p1.smilePct > p2.smilePct + 10) { battleScores.p1++; lastBattlePointTs = now; battleWinnerText.textContent = `${p1.name} +1!`; }
            else if (p2.smilePct > 55 && p2.smilePct > p1.smilePct + 10) { battleScores.p2++; lastBattlePointTs = now; battleWinnerText.textContent = `${p2.name} +1!`; }
        } else if (battleModeSelect.value === 'mood_duel' && p1.summary && p2.summary) {
            battleWinnerText.textContent = p1.summary.key === p2.summary.key ? `Both ${p1.summary.emoji}!` : `${p1.summary.emoji} vs ${p2.summary.emoji}`;
        }
        battleP1Score.textContent = String(battleScores.p1); battleP2Score.textContent = String(battleScores.p2);
    } else if (isBattleEnabled) battleWinnerText.textContent = 'Need 2 faces side-by-side';

    if (isAutoSmileEnabled && !isBusyWithModalFlow && !isQuestionActive && now > autoSmileCooldownUntil && visibleMoods.length) {
        const checks = visibleMoods.map((vm, i) => isFaceSmiling(vm, getMoodSummary(vm.expressions, vm.metrics, getClosedEyeThreshold(visibleFaces[i]), false)));
        if (autoSmileModeSelect.value === 'all' ? checks.every(Boolean) : checks.some(Boolean)) triggerAutoSmileCountdown();
    }
}

async function triggerAutoSmileCountdown() {
    // Wait while the last snapshot / clip preview is still open
    if (!mediaModal.classList.contains('hidden')) { autoSmileCooldownUntil = Date.now() + 1500; return; }
    isBusyWithModalFlow = true;
    try {
        for (let s = 3; s >= 1; s--) {
            if (!currentStream || !isAutoSmileEnabled || isQuestionActive) return;
            countdownOverlay.classList.remove('hidden'); countdownNumber.textContent = String(s); countdownLabel.textContent = 'Say Cheese!';
            playTone(580, 0.08, 'sine', 0.07); await new Promise(r => setTimeout(r, 800));
        }
        if (!currentStream) return;
        takeSnapshot(); autoSmileCountVal++; autoSmileCount.textContent = `Snaps: ${autoSmileCountVal}`;
        autoSmileCooldownUntil = Date.now() + 5000;
    } finally {
        countdownOverlay.classList.add('hidden');
        isBusyWithModalFlow = false;
        autoSmileCooldownUntil = Math.max(autoSmileCooldownUntil, Date.now() + 1200);
    }
}
