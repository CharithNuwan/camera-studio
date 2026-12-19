// Camera Studio - events.js
// Connects every button, switch and slider to its action
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 20. EVENT LISTENERS
// =========================================================================
// Runs an async handler and shows a toast instead of failing silently
const safe = fn => (...args) => {
    Promise.resolve().then(() => fn(...args)).catch(err => {
        console.error(err);
        showToast((err && err.message) ? `Error: ${err.message}` : 'Something went wrong.', 'error');
    });
};
const refreshLiveViews = () => { applyCameraEnhancement(); redrawCurrentOverlay(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections); };
const refreshAfterMoodFilterChange = () => {
    renderMoodToggleGrid(); redrawCurrentOverlay();
    updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
    if (lastPhotoAnalysis) { drawPhotoOverlay(); renderPhotoGroupSummary(); }
};

document.querySelectorAll('.studio-tab-btn').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

errorDismissBtn.addEventListener('click', hideError);
startBtn.addEventListener('click', safe(() => startCamera(cameraSelect.value)));
stopBtn.addEventListener('click', stopCamera);
toggleDetectionBtn.addEventListener('click', () => {
    setDetectionEnabled(!isDetectionEnabled);
    if (isDetectionEnabled && !getNeededLiveModels().length) showToast('Detection is ON — now pick a preset or switch on an AI module.', 'info');
    updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
});
mirrorBtn.addEventListener('click', () => { isMirrored = !isMirrored; eyeTrail = []; applyCameraEnhancement(); redrawCurrentOverlay(); });
soundBtn.addEventListener('click', () => {
    isSoundAlertEnabled = !isSoundAlertEnabled;
    soundBtn.textContent = isSoundAlertEnabled ? 'Sound: ON' : 'Sound: OFF';
    if (isSoundAlertEnabled) { ensureAudioCtx(); playTone(880, 0.1, 'sine', 0.08); }
});
snapshotBtn.addEventListener('click', () => takeSnapshot());
recordBtn.addEventListener('click', () => (isRecording ? stopRecording() : startRecording()));
cameraSelect.addEventListener('change', safe(e => { if (currentStream) return startCamera(e.target.value); }));
flipCameraBtn.addEventListener('click', safe(() => flipCamera()));

// v19: camera frame controls
frameShapeSelect.addEventListener('change', e => {
    frameShape = Object.prototype.hasOwnProperty.call(FRAME_SHAPES, e.target.value) ? e.target.value : 'auto';
    applyStageLayout(true);
});
frameFitSelect.addEventListener('change', e => { frameFit = e.target.value === 'contain' ? 'contain' : 'cover'; applyStageLayout(true); });
frameSizeSlider.addEventListener('input', e => { frameSizePct = clamp(Math.round(Number(e.target.value) || 100), 30, 100); applyStageLayout(true); });
framePinBtn.addEventListener('click', () => { isFramePinned = !isFramePinned; applyStageLayout(true); });
frameFullBtn.addEventListener('click', () => setStageFull(true));
stageFullBtn.addEventListener('click', () => setStageFull(!isStageFull));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && isStageFull) setStageFull(false); });
// The camera picture changes shape when a phone is turned: follow it
videoEl.addEventListener('resize', () => { forceRedetect = true; applyStageLayout(false); });
videoEl.addEventListener('loadedmetadata', () => applyStageLayout(false));
document.addEventListener('visibilitychange', () => { if (!document.hidden && currentStream) requestWakeLock(); });
confidenceSlider.addEventListener('input', e => { confidenceThreshold = Number(e.target.value) / 100; confidenceValue.textContent = `${e.target.value}%`; });

mediaModalCloseBtn.addEventListener('click', closeMediaModal);
mediaModal.addEventListener('click', e => { if (e.target === mediaModal) closeMediaModal(); });
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!mediaModal.classList.contains('hidden')) closeMediaModal();
    else if (isStageFull) setStageFull(false);
});

presetAllOffBtn.addEventListener('click', () => { applyPreset('all_off'); updateDetectionUI([], [], []); });
presetFaceIdBtn.addEventListener('click', () => applyPreset('face_id'));
presetMoodEyesBtn.addEventListener('click', () => applyPreset('mood_eyes'));
presetPartyBtn.addEventListener('click', () => applyPreset('party'));
speedProfileSelect.addEventListener('change', e => {
    speedProfile = SPEED_PROFILES[e.target.value] ? e.target.value : 'balanced';
    persistStartupDefaultsIfEnabled(); showToast(`Speed: ${speedProfile.toUpperCase()}`, 'info');
});
saveStartupToggle.addEventListener('change', e => {
    saveStartupEnabled = e.target.checked;
    if (saveStartupEnabled) { persistStartupDefaultsIfEnabled(); showToast('Startup defaults saved!', 'success'); }
    else { try { localStorage.removeItem(STORAGE_KEYS.STARTUP_DEFAULTS); } catch (_) {} showToast('Startup defaults cleared.', 'info'); }
});

