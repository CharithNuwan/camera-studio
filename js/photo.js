// Camera Studio - photo.js
// Photo Analyzer tab
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 18. SINGLE PHOTO ANALYZER (LAZY-LOADED, HIGH ACCURACY + QUICK ENROLL)
// =========================================================================
function loadImageFromFile(file) {
    return new Promise(resolve => {
        const url = URL.createObjectURL(file), img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
        img.src = url;
    });
}

function setPhotoButtonsEnabled(hasPhoto, hasAnalysis) {
    photoReanalyzeBtn.disabled = !hasPhoto;
    photoClearBtn.disabled = !hasPhoto;
    photoDownloadBtn.disabled = !hasAnalysis;
    photoCopyReportBtn.disabled = !hasAnalysis;
}

async function handlePhotoSelected(file) {
    if (!file || !file.type || !file.type.startsWith('image/')) { showToast('Please choose a valid image file.', 'warn'); return; }
    const img = await loadImageFromFile(file);
    if (!img || !img.naturalWidth) { showToast('Could not read the image.', 'error'); return; }
    currentPhotoImg = img;
    currentPhotoFilename = (file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
    highlightedPhotoFaceIdx = -1;
    photoEmptyState.classList.add('hidden');
    photoCanvasWrap.classList.remove('hidden');
    await analyzeUploadedPhoto();
}

async function analyzeUploadedPhoto() {
    if (!currentPhotoImg) return;
    const token = ++photoAnalysisToken, img = currentPhotoImg;
    lastPhotoAnalysis = null;
    setPhotoButtonsEnabled(true, false);
    photoStatusText.textContent = 'Analyzing locally (lazy-loading accurate SSD + 68pt models)...';
    photoPeopleGrid.innerHTML = '';
    photoSummaryMeta.textContent = 'Analyzing...';
    photoGroupSummaryBar.classList.add('hidden');

    const sc = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const pw = Math.max(1, Math.round(img.naturalWidth * sc)), ph = Math.max(1, Math.round(img.naturalHeight * sc));
    const base = document.createElement('canvas'); base.width = pw; base.height = ph;
    const bctx = base.getContext('2d', { willReadFrequently: true });
    bctx.drawImage(img, 0, 0, pw, ph);

    // Optional Auto-Enhance for dark photos (helps detection and the saved PNG)
    let enhanced = false;
    if (photoAutoEnhanceToggle.checked) {
        const overall = computeCropSharpnessAndBrightness(base, 0, 0, pw, ph);
        if (overall.brightness < 95) {
            const boost = clamp(Math.round((128 / Math.max(25, overall.brightness)) * 100), 115, 210);
            bctx.filter = `brightness(${boost}%) contrast(112%) saturate(106%)`;
            bctx.drawImage(img, 0, 0, pw, ph); bctx.filter = 'none';
            enhanced = true;
        }
    }
    photoCanvas.width = pw; photoCanvas.height = ph;
    photoCtx.drawImage(base, 0, 0);

    try {
        const needed = ['ssdFace', 'fullLandmark', 'expression', 'recognition', 'ageGender'];
        if (photoOvFullBody.checked) needed.push('coco');
        await ensureModels(needed);
        if (token !== photoAnalysisToken) return;

        let personPreds = [], personsChecked = false;
        if (photoOvFullBody.checked && modelLoaded.coco && cocoModel) {
            try { personPreds = (await cocoModel.detect(base, 20, 0.35)).filter(p => p.class === 'person' && p.score >= 0.35); personsChecked = true; } catch (_) {}
        }

        let rawFaces = [];
        if (modelLoaded.ssdFace && modelLoaded.fullLandmark) {
            let chain = faceapi.detectAllFaces(base, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 40 })).withFaceLandmarks(false);
            if (modelLoaded.expression) chain = chain.withFaceExpressions();
            if (modelLoaded.ageGender) chain = chain.withAgeAndGender();
            if (modelLoaded.recognition) chain = chain.withFaceDescriptors();
            rawFaces = await chain;
        } else if (await ensureModels(['tinyFace', 'tinyLandmark'])) {
            let chain = faceapi.detectAllFaces(base, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.25 })).withFaceLandmarks(true);
            if (modelLoaded.expression) chain = chain.withFaceExpressions();
            if (modelLoaded.ageGender) chain = chain.withAgeAndGender();
            if (modelLoaded.recognition) chain = chain.withFaceDescriptors();
            rawFaces = await chain;
        } else {
            photoStatusText.textContent = 'Could not load the AI models. Check your internet connection and click Re-Analyze.';
            photoSummaryMeta.textContent = '--';
            return;
        }
        if (token !== photoAnalysisToken) return;

        rawFaces = (rawFaces || []).slice().sort((a, b) => a.detection.box.x - b.detection.box.x);
        const descs = rawFaces.map(f => f.descriptor ? Array.from(f.descriptor) : null);
        const ids = assignIdentitiesToDescriptors(descs);

        lastPhotoAnalysis = {
            base, width: pw, height: ph, enhanced, personPreds, personsChecked,
            faces: rawFaces.map((rf, i) => {
                const b = rf.detection.box, box = { x: b.x, y: b.y, width: b.width, height: b.height };
                const stats = computeCropSharpnessAndBrightness(base, box.x, box.y, box.width, box.height);
                const { yaw, pose } = getYawPitchPose(rf.landmarks);
                return {
                    box, score: rf.detection.score || 0,
                    landmarks: rf.landmarks || null, metrics: rf.landmarks ? computeEyeMetrics(rf.landmarks) : null,
                    expressions: rf.expressions ? { ...rf.expressions } : null,
                    descriptor: descs[i], identity: ids[i] || makeUnknownIdentity(),
                    age: rf.age || null, gender: rf.gender || null, stats, pose,
                    quality: classifySampleQuality(stats, yaw),
                    thumb: makeFaceThumbnail(base, box, pw, ph, 96)
                };
            })
        };
        setPhotoButtonsEnabled(true, true);
        drawPhotoOverlay();
        renderPhotoBreakdownCards();
        const n = lastPhotoAnalysis.faces.length;
        photoStatusText.textContent = n
            ? `Done! Detected ${n} face(s)${enhanced ? ' (dark photo auto-enhanced)' : ''}. Click any card to highlight or enroll for live detection.`
            : `No faces found${enhanced ? ' (even after auto-enhance)' : ''}. Try a clearer or closer photo.`;
    } catch (err) {
        if (token !== photoAnalysisToken) return;
        console.warn('Photo analysis failed:', err);
        photoStatusText.textContent = `Analysis failed: ${(err && err.message) || 'unknown error'}`;
        photoSummaryMeta.textContent = '--';
    }
}

