// Camera Studio - settings.js
// Picture enhancement, quick presets, saved startup defaults
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 10. ENHANCEMENT, PRESETS & STARTUP DEFAULTS
// =========================================================================
function buildEnhanceFilterString() {
    return isEnhanceEnabled ? `brightness(${enhanceBrightness}%) contrast(${enhanceContrast}%) saturate(${enhanceSaturation}%)` : 'none';
}
function buildVideoCssFilter() {
    const parts = [];
    if (isEnhanceEnabled) parts.push(`brightness(${enhanceBrightness}%)`, `contrast(${enhanceContrast}%)`, `saturate(${enhanceSaturation}%)`);
    if (cameraTheme === 'matrix') parts.push('sepia(100%)', 'hue-rotate(70deg)', 'saturate(260%)', 'contrast(1.2)');
    else if (cameraTheme === 'thermal') parts.push('contrast(1.45)', 'saturate(240%)', 'hue-rotate(195deg)');
    else if (cameraTheme === 'comic') parts.push('contrast(1.8)', 'saturate(1.4)');
    else if (cameraTheme === 'cyber') parts.push('contrast(1.2)', 'saturate(1.3)', 'hue-rotate(-10deg)');
    return parts.length ? parts.join(' ') : 'none';
}

function applyCameraEnhancement() {
    videoEl.style.filter = buildVideoCssFilter();
    videoEl.classList.toggle('video-mirrored', isMirrored);
    mirrorBtn.textContent = isMirrored ? 'Mirror: ON' : 'Mirror: OFF';
    brightnessVal.textContent = `${enhanceBrightness}%`;
    contrastVal.textContent = `${enhanceContrast}%`;
    saturationVal.textContent = `${enhanceSaturation}%`;
    moodFilterPanel.classList.toggle('opacity-60', !isMoodTrackingEnabled);
    showUnknownToggle.disabled = !isFaceRecogEnabled;
    showUnknownToggleWrap.classList.toggle('opacity-50', !isFaceRecogEnabled);
    persistStartupDefaultsIfEnabled();
}

function syncTogglesFromState() {
    fullBodyToggle.checked = isFullBodyEnabled;
    faceBoxToggle.checked = isFaceBoxEnabled;
    eyeTrackToggle.checked = isEyeTrackingEnabled;
    moodTrackToggle.checked = isMoodTrackingEnabled;
    ageGenderToggle.checked = isAgeGenderEnabled;
    faceRecogToggle.checked = isFaceRecogEnabled;
    autoEnrollUnknownToggle.checked = isAutoEnrollUnknownEnabled;
    autoImproveProfilesToggle.checked = isAutoImproveProfilesEnabled;
    liveIdEngineSelect.value = liveIdEngine;
    showMatchDistToggle.checked = isShowMatchDistEnabled;
    autoLogToggle.checked = isAutoLogEnabled;
    lieMeterToggle.checked = isLieMeterEnabled;
    enhanceToggle.checked = isEnhanceEnabled;
    turboModeToggle.checked = isTurboMode;
    faceRoiBoostToggle.checked = isFaceRoiBoostEnabled;
    speedProfileSelect.value = speedProfile;
    saveStartupToggle.checked = saveStartupEnabled;
    moodFloorSlider.value = String(Math.round(moodConfidenceFloor * 100)); moodFloorVal.textContent = `${Math.round(moodConfidenceFloor * 100)}%`;
    moodEmaSlider.value = String(Math.round(moodEmaAlpha * 100)); moodEmaVal.textContent = moodEmaAlpha.toFixed(2);
    moodHoldSlider.value = String(moodHoldMs); moodHoldVal.textContent = `${moodHoldMs}ms`;
    moodSubtleSlider.value = String(Math.round(moodSubtleBoost * 100)); moodSubtleVal.textContent = `${Math.round(moodSubtleBoost * 100)}%`;
    moodCuesToggle.checked = isMoodCuesEnabled;
    meshMoodToggle.checked = isMeshMoodEnabled; moodMemoryToggle.checked = isMoodMemoryEnabled;
    showVibeOnBoxToggle.checked = isShowVibeOnBoxEnabled;
    advancedVibeToggle.checked = isAdvancedVibeEnabled;
    useRestingBaselineToggle.checked = isUseRestingBaselineEnabled;
    advVibeLiveStrip.classList.toggle('hidden', !isAdvancedVibeEnabled);
    updateRestingBaselineStatusLabel();
}

