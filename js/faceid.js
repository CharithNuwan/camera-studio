// Camera Studio - faceid.js
// Face ID: matching, sample manager, auto-enroll, enrolling new people
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 8. FACE MATCHING, SAMPLE MANAGER, AUTO-ENROLL UNKNOWN & AUTO-IMPROVE
// =========================================================================
function getProfileColor(profile, idx) {
    return PROFILE_PALETTE[Math.abs(typeof profile.colorIdx === 'number' ? profile.colorIdx : idx) % PROFILE_PALETTE.length];
}
function getActiveProfiles() {
    return enrolledProfiles.map((profile, idx) => ({ profile, color: getProfileColor(profile, idx) })).filter(i => i.profile.enabled !== false);
}
function makeLoadingIdentity() {
    return { name: 'Face ID Loading...', closestName: '', distance: 999, confidencePct: 0, matched: false, loading: true, reason: 'Downloading', baselineEAR: null, bg: '#4f46e5', border: '#818cf8' };
}
function makeUnknownIdentity(distance = 999, reason = '', closestName = '') {
    return { name: 'Unknown Person', closestName, distance, confidencePct: 0, matched: false, loading: false, reason, baselineEAR: null, bg: '#be123c', border: '#fb7185' };
}

// How far a face is from a saved person (smaller = more alike). pose = the head angle of this face, if known.
function computeBlendedDistance(desc, profile, pose) {
    if (!profile.descriptors || !profile.descriptors.length) return 999;
    const all = profile.descriptors.map(s => euclideanDistance(desc, s));
    const topAvg = list => { const d = list.slice().sort((a, b) => a - b), k = Math.min(3, d.length); let sum = 0; for (let i = 0; i < k; i++) sum += d[i]; return sum / k; };
    const topKAvg = topAvg(all);
    const centroidDist = profile.centroid ? euclideanDistance(desc, profile.centroid) : topKAvg;
    const base = 0.5 * centroidDist + 0.5 * topKAvg;
    // v21 angle profile: a turned head is ALSO compared with the pictures saved for that same angle
    if (!pose || !profile.poseIdx || Object.keys(profile.poseIdx).length < 2 || !profile.poseCentroids || !profile.poseCentroids[pose]) return base;
    const idx = (profile.poseIdx[pose] || []).filter(i => i < all.length);
    if (!idx.length) return base;
    const own = topAvg(idx.map(i => all[i]));
    if (idx.length === 1) return Math.min(base, (own + base) / 2);        // one picture alone is not trusted fully
    return Math.min(base, 0.5 * euclideanDistance(desc, profile.poseCentroids[pose]) + 0.5 * own);
}

// Distance from one face to every active profile (smaller = more alike)
function computeProfileDistanceRow(desc, activeItems, pose) {
    return desc ? activeItems.map(item => computeBlendedDistance(desc, item.profile, pose)) : null;
}

// Gives every face a name from its row of distances. One saved person is given to ONE face only (when
// "unique" is on). stickyNames[i] = the name face i already shows; it gets a small bonus so names do not flicker.
function assignIdentitiesFromRows(rows, activeItems, stickyNames) {
    if (!rows || !rows.length) return [];
    if (!activeItems.length) return rows.map(() => makeUnknownIdentity());

    const candidatePairs = [], minDistByFace = rows.map(() => 999), closestNameByFace = rows.map(() => ''), ambiguousByFace = rows.map(() => false);
    rows.forEach((row, faceIdx) => {
        if (!row) return;
        const sticky = stickyNames ? stickyNames[faceIdx] : null;
        const ranked = activeItems.map((item, activeIdx) => ({
            faceIdx, activeIdx, name: item.profile.name, baselineEAR: item.profile.baselineEAR || null, color: item.color,
            dist: row[activeIdx], eff: row[activeIdx] - ((sticky && sticky === item.profile.name) ? ID_STICKY_BONUS : 0)
        })).sort((a, b) => a.eff - b.eff);
        if (!ranked.length) return;
        minDistByFace[faceIdx] = ranked[0].dist;
        closestNameByFace[faceIdx] = ranked[0].name;
        const best = ranked[0], runnerUp = ranked[1];
        if (runnerUp && runnerUpMargin > 0 && (runnerUp.eff - best.eff) < runnerUpMargin && best.eff <= faceMatchThreshold) {
            ambiguousByFace[faceIdx] = true; return;
        }
        ranked.forEach(entry => { if (entry.eff <= faceMatchThreshold) candidatePairs.push(entry); });
    });

    candidatePairs.sort((a, b) => a.eff - b.eff);
    const results = rows.map((_, i) => makeUnknownIdentity(minDistByFace[i], ambiguousByFace[i] ? 'Too close to call' : '', closestNameByFace[i]));
    const usedFaces = new Set(), usedProfiles = new Set(), lostTo = rows.map(() => '');
    for (const pair of candidatePairs) {
        if (usedFaces.has(pair.faceIdx)) continue;
        if (isMultiPersonUnique && usedProfiles.has(pair.activeIdx)) { if (!lostTo[pair.faceIdx]) lostTo[pair.faceIdx] = pair.name; continue; }
        const confPct = clamp(Math.round((1 - (pair.dist / 0.88)) * 100), 50, 99);
        results[pair.faceIdx] = {
            name: pair.name, closestName: pair.name, distance: pair.dist, confidencePct: confPct,
            matched: true, loading: false, baselineEAR: pair.baselineEAR, bg: pair.color.bg, border: pair.color.border
        };
        usedFaces.add(pair.faceIdx); usedProfiles.add(pair.activeIdx);
    }
    // A face that fits a saved person whose name is already on ANOTHER face in view is a different person
    results.forEach((r, i) => { if (!r.matched && lostTo[i]) { r.reason = 'That name is already on another face'; r.lostToName = lostTo[i]; } });
    return results;
}