function rematchPhotoIfLoaded() {
    if (!lastPhotoAnalysis || !lastPhotoAnalysis.faces.length) return;
    const ids = assignIdentitiesToDescriptors(lastPhotoAnalysis.faces.map(f => f.descriptor));
    lastPhotoAnalysis.faces.forEach((f, i) => { f.identity = ids[i] || makeUnknownIdentity(); });
    drawPhotoOverlay();
    renderPhotoBreakdownCards();
}

function getPhotoFaceMood(f) {
    return getMoodSummary(f.expressions, f.metrics, 0.205, true) || getTopMoods(f.expressions, f.metrics, 1, true)[0] || null;
}

function drawPhotoFaceBlur(ctx, base, box) {
    const padX = box.width * 0.12, padY = box.height * 0.12;
    const x = clamp(box.x - padX, 0, base.width - 2), y = clamp(box.y - padY, 0, base.height - 2);
    const w = clamp(box.width + padX * 2, 2, base.width - x), h = clamp(box.height + padY * 2, 2, base.height - y);
    const mw = 9, mh = Math.max(5, Math.min(18, Math.round(mw * (h / w))));
    maskCanvas.width = mw; maskCanvas.height = mh;
    maskCtx.clearRect(0, 0, mw, mh);
    maskCtx.drawImage(base, x, y, w, h, 0, 0, mw, mh);
    ctx.save();
    drawRoundedRectPath(ctx, x, y, w, h, Math.min(w, h) * 0.18); ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(maskCanvas, 0, 0, mw, mh, x, y, w, h);
    ctx.restore();
}