function persistStartupDefaultsIfEnabled() {
    if (!saveStartupEnabled) return;
    try {
        const json = JSON.stringify({
            isFullBodyEnabled, isFaceBoxEnabled, isEyeTrackingEnabled, isMoodTrackingEnabled,
            isAgeGenderEnabled, isFaceRecogEnabled, isAutoEnrollUnknownEnabled, isAutoImproveProfilesEnabled,
            liveIdEngine, isShowMatchDistEnabled, isAutoLogEnabled, isLieMeterEnabled,
            isEnhanceEnabled, isTurboMode, isFaceRoiBoostEnabled, speedProfile,
            moodConfidenceFloor, moodEmaAlpha, moodHoldMs, moodSubtleBoost, isMoodCuesEnabled, isShowVibeOnBoxEnabled,
            isAdvancedVibeEnabled, isUseRestingBaselineEnabled, angleProfileV21: true, isMeshMoodEnabled, isMoodMemoryEnabled, saveStartupEnabled: true
        });
        if (localStorage.getItem(STORAGE_KEYS.STARTUP_DEFAULTS) === json) return;
        localStorage.setItem(STORAGE_KEYS.STARTUP_DEFAULTS, json);
        cloudNoteSettingsChange();      // js/cloud.js: when signed in, the settings follow the login
    } catch (_) {}
}

function loadStartupDefaults() {
    try {
        const cfg = JSON.parse(localStorage.getItem(STORAGE_KEYS.STARTUP_DEFAULTS) || 'null');
        if (!cfg || !cfg.saveStartupEnabled) return;
        saveStartupEnabled = true;
        isFullBodyEnabled = Boolean(cfg.isFullBodyEnabled); isFaceBoxEnabled = Boolean(cfg.isFaceBoxEnabled);
        isEyeTrackingEnabled = Boolean(cfg.isEyeTrackingEnabled); isMoodTrackingEnabled = Boolean(cfg.isMoodTrackingEnabled);
        isAgeGenderEnabled = Boolean(cfg.isAgeGenderEnabled); isFaceRecogEnabled = Boolean(cfg.isFaceRecogEnabled);
        isAutoEnrollUnknownEnabled = Boolean(cfg.isAutoEnrollUnknownEnabled);
        // (settings saved before v21 had this off by default: growing profiles start switched on once)
        isAutoImproveProfilesEnabled = cfg.angleProfileV21 ? Boolean(cfg.isAutoImproveProfilesEnabled) : true;
        if (cfg.liveIdEngine === 'accurate_ssd' || cfg.liveIdEngine === 'fast_tiny') liveIdEngine = cfg.liveIdEngine;
        if (typeof cfg.isShowMatchDistEnabled === 'boolean') isShowMatchDistEnabled = cfg.isShowMatchDistEnabled;
        isAutoLogEnabled = Boolean(cfg.isAutoLogEnabled); isLieMeterEnabled = Boolean(cfg.isLieMeterEnabled);
        isEnhanceEnabled = Boolean(cfg.isEnhanceEnabled); isTurboMode = cfg.isTurboMode !== false;
        isFaceRoiBoostEnabled = cfg.isFaceRoiBoostEnabled !== false;
        if (cfg.speedProfile && SPEED_PROFILES[cfg.speedProfile]) speedProfile = cfg.speedProfile;
        if (typeof cfg.moodConfidenceFloor === 'number') moodConfidenceFloor = clamp(cfg.moodConfidenceFloor, 0.15, 0.75);
        if (typeof cfg.moodEmaAlpha === 'number') moodEmaAlpha = clamp(cfg.moodEmaAlpha, 0.1, 1.0);
        if (typeof cfg.moodHoldMs === 'number') moodHoldMs = clamp(cfg.moodHoldMs, 0, 1200);
        if (typeof cfg.moodSubtleBoost === 'number') moodSubtleBoost = clamp(cfg.moodSubtleBoost, 0, 1);
        if (typeof cfg.isMoodCuesEnabled === 'boolean') isMoodCuesEnabled = cfg.isMoodCuesEnabled;
        isMeshMoodEnabled = Boolean(cfg.isMeshMoodEnabled); isMoodMemoryEnabled = Boolean(cfg.isMoodMemoryEnabled);
        if (typeof cfg.isShowVibeOnBoxEnabled === 'boolean') isShowVibeOnBoxEnabled = cfg.isShowVibeOnBoxEnabled;
        if (typeof cfg.isAdvancedVibeEnabled === 'boolean') isAdvancedVibeEnabled = cfg.isAdvancedVibeEnabled;
        if (typeof cfg.isUseRestingBaselineEnabled === 'boolean') isUseRestingBaselineEnabled = cfg.isUseRestingBaselineEnabled;
    } catch (_) {}
}

