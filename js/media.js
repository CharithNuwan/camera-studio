// Camera Studio - media.js
// Snapshot, video recording and the preview window
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 19. SNAPSHOT, VIDEO RECORDING & MEDIA PREVIEW MODAL
// =========================================================================
function openMediaModal(kind, url, filename, title, meta) {
    const isVideo = kind === 'video';
    mediaModalTitle.textContent = title;
    mediaModalMeta.textContent = meta;
    snapshotImg.classList.toggle('hidden', isVideo);
    recordedVideoEl.classList.toggle('hidden', !isVideo);
    if (isVideo) { recordedVideoEl.src = url; }
    else { try { recordedVideoEl.pause(); } catch (_) {} snapshotImg.src = url; }
    mediaDownloadLink.href = url; mediaDownloadLink.download = filename;
    mediaModal.classList.remove('hidden');
}
function closeMediaModal() {
    mediaModal.classList.add('hidden');
    try { recordedVideoEl.pause(); } catch (_) {}
}

function takeSnapshot() {
    if (!currentStream || videoEl.readyState < 2) { showToast('Start the camera first!', 'warn'); return false; }
    const w = videoEl.videoWidth || 640, h = videoEl.videoHeight || 480;
    const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
    let dataUrl = '';
    try {
        renderCompositeFrame(cap.getContext('2d'), w, h);
        dataUrl = cap.toDataURL('image/png');
    } catch (err) { showToast('Could not capture the snapshot.', 'error'); return false; }
    shutterFlash.classList.remove('hidden'); setTimeout(() => shutterFlash.classList.add('hidden'), 130);
    playTone(1200, 0.06, 'sine', 0.08);
    openMediaModal('image', dataUrl, `camera-snapshot-${fileStamp()}.png`, 'Snapshot', `${w}×${h} PNG • Captured at ${new Date().toLocaleTimeString()}`);
    return true;
}

function startRecording() {
    if (!currentStream || typeof MediaRecorder === 'undefined' || !recordCanvas.captureStream) {
        showToast('Video recording is not supported in this browser.', 'error'); return;
    }
    try {
        const rw = videoEl.videoWidth || 640, rh = videoEl.videoHeight || 480;
        recordCanvas.width = rw; recordCanvas.height = rh;
        renderCompositeFrame(recordCtx, rw, rh);
        const tracks = [...recordCanvas.captureStream(24).getVideoTracks()];
        if (isMicEnabled && micStream && micStream.getAudioTracks().length) {
            recordedAudioTrack = micStream.getAudioTracks()[0].clone();
            tracks.push(recordedAudioTrack);
        }
        const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(m => MediaRecorder.isTypeSupported(m)) || '';
        const rec = mimeType ? new MediaRecorder(new MediaStream(tracks), { mimeType }) : new MediaRecorder(new MediaStream(tracks));
        const chunks = [];
        mediaRecorder = rec; recordedChunks = chunks;
        rec.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
        rec.onstop = () => {
            if (recordedAudioTrack) { recordedAudioTrack.stop(); recordedAudioTrack = null; }
            tracks.forEach(t => { try { t.stop(); } catch (_) {} });
            if (!chunks.length) { showToast('Recording was empty.', 'warn'); return; }
            const type = rec.mimeType || mimeType || 'video/webm';
            const blob = new Blob(chunks, { type });
            if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
            recordedVideoUrl = URL.createObjectURL(blob);
            openMediaModal('video', recordedVideoUrl, `camera-clip-${fileStamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, 'Recorded Clip',
                `${(blob.size / (1024 * 1024)).toFixed(2)} MB • Recorded at ${new Date().toLocaleTimeString()}`);
        };
        rec.start(250);
        isRecording = true; recordStartTs = Date.now();
        recordBtn.textContent = '■ Stop 00:00';
        recordTimerInterval = setInterval(() => {
            const s = Math.floor((Date.now() - recordStartTs) / 1000);
            recordBtn.textContent = `■ Stop ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        }, 500);
    } catch (err) {
        console.warn('Recording failed:', err);
        if (recordedAudioTrack) { recordedAudioTrack.stop(); recordedAudioTrack = null; }
        showToast('Could not start video recording.', 'error');
    }
}

function stopRecording() {
    if (!isRecording) return;
    isRecording = false;
    if (recordTimerInterval) { clearInterval(recordTimerInterval); recordTimerInterval = null; }
    recordBtn.textContent = '● Record';
    try { if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop(); } catch (_) {}
}