function drawPhotoOverlay() {
    if (!lastPhotoAnalysis) return;
    const { base, width: pw, height: ph, faces, personPreds } = lastPhotoAnalysis;
    if (photoCanvas.width !== pw || photoCanvas.height !== ph) { photoCanvas.width = pw; photoCanvas.height = ph; }
    photoCtx.clearRect(0, 0, pw, ph);
    photoCtx.drawImage(base, 0, 0, pw, ph);
    const lw = Math.max(2, Math.round(Math.max(pw, ph) / 360));
    const fs = Math.max(13, Math.round(Math.max(pw, ph) / 56));
    const hideUnk = (!isShowUnknownEnabled || faceFilterMode === 'selected_only');

    // Privacy: blur every face that is not a matched profile
    if (photoBlurUnknownToggle.checked) faces.forEach(f => { if (!f.identity.matched) drawPhotoFaceBlur(photoCtx, base, f.box); });

    // Spotlight: dim everything except the clicked card's face, or all matched faces
    const spotIdx = [];
    if (highlightedPhotoFaceIdx >= 0 && faces[highlightedPhotoFaceIdx]) spotIdx.push(highlightedPhotoFaceIdx);
    else if (photoSpotlightMatchedToggle.checked) faces.forEach((f, i) => { if (f.identity.matched) spotIdx.push(i); });
    if (spotIdx.length) {
        photoCtx.save();
        photoCtx.fillStyle = 'rgba(2, 6, 23, 0.66)';
        photoCtx.beginPath(); photoCtx.rect(0, 0, pw, ph);
        spotIdx.forEach(i => {
            const b = faces[i].box, cx = b.x + b.width / 2, cy = b.y + b.height / 2, rx = b.width * 0.78, ry = b.height * 0.86;
            photoCtx.moveTo(cx + rx, cy); photoCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        });
        photoCtx.fill('evenodd');
        photoCtx.restore();
    }

    if (photoOvFullBody.checked && personPreds.length) {
        personPreds.forEach(p => {
            photoCtx.strokeStyle = '#10b981'; photoCtx.lineWidth = lw;
            drawRoundedRectPath(photoCtx, p.bbox[0], p.bbox[1], p.bbox[2], p.bbox[3], 10); photoCtx.stroke();
        });
    }

    const drawLabel = (lbl, bg, x, py) => {
        photoCtx.font = `700 ${fs}px Inter, sans-serif`;
        const tw = photoCtx.measureText(lbl).width, pH = fs + 12, px = clamp(x, 4, Math.max(4, pw - tw - 22));
        photoCtx.fillStyle = bg; drawRoundedRectPath(photoCtx, px, py, tw + 18, pH, 7); photoCtx.fill();
        photoCtx.fillStyle = '#fff'; photoCtx.textBaseline = 'middle'; photoCtx.textAlign = 'left';
        photoCtx.fillText(lbl, px + 9, py + pH / 2);
    };

    faces.forEach((f, idx) => {
        const isHighlighted = idx === highlightedPhotoFaceIdx;
        if (hideUnk && !f.identity.matched && !isHighlighted) return;
        const { x, y, width: w, height: h } = f.box, isKnown = f.identity.matched, pH = fs + 12;
        if (photoOvFaceBoxes.checked || isHighlighted) {
            photoCtx.save();
            photoCtx.strokeStyle = isHighlighted ? '#facc15' : (isKnown ? f.identity.border : '#fb7185');
            photoCtx.lineWidth = isHighlighted ? lw + 3 : lw + 1;
            if (isHighlighted) { photoCtx.shadowColor = '#facc15'; photoCtx.shadowBlur = 16; }
            drawRoundedRectPath(photoCtx, x, y, w, h, 10); photoCtx.stroke();
            photoCtx.restore();
        }
        const top = [];
        if (photoOvNames.checked) {
            if (isKnown) top.push(`👋 ${f.identity.name} ${f.identity.confidencePct}%${isShowMatchDistEnabled ? ` (${f.identity.distance.toFixed(3)})` : ''}`);
            else top.push(`❓ Unknown Person${isShowMatchDistEnabled && f.identity.distance < 99 ? ` (dist ${f.identity.distance.toFixed(3)})` : ''}`);
        }
        if (photoOvAgeGender.checked && f.age) top.push(`~${Math.round(f.age)}y ${f.gender === 'male' ? 'M' : 'F'}`);
        if (top.length) drawLabel(top.join(' • '), isKnown ? f.identity.bg : '#be123c', x, y > pH + 6 ? y - pH - 4 : y + 6);
        if (photoOvMoods.checked) {
            const m = getPhotoFaceMood(f);
            if (m) drawLabel(`${m.emoji} ${m.label} ${m.confidencePct !== undefined ? m.confidencePct : m.pct}%`, m.bg, x, Math.min(ph - pH - 4, y + h + 6));
        }
        if (photoOvLandmarks.checked && f.landmarks && f.landmarks.positions && !(photoBlurUnknownToggle.checked && !isKnown)) {
            photoCtx.fillStyle = '#22d3ee';
            f.landmarks.positions.forEach(pt => { photoCtx.beginPath(); photoCtx.arc(pt.x, pt.y, Math.max(2, lw * 0.8), 0, Math.PI * 2); photoCtx.fill(); });
        }
    });
}