function applyPreset(presetName) {
    if (presetName === 'all_off') {
        isFullBodyEnabled = false; isFaceBoxEnabled = false; isEyeTrackingEnabled = false; isMoodTrackingEnabled = false;
        isAgeGenderEnabled = false; isFaceRecogEnabled = false; isAutoLogEnabled = false; isLieMeterEnabled = false;
        isAdvancedVibeEnabled = false; isUseRestingBaselineEnabled = false;
        arPropMode = 'none'; arPropSelect.value = 'none'; cameraTheme = 'normal'; cameraThemeSelect.value = 'normal';
        privacyMaskMode = 'none'; privacyMaskSelect.value = 'none';
        setDetectionEnabled(false); setFaceIdDebug('Face ID Standby', '', 'slate');
    } else if (presetName === 'face_id') {
        isFullBodyEnabled = false; isFaceBoxEnabled = true; isEyeTrackingEnabled = false; isMoodTrackingEnabled = false;
        isAgeGenderEnabled = false; isFaceRecogEnabled = true; isLieMeterEnabled = false;
        activateDetectionForFeature('Face ID Fast');
    } else if (presetName === 'mood_eyes') {
        isFullBodyEnabled = false; isFaceBoxEnabled = true; isEyeTrackingEnabled = true; isMoodTrackingEnabled = true;
        isAgeGenderEnabled = false; isFaceRecogEnabled = false; isLieMeterEnabled = false;
        activateDetectionForFeature('Mood & Eyes');
    } else if (presetName === 'party') {
        isFullBodyEnabled = true; isFaceBoxEnabled = true; isEyeTrackingEnabled = true; isMoodTrackingEnabled = true;
        isAgeGenderEnabled = true; isFaceRecogEnabled = true; isLieMeterEnabled = true;
        activateDetectionForFeature('Party / Studio');
    }
    syncTogglesFromState(); applyCameraEnhancement();
}

function renderMoodToggleGrid() {
    moodToggleGrid.innerHTML = '';
    let enabledCnt = 0;
    Object.entries(MOOD_CONFIG).forEach(([key, cfg]) => {
        const active = Boolean(enabledMoods[key]);
        if (active) enabledCnt++;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `relative overflow-hidden flex flex-col gap-1 px-2.5 py-2 rounded-xl border text-left transition cursor-pointer ${
                        active
                            ? (cfg.core ? 'bg-amber-500/15 border-amber-400/50 text-amber-100' : 'bg-violet-500/15 border-violet-400/50 text-violet-100')
                            : 'bg-slate-900/60 border-slate-800 text-slate-500'
                    }`;
        btn.innerHTML = `
                        <div class="flex items-center justify-between gap-1 w-full text-[11px] font-semibold">
                            <span class="truncate">${cfg.emoji} ${cfg.label}</span>
                            <span class="mood-pct text-[10px] font-mono text-slate-400">0%</span>
                        </div>
                        <div class="w-full h-1 rounded-full bg-slate-950 overflow-hidden">
                            <div class="mood-bar h-full rounded-full transition-all duration-150" style="width:0%;background:${cfg.bg};"></div>
                        </div>`;
        btn.addEventListener('click', () => {
            enabledMoods[key] = !enabledMoods[key];
            renderMoodToggleGrid(); redrawCurrentOverlay();
            updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
            if (lastPhotoAnalysis) drawPhotoOverlay();
        });
        moodPillRefs[key] = { btn, pct: btn.querySelector('.mood-pct'), bar: btn.querySelector('.mood-bar') };
        moodToggleGrid.appendChild(btn);
    });
    moodActiveCountBadge.textContent = `${enabledCnt} / ${Object.keys(MOOD_CONFIG).length} active`;
}

function updateLiveMoodPillBars(scores, winnerKey) {
    Object.keys(MOOD_CONFIG).forEach(k => {
        const ref = moodPillRefs[k]; if (!ref) return;
        const pct = scores ? Math.min(99, Math.round((scores[k] || 0) * 100)) : 0;
        if (ref.lastPct !== pct) { ref.lastPct = pct; ref.pct.textContent = `${pct}%`; ref.bar.style.width = `${pct}%`; }
        ref.btn.classList.toggle('ring-2', k === winnerKey && enabledMoods[k]);
        ref.btn.classList.toggle('ring-amber-400', k === winnerKey && enabledMoods[k]);
    });
}