// 5 core live detection switches
fullBodyToggle.addEventListener('change', e => {
    isFullBodyEnabled = e.target.checked;
    if (isFullBodyEnabled) activateDetectionForFeature('Full-Body');
    else { lastPredictions = []; refreshLiveViews(); }
});
faceBoxToggle.addEventListener('change', e => { isFaceBoxEnabled = e.target.checked; if (isFaceBoxEnabled) activateDetectionForFeature('Face Box'); else refreshLiveViews(); });
eyeTrackToggle.addEventListener('change', e => {
    isEyeTrackingEnabled = e.target.checked;
    if (isEyeTrackingEnabled) activateDetectionForFeature('Eye Tracking'); else { eyeTrail = []; refreshLiveViews(); }
});
moodTrackToggle.addEventListener('change', e => { isMoodTrackingEnabled = e.target.checked; if (isMoodTrackingEnabled) activateDetectionForFeature('Mood & Smile'); else refreshLiveViews(); });
ageGenderToggle.addEventListener('change', e => {
    isAgeGenderEnabled = e.target.checked; liveTracks.forEach(t => { t.lastAgeTs = 0; });
    if (isAgeGenderEnabled) activateDetectionForFeature('Age & Gender'); else refreshLiveViews();
});

// 14-mood filter presets + sensitivity
const setMoodFilter = pick => { Object.keys(MOOD_CONFIG).forEach(k => { enabledMoods[k] = Boolean(pick(k, MOOD_CONFIG[k])); }); refreshAfterMoodFilterChange(); };
moodSmileOnlyBtn.addEventListener('click', () => setMoodFilter(k => k === 'happy' || k === 'smirk' || k === 'excited'));
moodBasic7Btn.addEventListener('click', () => setMoodFilter((k, c) => c.core));
moodCuesOnlyBtn.addEventListener('click', () => setMoodFilter((k, c) => !c.core));
moodLieCuesBtn.addEventListener('click', () => setMoodFilter(k => TENSION_MOODS.has(k)));
moodEnableAllBtn.addEventListener('click', () => setMoodFilter(() => true));
moodDisableAllBtn.addEventListener('click', () => setMoodFilter(() => false));
moodInvertBtn.addEventListener('click', () => setMoodFilter(k => !enabledMoods[k]));
moodFloorSlider.addEventListener('input', e => { moodConfidenceFloor = Number(e.target.value) / 100; moodFloorVal.textContent = `${e.target.value}%`; persistStartupDefaultsIfEnabled(); redrawCurrentOverlay(); });
moodEmaSlider.addEventListener('input', e => { moodEmaAlpha = Number(e.target.value) / 100; moodEmaVal.textContent = moodEmaAlpha.toFixed(2); persistStartupDefaultsIfEnabled(); });
moodHoldSlider.addEventListener('input', e => { moodHoldMs = Number(e.target.value); moodHoldVal.textContent = `${moodHoldMs}ms`; persistStartupDefaultsIfEnabled(); });
showVibeOnBoxToggle.addEventListener('change', e => { isShowVibeOnBoxEnabled = e.target.checked; persistStartupDefaultsIfEnabled(); redrawCurrentOverlay(); });
moodSubtleSlider.addEventListener('input', e => {
    moodSubtleBoost = Number(e.target.value) / 100; moodSubtleVal.textContent = `${e.target.value}%`;
    persistStartupDefaultsIfEnabled(); redrawCurrentOverlay(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
    if (lastPhotoAnalysis) drawPhotoOverlay();
});
moodCuesToggle.addEventListener('change', e => {
    isMoodCuesEnabled = e.target.checked;
    if (!isMoodCuesEnabled) liveTracks.forEach(t => { t.geoBase = null; t.geoEma = null; });
    persistStartupDefaultsIfEnabled(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
    showToast(isMoodCuesEnabled ? 'Face-Shape Cues ON — learning the resting face automatically.' : 'Face-Shape Cues OFF (AI mood net only).', 'info');
});
// v22: face mesh ("Precise Mood") and the personal mood memory
meshMoodToggle.addEventListener('change', e => {
    isMeshMoodEnabled = e.target.checked;
    if (isMeshMoodEnabled) { if (meshState === 'failed') meshState = 'off'; ensureFaceMeshLoaded(); }
    else liveTracks.forEach(t => { t.meshEma = null; t.meshModel = null; });
    persistStartupDefaultsIfEnabled(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
    showToast(isMeshMoodEnabled ? 'Precise Mood ON — loading the face mesh (first time needs internet)...' : 'Precise Mood OFF.', 'info');
});
moodMemoryToggle.addEventListener('change', e => {
    isMoodMemoryEnabled = e.target.checked;
    if (!isMoodMemoryEnabled) saveMoodMemorySoon(Date.now(), true);
    persistStartupDefaultsIfEnabled(); redrawCurrentOverlay(); renderEnrolledProfiles();
    showToast(isMoodMemoryEnabled ? `Personal Mood Memory ON — learns the normal face of saved people${isFaceRecogEnabled ? '' : ' (switch Face ID on to use it)'}.` : 'Personal Mood Memory OFF (nothing is learned or used).', 'info');
});
sampleManagerResetMoodBtn.addEventListener('click', safe(async () => {
    const prof = activeSampleManagerName ? enrolledProfiles.find(p => p.nameLower === activeSampleManagerName.toLowerCase()) : null;
    if (!prof) return;
    prof.moodMemory = null; prof.updatedAt = new Date().toISOString();
    liveTracks.forEach(t => { t.meshModel = null; });
    await saveProfiles(); renderEnrolledProfiles();
    showToast(`Mood memory of ${prof.name} cleared. It is learned again by itself.`, 'info');
}));
moodSensitivityResetBtn.addEventListener('click', () => {
    moodConfidenceFloor = 0.25; moodEmaAlpha = 0.38; moodHoldMs = 650; moodSubtleBoost = 0.40;
    syncTogglesFromState(); persistStartupDefaultsIfEnabled(); redrawCurrentOverlay();
    showToast('Mood sensitivity reset to default.', 'info');
});

// Advanced Temporal Vibe + Resting-Face Baseline
advancedVibeToggle.addEventListener('change', e => {
    isAdvancedVibeEnabled = e.target.checked;
    advVibeLiveStrip.classList.toggle('hidden', !isAdvancedVibeEnabled);
    if (!isAdvancedVibeEnabled) liveTracks.forEach(t => { t.vibeWindow = []; t.advVibe = null; });
    persistStartupDefaultsIfEnabled();
    if (isAdvancedVibeEnabled && !isMoodTrackingEnabled) showToast('Advanced Vibe needs Mood & Smile — switch it on to see guesses.', 'info');
    redrawCurrentOverlay(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
});
useRestingBaselineToggle.addEventListener('change', e => {
    isUseRestingBaselineEnabled = e.target.checked;
    persistStartupDefaultsIfEnabled();
    updateRestingBaselineStatusLabel(lastFaces[0] || null);
    if (isUseRestingBaselineEnabled && !sessionRestingBaseline && !enrolledProfiles.some(p => p.restingBaseline)) {
        showToast('No baseline saved yet — click "Calibrate Resting Face (3s)".', 'info');
    }
});
calibrateRestingBtn.addEventListener('click', safe(calibrateRestingFaceBaseline));
clearRestingBaselineBtn.addEventListener('click', safe(async () => {
    const hadSession = Boolean(sessionRestingBaseline);
    sessionRestingBaseline = null;
    let clearedName = '';
    const pf = lastFaces[0];
    if (pf && pf.identity && pf.identity.matched) {
        const prof = enrolledProfiles.find(p => p.nameLower === pf.identity.name.toLowerCase());
        if (prof && prof.restingBaseline) { prof.restingBaseline = null; prof.updatedAt = new Date().toISOString(); await saveProfiles(); clearedName = prof.name; }
    }
    liveTracks.forEach(t => { t.emaScores = null; });
    updateRestingBaselineStatusLabel(lastFaces[0] || null);
    if (activeSampleManagerName) openSampleManager(activeSampleManagerName);
    showToast(clearedName ? `Resting baseline cleared for ${clearedName}.` : (hadSession ? 'Session resting baseline cleared.' : 'No resting baseline to clear.'), 'info');
}));

// Personal Face ID
faceRecogToggle.addEventListener('change', e => {
    isFaceRecogEnabled = e.target.checked;
    if (isFaceRecogEnabled) { setFaceIdDebug('Loading Face ID...', '', 'amber'); activateDetectionForFeature('Face ID'); invalidateTrackIdentities(); }
    else {
        setFaceIdDebug('Face ID Standby', '', 'slate');
        pendingNewFaces = []; closeFacePrompt(); setPickWrongFaceMode(false);
        liveTracks.forEach(t => { t.identity = null; t.votes = []; t.lastDescTs = 0; t.idDist = null; });
        lastFaces.forEach(f => { f.identity = null; });
        refreshLiveViews();
    }
    updateModelStatusBadges('');
});
liveIdEngineSelect.addEventListener('change', e => {
    liveIdEngine = e.target.value === 'accurate_ssd' ? 'accurate_ssd' : 'fast_tiny';
    persistStartupDefaultsIfEnabled(); invalidateTrackIdentities();
    if (isFaceRecogEnabled) activateDetectionForFeature(liveIdEngine === 'accurate_ssd' ? 'SSD Engine' : 'Fast Tiny');
    updateModelStatusBadges('');
});
showMatchDistToggle.addEventListener('change', e => {
    isShowMatchDistEnabled = e.target.checked; persistStartupDefaultsIfEnabled(); redrawCurrentOverlay();
    if (lastPhotoAnalysis) { drawPhotoOverlay(); renderPhotoBreakdownCards(); }
});
faceThresholdSlider.addEventListener('input', e => { faceMatchThreshold = Number(e.target.value) / 100; faceThresholdVal.textContent = faceMatchThreshold.toFixed(2); invalidateTrackIdentities(); rematchPhotoIfLoaded(); });
marginCheckSlider.addEventListener('input', e => { runnerUpMargin = Number(e.target.value) / 100; marginCheckVal.textContent = runnerUpMargin.toFixed(2); invalidateTrackIdentities(); rematchPhotoIfLoaded(); });

recordEnrollBtn.addEventListener('click', safe(handleGuidedRecordEnroll));
addSampleBtn.addEventListener('click', safe(handleLiveSingleSample));
uploadEnrollBtn.addEventListener('click', () => uploadEnrollInput.click());
uploadEnrollInput.addEventListener('change', safe(e => handleUploadEnrollFiles(e.target.files)));
sampleManagerAddBtn.addEventListener('click', safe(() => { if (activeSampleManagerName) enrollNameInput.value = activeSampleManagerName; return handleLiveSingleSample(); }));
sampleManagerCloseBtn.addEventListener('click', () => { activeSampleManagerName = null; sampleManagerPanel.classList.add('hidden'); });
const renameActiveProfile = safe(async () => {
    if (!activeSampleManagerName) return;
    const newName = (sampleManagerRenameInput.value || '').trim();
    if (!newName) { showToast('Enter a valid name.', 'warn'); return; }
    const prof = enrolledProfiles.find(p => p.nameLower === activeSampleManagerName.toLowerCase());
    if (!prof) return;
    // v20: giving a profile the name of another one joins the two (handy when one person was saved twice)
    const target = enrolledProfiles.find(p => p !== prof && p.nameLower === newName.toLowerCase());
    if (target) {
        if (!window.confirm(`"${target.name}" already exists. Join "${prof.name}" into "${target.name}" (same person)?`)) return;
        target.descriptors.push(...prof.descriptors); target.samplesMeta.push(...prof.samplesMeta);
        trimProfileSamples(target);
        if (!target.baselineEAR && prof.baselineEAR) target.baselineEAR = prof.baselineEAR;
        if (!target.restingBaseline && prof.restingBaseline) target.restingBaseline = prof.restingBaseline;
        target.enabled = true; target.updatedAt = new Date().toISOString();
        recomputeProfileDerivedStats(target);
        const joinedName = prof.name;
        enrolledProfiles = enrolledProfiles.filter(p => p !== prof);
        // an earlier "wrong name" correction for this name is no longer wanted
        liveTracks.forEach(t => { if (t.rejectedNames) t.rejectedNames.delete(target.nameLower); });
        pendingNewFaces.forEach(c => c.rejected.delete(target.nameLower));
        activeSampleManagerName = target.name;
        await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
        showToast(`Joined ${joinedName} into ${target.name}.`, 'success');
        return;
    }
    prof.name = newName; prof.nameLower = newName.toLowerCase(); prof.updatedAt = new Date().toISOString();
    activeSampleManagerName = newName;
    await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
    showToast(`Renamed profile to ${newName}!`, 'success');
});
sampleManagerRenameBtn.addEventListener('click', renameActiveProfile);
sampleManagerRenameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); renameActiveProfile(); } });