function renderPhotoGroupSummary() {
    const faces = lastPhotoAnalysis ? lastPhotoAnalysis.faces : [];
    if (!faces.length) { photoGroupSummaryBar.classList.add('hidden'); return; }
    const counts = {};
    faces.forEach(f => { const m = getPhotoFaceMood(f); if (m) counts[m.key] = (counts[m.key] || 0) + 1; });
    const moodText = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4)
        .map(([k, n]) => `${MOOD_CONFIG[k].emoji} ${MOOD_CONFIG[k].label} ×${n}`).join('  •  ');
    const ages = faces.map(f => f.age).filter(a => typeof a === 'number' && a > 0);
    photoGroupMoodText.textContent = moodText || 'No clear moods';
    photoGroupAgeText.textContent = ages.length ? `Avg Age: ~${Math.round(ages.reduce((a, b) => a + b, 0) / ages.length)}y` : 'Avg Age: --';
    photoGroupSummaryBar.classList.remove('hidden');
}

function renderPhotoBreakdownCards() {
    photoPeopleGrid.innerHTML = '';
    renderPhotoGroupSummary();
    if (!lastPhotoAnalysis || !lastPhotoAnalysis.faces.length) { photoSummaryMeta.textContent = '0 faces detected.'; return; }
    const faces = lastPhotoAnalysis.faces;
    photoSummaryMeta.textContent = `${faces.length} face(s) • ${faces.filter(f => f.identity.matched).length} matched`;

    faces.forEach((f, idx) => {
        const isKnown = f.identity.matched;
        const topMoods = getTopMoods(f.expressions, f.metrics, 3, true);
        const primaryMood = topMoods[0] || null;
        const card = document.createElement('div');
        card.className = `rounded-xl border p-3 bg-slate-900/90 space-y-2.5 transition cursor-pointer ${idx === highlightedPhotoFaceIdx ? 'border-amber-400 ring-1 ring-amber-400/50' : (isKnown ? 'border-amber-500/35 hover:border-amber-400/60' : 'border-rose-500/30 hover:border-rose-400/60')}`;
        card.addEventListener('click', e => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
            highlightedPhotoFaceIdx = highlightedPhotoFaceIdx === idx ? -1 : idx;
            drawPhotoOverlay();
            renderPhotoBreakdownCards();
        });

        const head = document.createElement('div'); head.className = 'flex items-center gap-3';
        if (f.thumb) {
            const im = document.createElement('img'); im.src = f.thumb; im.alt = `Face ${idx + 1}`;
            im.className = 'w-14 h-14 rounded-xl object-cover border border-slate-700 shrink-0';
            head.appendChild(im);
        } else {
            const ph = document.createElement('div');
            ph.className = 'w-14 h-14 rounded-xl bg-slate-800 flex items-center justify-center text-xs text-slate-400 shrink-0';
            ph.textContent = `#${idx + 1}`; head.appendChild(ph);
        }
        const info = document.createElement('div'); info.className = 'min-w-0 flex-1';
        const title = document.createElement('p');
        title.className = `text-xs sm:text-sm font-bold truncate ${isKnown ? 'text-amber-300' : 'text-rose-300'}`;
        title.textContent = isKnown ? `👋 ${f.identity.name} (${f.identity.confidencePct}%)` : '❓ Unknown Person';
        const sub = document.createElement('p'); sub.className = 'text-[11px] text-slate-400';
        const distTxt = (isShowMatchDistEnabled && f.identity.distance < 99) ? ` • dist ${f.identity.distance.toFixed(3)}` : '';
        sub.textContent = `${f.age ? `~${Math.round(f.age)}y • ${f.gender === 'male' ? 'M' : 'F'}` : 'Age N/A'} • ${f.quality} • ${f.pose}${distTxt}`;
        info.append(title, sub);
        if (primaryMood && primaryMood.vibe) {
            const vibe = document.createElement('p'); vibe.className = 'text-[10px] text-amber-200/90 truncate mt-0.5';
            vibe.textContent = primaryMood.vibe; info.appendChild(vibe);
        }
        head.appendChild(info);
        card.appendChild(head);

        const bars = document.createElement('div'); bars.className = 'space-y-1';
        bars.innerHTML = topMoods.map(m => `<div><div class="flex justify-between text-[11px]"><span class="text-slate-200 font-semibold">${m.emoji} ${m.label}</span><span class="font-mono text-slate-400">${m.pct}%</span></div><div class="w-full h-1.5 rounded-full bg-slate-950 overflow-hidden"><div class="h-full rounded-full" style="width:${m.pct}%;background:${m.bg};"></div></div></div>`).join('');
        card.appendChild(bars);

        if (f.descriptor) {
            const row = document.createElement('div'); row.className = 'flex gap-1.5 pt-2 border-t border-slate-800';
            const inp = document.createElement('input');
            inp.type = 'text'; inp.value = isKnown ? f.identity.name : ''; inp.placeholder = 'Enter name for Live ID...';
            inp.className = 'flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-1 focus:ring-indigo-500';
            const btn = document.createElement('button');
            btn.type = 'button'; btn.className = 'px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold shrink-0 cursor-pointer';
            btn.textContent = isKnown ? '+ Add Angle' : '+ Enroll Live';
            const doEnroll = async () => {
                const nm = inp.value.trim();
                if (!nm) { showToast('Enter a name first!', 'warn'); inp.focus(); return; }
                btn.disabled = true;
                try {
                    await upsertProfileSample(nm, f.descriptor.slice(), { quality: f.quality, pose: f.pose, sharpness: f.stats.sharpness, brightness: f.stats.brightness, thumb: f.thumb, source: 'photo-tab', createdAt: new Date().toISOString() }, f.metrics ? f.metrics.avgEAR : null);
                    showToast(`Saved to ${nm} — active for live detection!`, 'success');
                    rematchPhotoIfLoaded();
                } catch (err) { btn.disabled = false; showToast('Could not save this face.', 'error'); }
            };
            btn.addEventListener('click', doEnroll);
            inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doEnroll(); } });
            row.append(inp, btn);
            card.appendChild(row);
        }
        photoPeopleGrid.appendChild(card);
    });
}