// Photo Analyzer: one-off pictures, no smoothing
function assignIdentitiesToDescriptors(descriptors) {
    const activeItems = getActiveProfiles();
    if (!descriptors || !descriptors.length) return [];
    return assignIdentitiesFromRows(descriptors.map(d => computeProfileDistanceRow(d, activeItems)), activeItems, null);
}

// Live camera: names for ALL followed faces together, from their smoothed distances,
// so the same name can never sit on two faces at once.
function assignLiveTrackIdentities(tracks, activeItems) {
    const list = tracks.filter(tr => tr.idDist);
    if (!list.length) return;
    const rows = list.map(tr => {
        const pend = tr.idSample ? findPendingNewFace(tr.idSample.vec) : null;
        const rejected = new Set([...(tr.rejectedNames || []), ...((pend && pend.rejected) || [])]);   // "Wrong name" corrections
        return activeItems.map(it => {
            const d = tr.idDist[it.profile.nameLower];
            return (rejected.has(it.profile.nameLower) || typeof d !== 'number') ? 999 : d;
        });
    });
    const sticky = list.map(tr => ((tr.identity && tr.identity.matched) ? tr.identity.name : null));
    const ids = assignIdentitiesFromRows(rows, activeItems, sticky);
    list.forEach((tr, i) => {
        tr.identity = ids[i];
        if (tr.idFresh) { tr.votes.push(ids[i]); if (tr.votes.length > 4) tr.votes.shift(); tr.idFresh = false; }
    });
}

function updateFaceIdDebugFromTracks(tracks) {
    const named = tracks.filter(t => t.identity && !t.identity.loading);
    const first = named.filter(t => t.identity.matched).sort((a, b) => a.identity.distance - b.identity.distance)[0] || named[0];
    if (!first) return;
    const id = first.identity;
    if (id.matched) setFaceIdDebug(`MATCH: ${id.name} • ${id.distance.toFixed(3)} ≤ ${faceMatchThreshold.toFixed(3)}`, `${id.confidencePct}% confidence`, 'emerald');
    else if (id.reason === 'Too close to call') setFaceIdDebug(`Too close to call • ${id.distance.toFixed(3)} (${id.closestName})`, 'Two profiles look alike — lower Runner-Up Margin or remove the duplicate profile', 'amber');
    else if (id.lostToName) setFaceIdDebug(`Looks like ${id.lostToName}, but that name is on another face`, 'Two different people in view — with Auto-Save on, this one is saved as a new person', 'amber');
    else if (id.closestName && id.distance < 99) setFaceIdDebug(`No Match • ${id.distance.toFixed(3)} (${id.closestName}) > ${faceMatchThreshold.toFixed(3)}`, id.reason || 'Add more angles or raise the threshold a little', 'rose');
    else setFaceIdDebug('Unknown Person', '', 'rose');
}

function renderEnrolledProfiles() {
    const activeCount = getActiveProfiles().length;
    activeProfilesBadge.textContent = `${activeCount} / ${enrolledProfiles.length} active`;
    renderProfileGroupFilter();
    enrolledProfilesList.innerHTML = '';
    if (!enrolledProfiles.length) {
        enrolledProfilesList.innerHTML = '<p class="text-xs text-slate-500">No profiles saved yet. Click Record &amp; Enroll (6s) or Import JSON.</p>';
        sampleManagerPanel.classList.add('hidden');
        return;
    }
    enrolledProfiles.forEach((profile, idx) => {
        if (!profileMatchesGroupFilter(profile)) return;
        const color = getProfileColor(profile, idx), isEn = profile.enabled !== false;
        const chip = document.createElement('div');
        chip.className = `inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs ${isEn ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-900/50 border-slate-800 text-slate-500 opacity-70'}`;

        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = isEn; cb.className = 'w-3.5 h-3.5 rounded accent-indigo-500 cursor-pointer';
        cb.addEventListener('change', async () => { profile.enabled = cb.checked; await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded(); });

        const dot = document.createElement('span'); dot.className = 'w-2.5 h-2.5 rounded-full shrink-0'; dot.style.backgroundColor = isEn ? color.border : '#475569';
        const nameEl = document.createElement('span'); nameEl.className = 'font-bold'; nameEl.textContent = profile.name;

        const mgrBtn = document.createElement('button');
        mgrBtn.type = 'button'; mgrBtn.className = 'px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-indigo-200 cursor-pointer';
        mgrBtn.textContent = `${profile.descriptors.length} ▾`;
        mgrBtn.addEventListener('click', () => openSampleManager(profile.name));

        const delBtn = document.createElement('button');
        delBtn.type = 'button'; delBtn.className = 'text-slate-400 hover:text-rose-400 text-sm font-bold px-0.5 cursor-pointer'; delBtn.textContent = '×';
        delBtn.addEventListener('click', async () => {
            enrolledProfiles.splice(idx, 1);
            if (activeSampleManagerName === profile.name) { activeSampleManagerName = null; sampleManagerPanel.classList.add('hidden'); }
            await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
            showToast(`Removed ${profile.name}`, 'info');
        });

        chip.append(cb, dot, nameEl);
        if (profile.group || profile.note) {
            const tag = document.createElement('span'); tag.className = 'px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-teal-200';
            tag.textContent = `${profile.group || ''}${profile.note ? ' 📝' : ''}`.trim(); if (profile.note) tag.title = profile.note;
            chip.append(tag);
        }
        chip.append(mgrBtn, delBtn);
        enrolledProfilesList.appendChild(chip);
    });
    if (activeSampleManagerName) openSampleManager(activeSampleManagerName);
}