exportProfilesBtn.addEventListener('click', () => {
    if (!enrolledProfiles.length) { showToast('No profiles to export.', 'warn'); return; }
    const data = enrolledProfiles.map(p => ({
        name: p.name, enabled: p.enabled !== false, colorIdx: p.colorIdx, baselineEAR: p.baselineEAR,
        restingBaseline: p.restingBaseline || null, moodMemory: p.moodMemory || null,      // (mood memory: since v29)
        descriptors: p.descriptors, samplesMeta: p.samplesMeta, updatedAt: p.updatedAt
    }));
    downloadBlob('face-id-profiles.json', new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    showToast(`Exported ${data.length} profile(s).`, 'success');
});
importProfilesBtn.addEventListener('click', () => importProfilesInput.click());
importProfilesInput.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    try {
        const parsed = JSON.parse(await file.text());
        const list = Array.isArray(parsed) ? parsed : ((parsed && Array.isArray(parsed.profiles)) ? parsed.profiles : [parsed]);
        const isVec = d => Array.isArray(d) && d.length === 128 && d.every(n => typeof n === 'number' && Number.isFinite(n));
        const isMoodMemory = m => Boolean(m && typeof m === 'object' && m.v === 1 && m.angles && typeof m.angles === 'object');
        const cleanMeta = m => ({
            quality: String((m && m.quality) || 'Imported').slice(0, 24), pose: String((m && m.pose) || 'Front').slice(0, 16),
            sharpness: (m && typeof m.sharpness === 'number') ? m.sharpness : null, brightness: (m && typeof m.brightness === 'number') ? m.brightness : null,
            thumb: (m && typeof m.thumb === 'string' && m.thumb.startsWith('data:image/')) ? m.thumb : null,
            source: String((m && m.source) || 'import').slice(0, 24), createdAt: String((m && m.createdAt) || new Date().toISOString()).slice(0, 40)
        });
        let count = 0;
        list.forEach(item => {
            const rawName = item && (typeof item.name === 'string' ? item.name : (typeof item.label === 'string' ? item.label : ''));
            if (!rawName || !rawName.trim() || !Array.isArray(item.descriptors)) return;
            const pairs = [];
            item.descriptors.forEach((d, i) => {
                const vec = Array.isArray(d) ? d : ((d && typeof d === 'object') ? Object.values(d) : null);
                if (isVec(vec)) pairs.push({ vec, meta: cleanMeta(Array.isArray(item.samplesMeta) ? item.samplesMeta[i] : null) });
            });
            if (!pairs.length) return;
            const kept = pairs.slice(0, 16), name = rawName.trim().slice(0, 60);
            const existing = enrolledProfiles.find(p => p.name.toLowerCase() === name.toLowerCase());
            if (existing) {
                existing.descriptors = kept.map(p => p.vec);
                existing.samplesMeta = kept.map(p => p.meta);
                existing.enabled = item.enabled !== false;
                if (typeof item.baselineEAR === 'number' && item.baselineEAR >= 0.19 && item.baselineEAR <= 0.42) existing.baselineEAR = item.baselineEAR;
                if (item.restingBaseline && typeof item.restingBaseline === 'object') existing.restingBaseline = item.restingBaseline;
                if (isMoodMemory(item.moodMemory)) existing.moodMemory = item.moodMemory;
                existing.updatedAt = new Date().toISOString();
            } else {
                enrolledProfiles.push(normalizeProfile({
                    name, descriptors: kept.map(p => p.vec), samplesMeta: kept.map(p => p.meta), enabled: item.enabled !== false,
                    colorIdx: enrolledProfiles.length, baselineEAR: item.baselineEAR, restingBaseline: item.restingBaseline,
                    moodMemory: isMoodMemory(item.moodMemory) ? item.moodMemory : null,
                    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString()
                }, enrolledProfiles.length));
            }
            count++;
        });
        if (count > 0) { await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded(); showToast(`Imported ${count} profile(s)!`, 'success'); }
        else showToast('No valid 128-d profiles in JSON.', 'error');
    } catch (_) { showToast('Invalid JSON file.', 'error'); }
    importProfilesInput.value = '';
});
clearProfilesBtn.addEventListener('click', safe(async () => {
    if (!clearConfirmArmed) {
        clearConfirmArmed = true; clearProfilesBtn.textContent = 'Confirm Clear?';
        clearConfirmTimer = setTimeout(() => { clearConfirmArmed = false; clearProfilesBtn.textContent = 'Clear All'; }, 3000);
        return;
    }
    clearTimeout(clearConfirmTimer); clearConfirmArmed = false; clearProfilesBtn.textContent = 'Clear All';
    enrolledProfiles = []; activeSampleManagerName = null; sampleManagerPanel.classList.add('hidden'); pendingNewFaces = []; closeFacePrompt();
    await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
    showToast('All face profiles cleared.', 'info');
}));

