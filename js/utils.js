// Camera Studio - utils.js
// Small helpers: clamp, toasts, error box, sounds, drawing helpers
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 4. UTILITIES
// =========================================================================
function clamp(val, min, max) { return Math.max(min, Math.min(max, val)); }

function showToast(message, type = 'info') {
    const palette = {
        info: 'bg-slate-900/95 border-indigo-500/45 text-indigo-100',
        success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100',
        warn: 'bg-amber-950/95 border-amber-500/50 text-amber-100',
        error: 'bg-rose-950/95 border-rose-500/50 text-rose-100'
    };
    const div = document.createElement('div');
    div.className = `pointer-events-auto rounded-xl border px-3.5 py-2.5 text-xs font-semibold shadow-2xl backdrop-blur-md transition-all duration-300 opacity-0 translate-y-1 ${palette[type] || palette.info}`;
    div.textContent = message;
    toastContainer.appendChild(div);
    requestAnimationFrame(() => div.classList.remove('opacity-0', 'translate-y-1'));
    setTimeout(() => { div.classList.add('opacity-0', 'translate-y-1'); setTimeout(() => div.remove(), 300); }, 3000);
}

function showError(title, msg) {
    errorTitle.textContent = title;
    errorMessage.textContent = msg;
    errorBox.classList.remove('hidden');
}
function hideError() { errorBox.classList.add('hidden'); }

function setFaceIdDebug(text, hint = '', tone = 'cyan') {
    const map = {
        cyan: 'font-mono text-cyan-300 font-semibold',
        emerald: 'font-mono text-emerald-300 font-semibold',
        amber: 'font-mono text-amber-300 font-semibold',
        rose: 'font-mono text-rose-300 font-semibold',
        slate: 'font-mono text-slate-400 font-semibold'
    };
    faceIdDebugText.textContent = text;
    faceIdDebugText.className = map[tone] || map.cyan;
    faceIdDebugHint.textContent = hint;
}

function setEnrollProgress(visible, text = '', pct = 0) {
    enrollStatusBar.classList.toggle('hidden', !visible);
    if (visible) {
        enrollStatusText.textContent = text;
        enrollStatusFill.style.width = `${clamp(pct, 0, 100)}%`;
    }
}

function switchTab(tabId) {
    currentTab = tabId;
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== tabId));
    document.querySelectorAll('.studio-tab-btn').forEach(btn => {
        const active = btn.dataset.tab === tabId;
        btn.className = active
            ? 'studio-tab-btn py-2.5 px-3 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow cursor-pointer transition'
            : 'studio-tab-btn py-2.5 px-3 rounded-xl text-xs font-semibold text-slate-400 hover:text-white cursor-pointer transition';
    });
    if (tabId === 'tab-lie') drawPolygraphGraph();
    if (tabId === 'tab-photo' && lastPhotoAnalysis) drawPhotoOverlay();
    mobileOnTabChange(tabId);      // js/mobile.js: keeps the phone's bottom bar in step
    wideOnTabChange(tabId);        // js/wide.js: the Photo Analyzer gets more room on a wide screen
}

function ensureAudioCtx() {
    if (!audioCtx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (Ctor) audioCtx = new Ctor();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
}

function playTone(freq, dur = 0.16, type = 'sine', vol = 0.12) {
    try {
        const ctx = ensureAudioCtx(); if (!ctx) return;
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = type; osc.frequency.setValueAtTime(freq, ctx.currentTime);
        gain.gain.setValueAtTime(vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(); osc.stop(ctx.currentTime + dur);
    } catch (_) {}
}
function playPersonAlertChime() {
    if (!isSoundAlertEnabled) return;
    const now = Date.now(); if (now - lastAlertTimestamp < 4000) return;
    lastAlertTimestamp = now;
    playTone(660, 0.12, 'sine', 0.1);
    setTimeout(() => playTone(880, 0.18, 'sine', 0.1), 110);
}
function playBuzzer() { playTone(190, 0.25, 'sawtooth', 0.12); setTimeout(() => playTone(145, 0.3, 'sawtooth', 0.12), 180); }
function playDrowsyChime() { playTone(520, 0.18, 'triangle', 0.14); setTimeout(() => playTone(740, 0.22, 'triangle', 0.14), 170); setTimeout(() => playTone(980, 0.28, 'triangle', 0.14), 340); }

function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
}

async function copyTextToClipboard(text) {
    try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy'); document.body.removeChild(ta);
        if (ok) return true;
    } catch (_) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
        try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
    }
    return false;
}

function escapeCsvField(v) {
    const s = String(v ?? '');
    return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
}