function openSampleManager(name) {
    const prof = enrolledProfiles.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (!prof) { sampleManagerPanel.classList.add('hidden'); activeSampleManagerName = null; return; }
    activeSampleManagerName = prof.name;
    sampleManagerPanel.classList.remove('hidden');
    sampleManagerTitle.textContent = `Sample Manager — ${prof.name} (${prof.descriptors.length} saved)`;
    sampleManagerMeta.textContent = `Profile ${getProfileProgressPct(prof)}% • Angles: ${describeProfileAngles(prof)} • Mood memory: ${(isMoodMemoryEnabled || prof.moodMemory) ? getMoodMemoryPct(prof) + '%' : 'off'} • EAR Baseline: ${prof.baselineEAR ? prof.baselineEAR.toFixed(2) : 'Default'} • Resting Face: ${prof.restingBaseline ? 'Calibrated' : 'None'}`;
    sampleManagerRenameInput.value = prof.name;
    fillProfileInfoInputs(prof);
    sampleManagerGrid.innerHTML = '';

    prof.descriptors.forEach((_, sIdx) => {
        const meta = prof.samplesMeta[sIdx] || { quality: 'Imported', pose: 'Front', source: 'import' };
        const isOutlier = prof.sampleOutlierFlags && prof.sampleOutlierFlags[sIdx];
        const badgeLabel = isOutlier ? 'Outlier' : (meta.quality || 'Good');
        const card = document.createElement('div');
        card.className = `rounded-xl border p-1.5 bg-slate-950 flex flex-col gap-1 ${isOutlier ? 'border-rose-500/50' : 'border-slate-800'}`;

        const top = document.createElement('div');
        top.className = 'relative w-full aspect-square rounded-lg overflow-hidden bg-slate-900 flex items-center justify-center';
        if (meta.thumb) {
            const img = document.createElement('img'); img.src = meta.thumb; img.className = 'w-full h-full object-cover'; img.alt = `${prof.name} #${sIdx + 1}`;
            top.appendChild(img);
        } else top.innerHTML = `<span class="text-[10px] font-mono text-slate-500">#${sIdx + 1}</span>`;

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button'; rmBtn.className = 'absolute top-1 right-1 w-5 h-5 rounded-full bg-black/80 text-white text-xs font-bold flex items-center justify-center cursor-pointer';
        rmBtn.textContent = '×';
        rmBtn.addEventListener('click', async () => {
            prof.descriptors.splice(sIdx, 1); prof.samplesMeta.splice(sIdx, 1);
            if (!prof.descriptors.length) {
                enrolledProfiles = enrolledProfiles.filter(p => p !== prof);
                activeSampleManagerName = null; sampleManagerPanel.classList.add('hidden');
            } else prof.updatedAt = new Date().toISOString();
            await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
        });
        top.appendChild(rmBtn);

        const cap = document.createElement('div');
        cap.className = 'flex items-center justify-between gap-1 text-[9px] px-0.5';
        const capBadge = document.createElement('span');
        capBadge.className = `font-bold ${isOutlier ? 'text-rose-300' : 'text-emerald-300'}`; capBadge.textContent = badgeLabel;
        const capPose = document.createElement('span');
        capPose.className = 'text-slate-500 truncate'; capPose.textContent = meta.pose || meta.source || '';
        cap.append(capBadge, capPose);
        card.append(top, cap);
        sampleManagerGrid.appendChild(card);
    });
}

async function upsertProfileSample(name, vector, metaObj, sampleEAR = null) {
    const cleanName = (name || '').trim() || 'Charith';
    let prof = enrolledProfiles.find(p => p.name.toLowerCase() === cleanName.toLowerCase());
    if (prof) {
        prof.descriptors.push(vector); prof.samplesMeta.push(metaObj);
        trimProfileSamples(prof);
        prof.enabled = true;
        if (sampleEAR && sampleEAR >= 0.21 && sampleEAR <= 0.39) {
            prof.baselineEAR = prof.baselineEAR ? (prof.baselineEAR * 0.7 + sampleEAR * 0.3) : sampleEAR;
        }
        prof.updatedAt = new Date().toISOString();
    } else {
        prof = normalizeProfile({
            name: cleanName, descriptors: [vector], samplesMeta: [metaObj], enabled: true,
            colorIdx: enrolledProfiles.length,
            baselineEAR: (sampleEAR && sampleEAR >= 0.21 && sampleEAR <= 0.39) ? sampleEAR : null,
            updatedAt: new Date().toISOString()
        }, enrolledProfiles.length);
        enrolledProfiles.push(prof);
    }
    await saveProfiles(); invalidateTrackIdentities(); renderEnrolledProfiles();
}

function generateVisitorId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let id = '';
    do {
        id = 'Visitor-' + Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    } while (enrolledProfiles.some(p => p.nameLower === id.toLowerCase()));
    return id;
}

// ---- v20: Auto-Save Unknown ----
// Every new face gets its own small group of samples, so several people can be learned at the same time.
// A new face that looks a bit like a saved person is NOT silently dropped any more:
//   - if that saved person's name is on another face in view -> certainly somebody else -> saved as new
//   - otherwise the app asks: "same person?" (the answer either improves that profile or saves a new one)
function findPendingNewFace(vec) {
    let best = null, bestD = 0.44;
    for (const c of pendingNewFaces) {
        if (!c.vecs.length) continue;
        const d = c.vecs.reduce((s, v) => s + euclideanDistance(vec, v), 0) / c.vecs.length;
        if (d <= bestD) { bestD = d; best = c; }
    }
    return best;
}
function makePendingNewFace(seedVec) {
    const c = { id: nextNewFaceId++, vecs: seedVec ? [seedVec] : [], samples: [], rejected: new Set(), forced: false, last: Date.now(), snoozeUntil: 0 };
    pendingNewFaces.push(c);
    return c;
}