multiPersonToggle.addEventListener('change', e => { isMultiPersonUnique = e.target.checked; invalidateTrackIdentities(); rematchPhotoIfLoaded(); });

// v20: fixing a wrong name, and the "same person?" question for look-alikes
faceIdWrongBtn.addEventListener('click', handleWrongNameButton);
cameraStage.addEventListener('click', e => {
    if (!isPickingWrongFace || e.target.closest('button')) return;
    const tr = findTrackAtStagePoint(e.clientX, e.clientY);
    if (!tr) { showToast('Tap right on a face box.', 'warn'); return; }
    setPickWrongFaceMode(false); markTrackAsWrongName(tr);
});
facePromptYesBtn.addEventListener('click', safe(() => answerFacePrompt(true)));
facePromptNoBtn.addEventListener('click', safe(() => answerFacePrompt(false)));
facePromptCloseBtn.addEventListener('click', safe(() => answerFacePrompt(null)));
autoEnrollUnknownToggle.addEventListener('change', e => {
    isAutoEnrollUnknownEnabled = e.target.checked; pendingNewFaces = pendingNewFaces.filter(c => c.forced); closeFacePrompt();
    persistStartupDefaultsIfEnabled();
    showToast(isAutoEnrollUnknownEnabled ? `Auto-Save Unknown ON (saves 6 clear samples)${isFaceRecogEnabled ? '' : ' — switch Face ID on to use it'}` : 'Auto-Save Unknown OFF', 'info');
});
autoImproveProfilesToggle.addEventListener('change', e => {
    isAutoImproveProfilesEnabled = e.target.checked; persistStartupDefaultsIfEnabled();
    showToast(isAutoImproveProfilesEnabled ? 'Growing Profiles ON (learns missing angles & sharper pictures by itself)' : 'Growing Profiles OFF', 'info');
});
showUnknownToggle.addEventListener('change', e => {
    isShowUnknownEnabled = e.target.checked; faceFilterMode = isShowUnknownEnabled ? 'all' : 'selected_only'; faceFilterModeSelect.value = faceFilterMode;
    refreshLiveViews(); if (lastPhotoAnalysis) drawPhotoOverlay();
});
faceFilterModeSelect.addEventListener('change', e => {
    faceFilterMode = e.target.value === 'selected_only' ? 'selected_only' : 'all'; isShowUnknownEnabled = faceFilterMode === 'all'; showUnknownToggle.checked = isShowUnknownEnabled;
    refreshLiveViews(); if (lastPhotoAnalysis) drawPhotoOverlay();
});
maxFacesSelect.addEventListener('change', e => {
    const v = Number(e.target.value);
    isCrowdMode = v === 0;                                         // v28: "Experimental: Everyone (names only)"
    maxFacesLimit = isCrowdMode ? CROWD_MAX_FACES : (v || 6);
    crowdModeHint.classList.toggle('hidden', !isCrowdMode);
    liveTracks = []; activeFaceTracks = []; forceRedetect = true;  // the two ways of working do not share half-followed faces
    if (isCrowdMode) showToast('Experimental mode: names only, checked one face at a time. No mood, no auto save.', 'info');
});
const setAllProfilesEnabled = enabled => safe(async () => {
    enrolledProfiles.forEach(p => { p.enabled = enabled; });
    await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
});
selectAllProfilesBtn.addEventListener('click', setAllProfilesEnabled(true));
selectNoneProfilesBtn.addEventListener('click', setAllProfilesEnabled(false));