function buildPhotoReportText() {
    if (!lastPhotoAnalysis) return '';
    const a = lastPhotoAnalysis, lines = [];
    lines.push(`Photo Analysis Report — ${currentPhotoFilename}`);
    lines.push(`${a.faces.length} face(s) • ${a.faces.filter(f => f.identity.matched).length} matched • ${a.width}×${a.height}px${a.enhanced ? ' • auto-enhanced' : ''}`);
    if (a.personsChecked) lines.push(`Full-body people: ${a.personPreds.length}`);
    a.faces.forEach((f, i) => {
        const m = getPhotoFaceMood(f);
        const who = f.identity.matched ? `${f.identity.name} (${f.identity.confidencePct}%)` : 'Unknown Person';
        const age = f.age ? `~${Math.round(f.age)}y ${f.gender === 'male' ? 'M' : 'F'}` : 'Age N/A';
        const mood = m ? `${m.label} ${m.confidencePct !== undefined ? m.confidencePct : m.pct}%` : 'Mood N/A';
        lines.push(`#${i + 1} ${who} | ${age} | ${mood} | ${f.quality}, ${f.pose}`);
    });
    if (!photoGroupSummaryBar.classList.contains('hidden')) lines.push(`Group: ${photoGroupMoodText.textContent} | ${photoGroupAgeText.textContent}`);
    return lines.join('\n');
}

function clearPhotoAnalyzer() {
    photoAnalysisToken++;
    currentPhotoImg = null; lastPhotoAnalysis = null; highlightedPhotoFaceIdx = -1;
    photoCtx.clearRect(0, 0, photoCanvas.width, photoCanvas.height);
    photoCanvasWrap.classList.add('hidden'); photoEmptyState.classList.remove('hidden');
    photoGroupSummaryBar.classList.add('hidden');
    setPhotoButtonsEnabled(false, false);
    photoPeopleGrid.innerHTML = ''; photoSummaryMeta.textContent = '--';
    photoStatusText.textContent = 'Ready — upload, drop, or paste a photo to analyze locally.';
}