// Is saved person p "taken" by ANOTHER face in view - one that fits p clearly better than this face does?
// (Two faces in the same picture cannot be the same person. Uses the smoothed distances, which stay valid
//  while names are being re-checked.)
function isProfileOnAnotherFace(p, d, tr, allTracks, c) {
    if (c.rejected.has(p.nameLower) || (tr && tr.rejectedNames && tr.rejectedNames.has(p.nameLower))) return true;
    if (!tr) return false;
    return allTracks.some(o => {
        const od = o !== tr && o.idDist ? o.idDist[p.nameLower] : null;
        return typeof od === 'number' && od <= faceMatchThreshold && od < d - 0.05 && computeBoxIoU(o.box, tr.box) < 0.05;   // not a second box on the same face
    });
}

// Is another face inside the square that is cut out for this face? (then the picture is not "this person only")
function isAnotherFaceInIdCrop(tr, allTracks) {
    const a = tr.idSample && tr.idSample.detBox;
    if (!a) return false;
    return allTracks.some(o => {
        if (o === tr) return false;
        const b = o.box, inter = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
        return inter > 0.1 * Math.min(a.width * a.height, b.width * b.height);
    });
}

// What the overlay shows on a face while the app is still learning it: a 0-100% progress (null = nothing to show)
function getTrackLearnProgress(tr, now) {
    if (!isFaceRecogEnabled || !tr.identity || tr.identity.loading) return null;
    if (!tr.identity.matched) {
        const l = tr.learn;
        return (l && now - l.ts < 4000) ? { kind: 'new', pct: Math.round(100 * l.n / l.total), wait: Boolean(l.wait) } : null;
    }
    if (!isAutoImproveProfilesEnabled && !isMoodMemoryEnabled) return null;
    const prof = enrolledProfiles.find(p => p.nameLower === tr.identity.name.toLowerCase());
    if (!prof) return null;
    const pct = getProfileProgressPct(prof);
    // a fully captured person shows no progress any more
    return pct >= 100 ? null : { kind: 'profile', pct };
}

async function tryAutoEnrollUnknown(dueTracks, allTracks, vw, vh, now) {
    if (!isFaceRecogEnabled) return;
    if (activeFacePrompt && (now - activeFacePrompt.opened) > 45000) await answerFacePrompt(null);   // nobody answered
    pendingNewFaces = pendingNewFaces.filter(c => (now - c.last) < (c.forced ? 30000 : 12000) || now < c.snoozeUntil || (activeFacePrompt && activeFacePrompt.cluster === c));

    for (const tr of dueTracks) {
        const s = tr.idSample, id = tr.identity;
        if (!s || s.ts !== now || !id || id.matched || id.loading) continue;
        let c = findPendingNewFace(s.vec);
        const forced = Boolean(c && c.forced);
        if (!(isAutoEnrollUnknownEnabled || forced)) continue;
        if (id.reason === 'Too close to call' && !forced) continue;        // one of two saved people, not a new one
        // Another face inside the cut-out: no clean "this person only" picture (it may also be a second box on that face)
        if (isAnotherFaceInIdCrop(tr, allTracks) || allTracks.some(o => o !== tr && computeBoxIoU(o.box, tr.box) > 0.12)) continue;
        if (c && (now < c.snoozeUntil || (activeFacePrompt && activeFacePrompt.cluster === c))) { tr.newFaceQuietUntil = now + 4000; continue; }   // waiting: look less often

        // Only clear, bright-enough, front-facing and big-enough pictures are kept
        const yaw = s.yaw, pose = s.pose;
        const quality = classifySampleQuality(s.stats, yaw);
        if ((tr.score || 0) < 0.45 || s.box.width < 72 || s.box.height < 72 ||
            quality !== 'Good' || s.stats.sharpness < 85 || s.stats.brightness < 58 || s.stats.brightness > 220) {
            // A face that never gives a clear picture is looked at less often
            tr.learn = { n: c ? c.samples.length : 0, total: NEW_FACE_SAMPLES, ts: now, wait: true };
            tr.newFaceMiss = (tr.newFaceMiss || 0) + 1;
            if (tr.newFaceMiss >= 8) { tr.newFaceMiss = 0; tr.newFaceQuietUntil = now + 4000; }
            continue;
        }
        tr.newFaceMiss = 0;
        if (!c) { if (pendingNewFaces.length >= 8) continue; c = makePendingNewFace(null); }
        if (c.samples.length && (now - c.last) < 400) continue;             // spread the samples out a little

        // How close is this face to every saved person - and is that person's name on ANOTHER face right now?
        const near = {};
        enrolledProfiles.forEach(p => {
            const d = computeBlendedDistance(s.vec, p, pose);
            near[p.nameLower] = { d, other: isProfileOnAnotherFace(p, d, tr, allTracks, c) };
        });
        c.vecs.push(s.vec); if (c.vecs.length > 8) c.vecs.shift();
        c.samples.push({
            vec: s.vec, stats: s.stats, pose, quality, near,
            ear: (tr.metrics && tr.metrics.avgEAR >= 0.21) ? tr.metrics.avgEAR : null,
            thumb: makeFaceThumbnail(frameCanvas, s.box, vw, vh, 80, 0)        // the face only
        });
        c.last = now;
        tr.learn = { n: c.samples.length, total: NEW_FACE_SAMPLES, ts: now };
        setFaceIdDebug(`Auto-Save: new face, ${c.samples.length}/${NEW_FACE_SAMPLES} clear samples...`, 'Hold still for a moment', 'amber');
        if (c.samples.length >= NEW_FACE_SAMPLES) await finishPendingNewFace(c, now, tr, allTracks);
    }
}