// Session data logger
autoLogToggle.addEventListener('change', e => {
    isAutoLogEnabled = e.target.checked; persistStartupDefaultsIfEnabled(); renderLogPreview();
    if (isAutoLogEnabled && !getNeededLiveModels().length) showToast('Auto-Log ON — it records once a detection module is running.', 'info');
});
copySummaryBtn.addEventListener('click', safe(async () => {
    const txt = buildAiSummaryText(); if (!txt) { showToast('No logged samples yet!', 'warn'); return; }
    summaryPreviewBox.value = txt; summaryPreviewBox.classList.remove('hidden');
    const ok = await copyTextToClipboard(txt);
    showToast(ok ? 'Summary copied!' : 'Copy from the box below.', ok ? 'success' : 'warn');
}));
exportCsvBtn.addEventListener('click', () => {
    if (!sessionLogs.length) { showToast('Log is empty!', 'warn'); return; }
    const headers = ['time', 'identity', 'faces', 'mood', 'vibe', 'gaze', 'blinksPerMin', 'stressPct', 'voiceEnergyPct', 'pitchHz', 'age', 'gender'];
    const csv = [headers.join(','), ...sessionLogs.map(r => headers.map(h => escapeCsvField(r[h])).join(','))].join('\n');
    downloadBlob(`camera-session-log-${fileStamp()}.csv`, new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
});
exportJsonBtn.addEventListener('click', () => {
    if (!sessionLogs.length) { showToast('Log is empty!', 'warn'); return; }
    downloadBlob(`camera-session-log-${fileStamp()}.json`, new Blob([JSON.stringify({ summary: buildAiSummaryText(), logs: sessionLogs }, null, 2)], { type: 'application/json' }));
});
clearLogBtn.addEventListener('click', () => { sessionLogs = []; summaryPreviewBox.value = ''; summaryPreviewBox.classList.add('hidden'); renderLogPreview(); });

// Photo Analyzer (including drag & drop and Ctrl+V clipboard paste)
photoBrowseBtn.addEventListener('click', () => photoFileInput.click());
photoFileInput.addEventListener('change', safe(async e => {
    const file = e.target.files && e.target.files[0]; photoFileInput.value = '';
    if (file) await handlePhotoSelected(file);
}));
photoDropZone.addEventListener('dragover', e => { e.preventDefault(); photoDropZone.classList.add('drop-active'); });
photoDropZone.addEventListener('dragleave', () => photoDropZone.classList.remove('drop-active'));
photoDropZone.addEventListener('drop', safe(async e => {
    e.preventDefault(); photoDropZone.classList.remove('drop-active');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) await handlePhotoSelected(file);
}));
photoReanalyzeBtn.addEventListener('click', safe(analyzeUploadedPhoto));
photoCopyReportBtn.addEventListener('click', safe(async () => {
    const txt = buildPhotoReportText(); if (!txt) return;
    const ok = await copyTextToClipboard(txt);
    showToast(ok ? 'Photo report copied!' : 'Could not copy the report.', ok ? 'success' : 'warn');
}));
photoDownloadBtn.addEventListener('click', () => {
    if (!lastPhotoAnalysis) return;
    drawPhotoOverlay();
    photoCanvas.toBlob(blob => { if (blob) downloadBlob(`${currentPhotoFilename}-analyzed.png`, blob); else showToast('Could not create the PNG.', 'error'); }, 'image/png');
});
photoClearBtn.addEventListener('click', clearPhotoAnalyzer);
[photoOvFaceBoxes, photoOvNames, photoOvMoods, photoOvAgeGender, photoOvLandmarks, photoBlurUnknownToggle, photoSpotlightMatchedToggle]
    .forEach(cb => cb.addEventListener('change', () => { if (lastPhotoAnalysis) drawPhotoOverlay(); }));
