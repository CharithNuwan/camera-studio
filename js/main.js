// Camera Studio - main.js
// Start-up: runs once when the page opens
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 21. FAST ZERO-MODEL INITIALIZATION
// =========================================================================
(async function initStudio() {
    if (!Number.isFinite(laughGameBestScore)) laughGameBestScore = 0;
    if (!Number.isFinite(blinkGameBestScore)) blinkGameBestScore = 0;
    laughGameBest.textContent = `${laughGameBestScore.toFixed(1)}s`;
    blinkGameBest.textContent = `${blinkGameBestScore.toFixed(1)}s`;
    loadStartupDefaults();
    loadFrameLayout();
    applyStageLayout(false);
    if (isPhoneLike) flipCameraBtn.classList.remove('hidden');
    renderMoodToggleGrid();
    syncTogglesFromState();
    applyCameraEnhancement();
    setPhotoButtonsEnabled(false, false);
    renderLogPreview();
    updateModelStatusBadges('');
    updateDetectionUI([], [], []);
    try { await loadProfiles(); } catch (err) { console.warn('Could not load face profiles:', err); }
    renderEnrolledProfiles();
    cloudInit();
    updateRestingBaselineStatusLabel(null);
    applyStageLayout(false);
    drawPolygraphGraph();
    populateCameraList();
})().catch(err => {
    console.error('Studio failed to start:', err);
    showError('Startup Error', (err && err.message) || 'The studio could not start. Reload the page.');
});