async function finishPendingNewFace(c, now, tr, allTracks) {
    // For every saved person: the typical distance of the samples, and how often that name was on another face
    let lookalike = null;
    const limit = Math.max(faceMatchThreshold + 0.08, NEW_FACE_ASK_BELOW);
    for (const p of enrolledProfiles) {
        // (a person saved while these samples were being collected is measured now)
        const info = c.samples.map(s => {
            if (s.near[p.nameLower]) return s.near[p.nameLower];
            const d = computeBlendedDistance(s.vec, p, s.pose);
            return { d, other: isProfileOnAnotherFace(p, d, tr, allTracks, c) };
        });
        const ds = info.map(x => x.d).sort((a, b) => a - b);
        const med = (ds[Math.floor((ds.length - 1) / 2)] + ds[Math.ceil((ds.length - 1) / 2)]) / 2;
        const elsewhere = info.filter(x => x.other).length;
        // "That name was on another face most of the time" proves a different person - unless the two look
        // practically identical (then it is safer to ask than to save the same person twice)
        const seenTogether = elsewhere >= Math.ceil(c.samples.length * 0.6) && med >= 0.38;
        if (med <= limit && !seenTogether && (!lookalike || med < lookalike.med)) lookalike = { profile: p, med };
    }
    if (lookalike && !c.forced) {
        if (activeFacePrompt) { c.samples.pop(); c.snoozeUntil = now + 5000; if (tr) tr.newFaceQuietUntil = now + 5000; return; }     // one question at a time
        openFacePrompt(c, lookalike.profile, lookalike.med);
        return;
    }
    await savePendingAsNewPerson(c);
}

async function savePendingAsNewPerson(c) {
    pendingNewFaces = pendingNewFaces.filter(x => x !== c);
    if (!c.samples.length) return;
    const visitorName = generateVisitorId();
    const validEars = c.samples.map(x => x.ear).filter(Boolean);
    const avgEAR = validEars.length ? validEars.reduce((a, b) => a + b, 0) / validEars.length : null;
    for (const s of c.samples) {
        await upsertProfileSample(visitorName, s.vec, {
            quality: s.quality, pose: s.pose, sharpness: s.stats.sharpness, brightness: s.stats.brightness,
            thumb: s.thumb, source: 'auto-id', createdAt: new Date().toISOString()
        }, avgEAR);
    }
    showToast(`Auto-saved ${visitorName} (${c.samples.length} clear samples)! Rename anytime in Sample Manager.`, 'success');
}

// ---- "Same person?" question for look-alikes ----
function openFacePrompt(c, profile, med) {
    activeFacePrompt = { cluster: c, profileName: profile.name, opened: Date.now() };
    const best = c.samples.slice().sort((a, b) => b.stats.sharpness - a.stats.sharpness)[0];
    if (best && best.thumb) facePromptImg.src = best.thumb;
    facePromptText.textContent = `This new face looks a bit like ${profile.name}. Is it the same person?`;
    facePromptYesBtn.textContent = `Yes, it is ${profile.name}`;
    facePrompt.classList.remove('hidden');
    setFaceIdDebug(`Look-alike of ${profile.name} • ${med.toFixed(3)}`, 'Answer the question on screen: same person, or a new person?', 'amber');
}
function closeFacePrompt() { activeFacePrompt = null; facePrompt.classList.add('hidden'); }

// same: true = it is that saved person, false = a new person, null = closed / not answered (ask again later)
async function answerFacePrompt(same) {
    const p = activeFacePrompt;
    if (!p) return;
    closeFacePrompt();
    const c = p.cluster;
    if (same === null) { c.samples = []; c.snoozeUntil = Date.now() + 120000; return; }
    if (same) {
        pendingNewFaces = pendingNewFaces.filter(x => x !== c);
        const prof = enrolledProfiles.find(x => x.nameLower === p.profileName.toLowerCase());
        if (!prof) return;
        const best = c.samples.slice().sort((a, b) => b.stats.sharpness - a.stats.sharpness).slice(0, 3);
        for (const s of best) {
            await upsertProfileSample(prof.name, s.vec, {
                quality: s.quality, pose: s.pose, sharpness: s.stats.sharpness, brightness: s.stats.brightness,
                thumb: s.thumb, source: 'confirmed', createdAt: new Date().toISOString()
            }, s.ear);
        }
        showToast(`Thanks — added ${best.length} new looks to ${prof.name}.`, 'success');
    } else await savePendingAsNewPerson(c);
}

// ---- "Wrong name?" : the user says a named face is NOT that person ----
function markTrackAsWrongName(tr) {
    if (!tr || !tr.identity || !tr.identity.matched) { showToast('That face has no name to fix.', 'warn'); return; }
    const name = tr.identity.name, key = name.toLowerCase();
    tr.rejectedNames = tr.rejectedNames || new Set(); tr.rejectedNames.add(key);
    let c = tr.idSample ? findPendingNewFace(tr.idSample.vec) : null;
    if (!c) c = makePendingNewFace(tr.idSample ? tr.idSample.vec : null);
    c.forced = true; c.rejected.add(key); c.last = Date.now(); c.snoozeUntil = 0;
    tr.identity = makeUnknownIdentity(999, `Not ${name}`); tr.votes = []; tr.lastDescTs = 0; tr.newFaceQuietUntil = 0;
    redrawCurrentOverlay(); updateDetectionUI(lastPredictions, lastFaces, lastMoodDetections);
    showToast(`OK — that is not ${name}. Hold still: saving this face as a new person...`, 'info');
}
function setPickWrongFaceMode(on) {
    isPickingWrongFace = Boolean(on);
    if (pickWrongFaceTimer) { clearTimeout(pickWrongFaceTimer); pickWrongFaceTimer = null; }
    cameraStage.style.cursor = isPickingWrongFace ? 'crosshair' : '';
    faceIdWrongBtn.textContent = isPickingWrongFace ? 'Tap the face... (cancel)' : 'Wrong name? Fix it';
    if (isPickingWrongFace) pickWrongFaceTimer = setTimeout(() => setPickWrongFaceMode(false), 12000);
}
function handleWrongNameButton() {
    if (isPickingWrongFace) { setPickWrongFaceMode(false); return; }
    const named = activeFaceTracks.filter(t => t.identity && t.identity.matched);
    if (!named.length) { showToast('No named face on screen right now.', 'warn'); return; }
    if (named.length === 1) { markTrackAsWrongName(named[0]); return; }
    setPickWrongFaceMode(true);
    showToast('Tap the face that has the wrong name.', 'info');
}
// Which followed face is under a tap / click on the camera picture?
function findTrackAtStagePoint(clientX, clientY) {
    const rect = cameraStage.getBoundingClientRect();
    const { scaleX, scaleY, offsetX, offsetY } = getCoordinateMapper(rect.width, rect.height, true);
    let px = clientX - rect.left; const py = clientY - rect.top;
    if (isMirrored) px = rect.width - px;
    const dx = (px - offsetX) / scaleX, dy = (py - offsetY) / scaleY;
    return activeFaceTracks
        .filter(t => dx >= t.box.x && dx <= t.box.x + t.box.width && dy >= t.box.y && dy <= t.box.y + t.box.height)
        .sort((a, b) => (a.box.width * a.box.height) - (b.box.width * b.box.height))[0] || null;
}