photoOvFullBody.addEventListener('change', safe(async () => {
    if (!lastPhotoAnalysis) return;
    if (photoOvFullBody.checked && !lastPhotoAnalysis.personsChecked) await analyzeUploadedPhoto(); else drawPhotoOverlay();
}));
photoAutoEnhanceToggle.addEventListener('change', safe(async () => { if (currentPhotoImg) await analyzeUploadedPhoto(); }));
document.addEventListener('paste', e => {
    if (currentTab !== 'tab-photo') return;
    const items = (e.clipboardData && e.clipboardData.items) ? Array.from(e.clipboardData.items) : [];
    const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (file) { e.preventDefault(); showToast('Pasted image from clipboard!', 'info'); safe(handlePhotoSelected)(file); }
});

// Lie detector & polygraph
lieMeterToggle.addEventListener('change', e => {
    isLieMeterEnabled = e.target.checked;
    if (isLieMeterEnabled) activateDetectionForFeature('Lie Meter');
    else { lieStatusLabel.textContent = 'Meter Off'; applyCameraEnhancement(); }
});
micToggleBtn.addEventListener('click', safe(toggleMicrophone));
calibrateBtn.addEventListener('click', safe(async () => {
    if (isCalibrating) return;
    isCalibrating = true; calibrateBtn.disabled = true;
    try {
        const fl = [], pi = [];
        for (let i = 0; i < 15; i++) {
            calibrateBtn.textContent = `Calibrating (${Math.ceil((15 - i) / 5)}s)...`;
            sampleMicrophone();
            if (isMicEnabled) { fl.push(currentMicEnergy); if (currentPitchHz > 0) pi.push(currentPitchHz); }
            await new Promise(r => setTimeout(r, 200));
        }
        if (fl.length) micNoiseFloor = clamp(Math.round(fl.reduce((a, b) => a + b, 0) / fl.length) + 4, 4, 70);
        if (pi.length) pitchBaselineHz = Math.round(pi.reduce((a, b) => a + b, 0) / pi.length);
        blinkBaselinePerMin = blinkTimestamps.length >= 6 ? blinkTimestamps.length : 16;
        gazeShiftTimestamps = []; moodShiftTimestamps = []; smoothedStress = 0;
        showToast('Baseline calibrated!', 'success');
    } finally {
        isCalibrating = false; calibrateBtn.disabled = false; calibrateBtn.textContent = 'Calibrate (3s)';
    }
}));
resetLieBtn.addEventListener('click', () => {
    gazeShiftTimestamps = []; moodShiftTimestamps = []; blinkTimestamps = []; polygraphHistory = []; smoothedStress = 0; cueEvents = [];
    lastGazeDir = 'Center'; lastMoodKeyForShift = '';
    cueTimelineList.innerHTML = '<p class="text-slate-500">Reset.</p>';
    lieScoreText.textContent = '0%'; lieScoreBar.style.width = '0%';
    lieGazeShifts.textContent = '0'; lieBlinksMin.textContent = '0'; lieMoodShifts.textContent = '0';
    questionStatusText.textContent = 'Ready';
    drawPolygraphGraph();
});
askQuestionBtn.addEventListener('click', safe(startQuestionRound));
questionInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); safe(startQuestionRound)(); } });

// Games, AR & themes
arPropSelect.addEventListener('change', e => { arPropMode = e.target.value; if (arPropMode !== 'none') activateDetectionForFeature('AR Props'); else refreshLiveViews(); });
cameraThemeSelect.addEventListener('change', e => { cameraTheme = e.target.value; applyCameraEnhancement(); redrawCurrentOverlay(); });
privacyMaskSelect.addEventListener('change', e => { privacyMaskMode = e.target.value; if (privacyMaskMode !== 'none') activateDetectionForFeature('Privacy Mask'); else refreshLiveViews(); });
laughGameBtn.addEventListener('click', () => {
    if (laughGameActive) { finishLaughGame(true); return; }
    if (!currentStream) { showToast('Start the camera first!', 'warn'); return; }
    laughGameActive = true; laughGameStart = Date.now(); laughGameBtn.textContent = 'Stop';
    laughGameTimer.textContent = '0.0s'; laughGameStatus.textContent = 'Stay straight-faced!';
    activateDetectionForFeature('Try Not to Laugh');
    // Start the clock only once the mood model is really ready
    ensureModels(getNeededLiveModels()).then(() => { if (laughGameActive) laughGameStart = Date.now(); });
});
blinkGameBtn.addEventListener('click', () => {
    if (blinkGameActive) { finishBlinkGame(true); return; }
    if (!currentStream) { showToast('Start the camera first!', 'warn'); return; }
    blinkGameActive = true; blinkGameStart = Date.now(); blinkGameBtn.textContent = 'Stop';
    blinkGameTimer.textContent = '0.0s'; blinkGameStatus.textContent = 'Keep your eyes open!';
    eyesCurrentlyClosed = false;
    activateDetectionForFeature("Don't Blink");
    ensureModels(getNeededLiveModels()).then(() => { if (blinkGameActive) blinkGameStart = Date.now(); });
});
battleToggle.addEventListener('change', e => {
    isBattleEnabled = e.target.checked;
    if (isBattleEnabled) activateDetectionForFeature('Mood Battle');
    else { battleWinnerText.textContent = ''; refreshLiveViews(); }
});
battleResetBtn.addEventListener('click', () => {
    battleScores = { p1: 0, p2: 0 }; lastBattlePointTs = 0;
    battleP1Score.textContent = '0'; battleP2Score.textContent = '0'; battleWinnerText.textContent = '';
});