// ---- v21: the growing angle profile ----
// Every saved person has 5 "angle slots" (Front, Left, Right, Up, Down). While a known person is in view, the
// empty slots are filled by themselves and weak pictures are swapped for sharper ones - today, and again each
// time the person comes back. Safety rules (one person's face must never leak into another profile): the name
// must be steady, this very picture must fit the person well (<= 0.44, measured against the angles already
// saved - so the profile grows in small steps), no other saved person may be nearly as close, and no other
// face may be inside the picture.
async function tryAutoImproveMatchedProfiles(dueTracks, allTracks, vw, vh, now) {
    if (!isAutoImproveProfilesEnabled || !isFaceRecogEnabled) return;
    for (const tr of dueTracks) {
        const s = tr.idSample, id = tr.identity;
        if (!s || s.ts !== now || !id || !id.matched || id.distance > 0.44) continue;
        const prof = enrolledProfiles.find(p => p.nameLower === id.name.toLowerCase());
        if (!prof) continue;
        const pose = s.pose, inSlot = (prof.poseIdx && prof.poseIdx[pose]) || [], isNewAngle = !inSlot.length;
        // a missing angle is taken quickly; everything else is a slow clean-up
        if (now - (lastAutoImproveByProfile[prof.nameLower] || 0) < (isNewAngle ? 2500 : 15000)) continue;
        if (!(tr.votes.length >= 3 && tr.votes.every(v => v && v.matched && v.name === id.name))) continue;
        const own = computeBlendedDistance(s.vec, prof, pose);
        if (own > 0.44) continue;
        const nextBest = Math.min(999, ...enrolledProfiles.filter(p => p !== prof).map(p => computeBlendedDistance(s.vec, p, pose)));
        if (nextBest - own < 0.12) continue;
        if ((tr.score || 0) < 0.45 || s.box.width < 72 || s.box.height < 72 || Math.abs(s.yaw) > 0.6) continue;
        if (isAnotherFaceInIdCrop(tr, allTracks)) continue;
        const stats = s.stats;
        if (stats.sharpness < 90 || stats.brightness < 60 || stats.brightness > 218) continue;

        const vec = s.vec;
        const metaObj = {
            quality: classifySampleQuality(stats, s.yaw), pose, sharpness: stats.sharpness, brightness: stats.brightness,
            thumb: makeFaceThumbnail(frameCanvas, s.box, vw, vh, 80, 0), source: 'auto-improve', createdAt: new Date().toISOString()
        };
        const ear = (tr.metrics && tr.metrics.avgEAR >= 0.21) ? tr.metrics.avgEAR : null;

        // 1. An empty slot, or room left in this slot for a picture that is not a copy of one already there
        const roomLeft = inSlot.length < PROFILE_ANGLE_CAP[pose] && Math.min(...inSlot.map(i => euclideanDistance(vec, prof.descriptors[i]))) >= 0.16;
        if (isNewAngle || roomLeft) {
            await upsertProfileSample(prof.name, vec, metaObj, ear);
            lastAutoImproveByProfile[prof.nameLower] = now;
            if (isNewAngle) {
                const have = getProfileAngles(prof).length, total = PROFILE_ANGLES.length;
                if (have >= total) showToast(`${prof.name}: profile complete - all ${total} angles learned!`, 'success');
                else showToast(`${prof.name}: learned the ${pose} angle (${have}/${total})`, 'info');
            }
            return;
        }
        // 2. The slot is full: a clearly sharper picture takes the place of the weakest one of the SAME angle
        if (inSlot.length >= PROFILE_ANGLE_CAP[pose]) {
            const weakIdx = weakestSampleIndex(prof, inSlot), weakScore = sampleStrength(prof, weakIdx);
            lastAutoImproveByProfile[prof.nameLower] = now;
            if (weakScore <= 0 || stats.sharpness > weakScore + 35) {
                prof.descriptors[weakIdx] = vec; prof.samplesMeta[weakIdx] = metaObj;
                prof.updatedAt = new Date().toISOString();
                await saveProfiles(); renderEnrolledProfiles();
                return;
            }
        }
    }
}

// =========================================================================
// 9. ENROLLMENT (GUIDED RECORD, LIVE SINGLE, PHOTO/VIDEO UPLOAD)
// =========================================================================
async function detectAccurateSingleFace(sourceCanvas) {
    if (await ensureModels(['ssdFace', 'fullLandmark', 'recognition'])) {
        const res = await faceapi.detectSingleFace(sourceCanvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.42 })).withFaceLandmarks(false).withFaceDescriptor();
        if (res) return res;
    }
    if (!(await ensureModels(['tinyFace', 'tinyLandmark', 'recognition']))) return null;
    return await faceapi.detectSingleFace(sourceCanvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.24 })).withFaceLandmarks(true).withFaceDescriptor();
}