// Booth & boost
autoSmileToggle.addEventListener('change', e => { isAutoSmileEnabled = e.target.checked; if (isAutoSmileEnabled) activateDetectionForFeature('Auto-Smile Booth'); else applyCameraEnhancement(); });
drowsyAlarmToggle.addEventListener('change', e => {
    isDrowsyAlarmEnabled = e.target.checked; eyesCurrentlyClosed = false; eyesClosedSince = 0;
    drowsyStatusText.textContent = isDrowsyAlarmEnabled ? 'Monitoring eyes & yawns...' : 'Alarm off';
    drowsyStatusText.className = 'text-xs text-slate-400';
    if (isDrowsyAlarmEnabled) { ensureAudioCtx(); activateDetectionForFeature('Drowsiness Alarm'); }
});
drowsyHoldSlider.addEventListener('input', e => { drowsyHoldSeconds = Number(e.target.value) / 10; drowsyHoldVal.textContent = `${drowsyHoldSeconds.toFixed(1)}s`; });
resetMoodSummaryBtn.addEventListener('click', () => { moodDurationMs = {}; renderMoodSummaryChart(true); });

turboModeToggle.addEventListener('change', e => { isTurboMode = e.target.checked; persistStartupDefaultsIfEnabled(); });
faceRoiBoostToggle.addEventListener('change', e => { isFaceRoiBoostEnabled = e.target.checked; persistStartupDefaultsIfEnabled(); });
enhanceToggle.addEventListener('change', e => { isEnhanceEnabled = e.target.checked; applyCameraEnhancement(); });
brightnessSlider.addEventListener('input', e => { enhanceBrightness = Number(e.target.value); applyCameraEnhancement(); });
contrastSlider.addEventListener('input', e => { enhanceContrast = Number(e.target.value); applyCameraEnhancement(); });
saturationSlider.addEventListener('input', e => { enhanceSaturation = Number(e.target.value); applyCameraEnhancement(); });
const setEnhancePreset = (b, c, s, enable) => {
    enhanceBrightness = b; enhanceContrast = c; enhanceSaturation = s;
    brightnessSlider.value = String(b); contrastSlider.value = String(c); saturationSlider.value = String(s);
    if (enable) { isEnhanceEnabled = true; enhanceToggle.checked = true; }
    applyCameraEnhancement();
};
presetBacklightBtn.addEventListener('click', () => setEnhancePreset(140, 128, 118, true));
presetLowLightBtn.addEventListener('click', () => setEnhancePreset(155, 120, 115, true));
presetResetBtn.addEventListener('click', () => setEnhancePreset(100, 100, 100, false));

window.addEventListener('resize', () => { syncCanvasSizes(); redrawCurrentOverlay(); drawPolygraphGraph(); });
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => { populateCameraList(); });
}
window.addEventListener('beforeunload', () => {
    try { if (currentStream) currentStream.getTracks().forEach(t => t.stop()); } catch (_) {}
    try { if (micStream) micStream.getTracks().forEach(t => t.stop()); } catch (_) {}
});