async function handleGuidedRecordEnroll() {
    const name = (enrollNameInput.value || '').trim() || 'Charith';
    if (!currentStream) { showToast('Start the camera first!', 'warn'); return; }
    if (isBusyWithModalFlow || isQuestionActive) return;
    isBusyWithModalFlow = true; recordEnrollBtn.disabled = true; addSampleBtn.disabled = true;
    setEnrollProgress(true, 'Loading SSD + Full 68pt enrollment models...', 8);
    if (!(await ensureModels(['ssdFace', 'fullLandmark', 'recognition']))) {
        setEnrollProgress(false); isBusyWithModalFlow = false; recordEnrollBtn.disabled = false; addSampleBtn.disabled = false; return;
    }

    const stages = ['1/5: Look straight ahead', '2/5: Turn slightly LEFT', '3/5: Turn slightly RIGHT', '4/5: Tilt UP & DOWN', '5/5: Smile naturally'];
    const totalFrames = 22, candidates = [], earSamples = [];
    const fc = document.createElement('canvas'), fctx = fc.getContext('2d', { willReadFrequently: true });
    try {
        countdownOverlay.classList.remove('hidden'); enrollProgressRing.classList.remove('hidden'); enrollStageText.classList.remove('hidden');
        for (let i = 0; i < totalFrames; i++) {
            if (!currentStream) break;
            const st = Math.min(stages.length - 1, Math.floor((i / totalFrames) * stages.length));
            countdownNumber.textContent = String(Math.ceil(((totalFrames - i) * 260) / 1000));
            countdownLabel.textContent = stages[st];
            enrollStageBar.style.width = `${Math.round(((i + 1) / totalFrames) * 95)}%`;
            const vw = videoEl.videoWidth || 640, vh = videoEl.videoHeight || 480;
            const sc = Math.min(1, 560 / Math.max(vw, vh));
            fc.width = Math.round(vw * sc); fc.height = Math.round(vh * sc);
            fctx.filter = buildEnhanceFilterString(); fctx.drawImage(videoEl, 0, 0, fc.width, fc.height); fctx.filter = 'none';
            const res = await detectAccurateSingleFace(fc);
            if (res && res.descriptor) {
                const box = res.detection.box;
                const stats = computeCropSharpnessAndBrightness(fc, box.x, box.y, box.width, box.height);
                const { yaw, pose } = getYawPitchPose(res.landmarks);
                const m = computeEyeMetrics(res.landmarks);
                if (st < 4 && m && m.avgEAR >= 0.21) earSamples.push(m.avgEAR);
                if (stats.brightness < 42) enrollStageText.textContent = 'Too dark — add light!';
                else {
                    const quality = classifySampleQuality(stats, yaw);
                    candidates.push({ vec: Array.from(res.descriptor), score: stats.sharpness + (stats.brightness > 75 && stats.brightness < 210 ? 200 : 0), quality, pose, stats, thumb: makeFaceThumbnail(fc, box, fc.width, fc.height, 80) });
                    enrollStageText.textContent = `${quality} (${pose}) • Kept ${candidates.length}`;
                }
            } else enrollStageText.textContent = 'Hold face in frame...';
            await new Promise(r => setTimeout(r, 170));
        }
        candidates.sort((a, b) => b.score - a.score);
        const picked = [];
        for (const c of candidates) {
            if (picked.length >= 10) break;
            if (!picked.some(p => euclideanDistance(p.vec, c.vec) < 0.14) || picked.length < 4) picked.push(c);
        }
        const avgEAR = earSamples.length >= 3 ? earSamples.reduce((a, b) => a + b, 0) / earSamples.length : null;
        if (!picked.length) showToast('No clear faces captured. Try brighter light.', 'error');
        else {
            for (const p of picked) await upsertProfileSample(name, p.vec, { quality: p.quality, pose: p.pose, sharpness: p.stats.sharpness, brightness: p.stats.brightness, thumb: p.thumb, source: 'guided-rec', createdAt: new Date().toISOString() }, avgEAR);
            playTone(740, 0.12); setTimeout(() => playTone(980, 0.18), 110);
            showToast(`Saved ${picked.length} diverse angles for ${name}!`, 'success');
            rematchPhotoIfLoaded();
        }
    } finally {
        countdownOverlay.classList.add('hidden'); enrollProgressRing.classList.add('hidden'); enrollStageText.classList.add('hidden');
        setEnrollProgress(false); isBusyWithModalFlow = false; recordEnrollBtn.disabled = false; addSampleBtn.disabled = false;
    }
}

async function handleLiveSingleSample() {
    const name = (enrollNameInput.value || '').trim() || 'Charith';
    if (!currentStream) { showToast('Start the camera first!', 'warn'); return; }
    addSampleBtn.disabled = true; setEnrollProgress(true, 'Capturing live angle...', 45);
    try {
        const vw = videoEl.videoWidth || 640, vh = videoEl.videoHeight || 480;
        const sc = Math.min(1, 560 / Math.max(vw, vh));
        const c = document.createElement('canvas'); c.width = Math.round(vw * sc); c.height = Math.round(vh * sc);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.filter = buildEnhanceFilterString(); ctx.drawImage(videoEl, 0, 0, c.width, c.height); ctx.filter = 'none';
        let res = null;
        if (liveIdEngine === 'accurate_ssd') res = await detectAccurateSingleFace(c);
        else if (await ensureModels(['tinyFace', 'tinyLandmark', 'recognition'])) {
            res = await faceapi.detectSingleFace(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.2 })).withFaceLandmarks(true).withFaceDescriptor();
        }
        if (!res || !res.descriptor) { showToast('No clear face found.', 'warn'); return; }
        const box = res.detection.box;
        const stats = computeCropSharpnessAndBrightness(c, box.x, box.y, box.width, box.height);
        const { yaw, pose } = getYawPitchPose(res.landmarks);
        const m = computeEyeMetrics(res.landmarks);
        await upsertProfileSample(name, Array.from(res.descriptor), {
            quality: classifySampleQuality(stats, yaw), pose, sharpness: stats.sharpness, brightness: stats.brightness,
            thumb: makeFaceThumbnail(c, box, c.width, c.height, 80), source: 'live', createdAt: new Date().toISOString()
        }, m ? m.avgEAR : null);
        showToast(`Added ${pose} sample for ${name}!`, 'success');
        rematchPhotoIfLoaded();
    } finally { setEnrollProgress(false); addSampleBtn.disabled = false; }
}

async function handleUploadEnrollFiles(fileList) {
    const files = Array.from(fileList || []); if (!files.length || isBusyWithModalFlow) return;
    const name = (enrollNameInput.value || '').trim() || 'Charith';
    isBusyWithModalFlow = true; setEnrollProgress(true, 'Loading enrollment models...', 10);
    if (!(await ensureModels(['ssdFace', 'fullLandmark', 'recognition']))) { setEnrollProgress(false); isBusyWithModalFlow = false; return; }
    const candidates = [], earSamples = [], wc = document.createElement('canvas'), wctx = wc.getContext('2d', { willReadFrequently: true });
    try {
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (file.type.startsWith('image/')) {
                setEnrollProgress(true, `Photo ${i + 1}/${files.length}`, Math.round(((i + 1) / files.length) * 85));
                const img = await loadImageFromFile(file); if (!img) continue;
                const sc = Math.min(1, 760 / Math.max(img.naturalWidth, img.naturalHeight));
                wc.width = Math.round(img.naturalWidth * sc); wc.height = Math.round(img.naturalHeight * sc);
                wctx.drawImage(img, 0, 0, wc.width, wc.height);
                const res = await detectAccurateSingleFace(wc);
                if (res && res.descriptor) {
                    const box = res.detection.box, stats = computeCropSharpnessAndBrightness(wc, box.x, box.y, box.width, box.height);
                    const { yaw, pose } = getYawPitchPose(res.landmarks);
                    const m = computeEyeMetrics(res.landmarks); if (m && m.avgEAR >= 0.21) earSamples.push(m.avgEAR);
                    candidates.push({ vec: Array.from(res.descriptor), score: stats.sharpness + 150, quality: classifySampleQuality(stats, yaw), pose, stats, thumb: makeFaceThumbnail(wc, box, wc.width, wc.height, 80), source: 'photo' });
                }
            } else if (file.type.startsWith('video/')) {
                const url = URL.createObjectURL(file);
                try {
                    const vid = document.createElement('video'); vid.muted = true; vid.playsInline = true; vid.src = url;
                    await new Promise((res, rej) => { vid.onloadedmetadata = res; vid.onerror = rej; });
                    const dur = Math.max(0.5, vid.duration || 1), steps = Math.min(12, Math.max(5, Math.round(dur * 2)));
                    for (let s = 0; s < steps; s++) {
                        vid.currentTime = (dur * (s + 0.5)) / steps;
                        await new Promise(r => { vid.onseeked = r; setTimeout(r, 600); });
                        const sc = Math.min(1, 560 / Math.max(vid.videoWidth || 640, vid.videoHeight || 480));
                        wc.width = Math.round((vid.videoWidth || 640) * sc); wc.height = Math.round((vid.videoHeight || 480) * sc);
                        wctx.drawImage(vid, 0, 0, wc.width, wc.height);
                        setEnrollProgress(true, `Video frame ${s + 1}/${steps}`, Math.round(((s + 1) / steps) * 85));
                        const res = await detectAccurateSingleFace(wc);
                        if (res && res.descriptor) {
                            const box = res.detection.box, stats = computeCropSharpnessAndBrightness(wc, box.x, box.y, box.width, box.height);
                            const { yaw, pose } = getYawPitchPose(res.landmarks);
                            const m = computeEyeMetrics(res.landmarks); if (m && m.avgEAR >= 0.21) earSamples.push(m.avgEAR);
                            candidates.push({ vec: Array.from(res.descriptor), score: stats.sharpness, quality: classifySampleQuality(stats, yaw), pose, stats, thumb: makeFaceThumbnail(wc, box, wc.width, wc.height, 80), source: 'video' });
                        }
                    }
                } finally { URL.revokeObjectURL(url); }
            }
        }
        candidates.sort((a, b) => b.score - a.score);
        const picked = [];
        for (const c of candidates) {
            if (picked.length >= 10) break;
            if (!picked.some(p => euclideanDistance(p.vec, c.vec) < 0.14) || picked.length < 3) picked.push(c);
        }
        const avgEAR = earSamples.length >= 2 ? earSamples.reduce((a, b) => a + b, 0) / earSamples.length : null;
        if (!picked.length) showToast('No clear faces found.', 'warn');
        else {
            for (const p of picked) await upsertProfileSample(name, p.vec, { quality: p.quality, pose: p.pose, sharpness: p.stats.sharpness, brightness: p.stats.brightness, thumb: p.thumb, source: p.source, createdAt: new Date().toISOString() }, avgEAR);
            showToast(`Added ${picked.length} sample(s) to ${name}!`, 'success');
            rematchPhotoIfLoaded();
        }
    } finally { setEnrollProgress(false); isBusyWithModalFlow = false; uploadEnrollInput.value = ''; }
}
