// Camera Studio - ghost.js
// "Ghost Detector" tab - a FOR-FUN mode. It reacts to real things the camera (and optional phone sensors)
// measure: small movements, faint face-like shapes, light changes, sounds, bumps and magnetic changes.
// It is kept apart from the rest of the app: own tab, own canvas, own loop, and everything below lives
// inside one function, so it adds no names to the shared scope and never changes the other features.
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const canvas = $('ghostCanvas'), startBtn = $('ghostStartBtn');
    if (!canvas || !startBtn) return;
    const g = canvas.getContext('2d');
    const ui = {
        status: $('ghostStatus'), sens: $('ghostSensSlider'), sensVal: $('ghostSensVal'), night: $('ghostNightToggle'), faces: $('ghostFacesToggle'),
        bar: $('ghostEnergyBar'), energyVal: $('ghostEnergyVal'), energyLabel: $('ghostEnergyLabel'), readout: $('ghostReadout'),
        micBtn: $('ghostMicBtn'), micStatus: $('ghostMicStatus'), motionBtn: $('ghostMotionBtn'), motionStatus: $('ghostMotionStatus'),
        emfBtn: $('ghostEmfBtn'), emfStatus: $('ghostEmfStatus'), log: $('ghostLog'), logCount: $('ghostLogCount'), clearBtn: $('ghostClearBtn')
    };

    // ---- settings ----
    const AW = 64, AH = 36, GX = 8, GY = 6;      // motion is measured on a tiny 64x36 copy, in an 8x6 grid of cells
    const RENDER_MS = 66, ANALYSE_MS = 125, FACE_MS = 1500, EVENT_GAP_MS = 6000, MAX_EVENTS = 24;
    // v41: the room is learned first (what always moves, which patterns look like a face); after that every sign gets a
    // strength from 0 to 100, and only a sign of MIN_SCORE and more is kept as an alert with a picture.
    const LEARN_MS = 10000, MIN_SCORE = 70, COMBO_MS = 3000;

    const aC = document.createElement('canvas'); aC.width = AW; aC.height = AH;
    const a = aC.getContext('2d', { willReadFrequently: true });
    const fC = document.createElement('canvas'); fC.width = 320; fC.height = 180;
    const fCtx = fC.getContext('2d');
    const noiseTile = (() => {
        const c = document.createElement('canvas'); c.width = c.height = 128;
        const x = c.getContext('2d'), img = x.createImageData(128, 128);
        for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
        x.putImageData(img, 0, 0); return c;
    })();

    const S = {
        running: false, raf: 0, startedAt: 0, lastRender: 0, lastAnalyse: 0, lastFaceTs: 0, faceBusy: false,
        prev: null, noiseEma: 4, lumEma: null, energy: 0, motionPct: 0, blob: null, blobTicks: 0, disturbance: false,
        faces: [], facesTs: 0, events: [], lastEvent: {}, pendingShot: null, shakeUntil: 0, lastTrigger: '',
        mic: null, motion: null, emf: null,
        learning: false, learnTicks: 0, cellHits: null, mask: null, masked: 0, knownShapes: [], prevFaint: null, weak: 0, weakShown: -1, lastWeak: {}, lastAny: {}
    };
    const sens = () => clamp(Number(ui.sens.value) || 5, 1, 10);
    const setStatus = (node, text, good) => { if (node) { node.textContent = text; node.className = `text-[10px] font-mono ${good === true ? 'text-emerald-300' : good === false ? 'text-rose-300' : 'text-slate-400'}`; } };
    const addEnergy = v => { S.energy = clamp(S.energy + v, 0, 100); };
    // score: how strong this sign is, 0-100 (how far above the learned normal, and for how long)
    const trigger = (type, label, detail, now, energy, score) => {
        addEnergy(energy); S.lastTrigger = label;
        if (S.learning) return;                                   // still learning the room: nothing is kept yet
        // two different signs close together make each other stronger
        const combo = Object.keys(S.lastAny).some(k => k !== type && now - S.lastAny[k] < COMBO_MS);
        S.lastAny[type] = now;
        const sc = Math.round(clamp(score + (combo ? 15 : 0), 0, 100));
        if (sc < MIN_SCORE) { if (now - (S.lastWeak[type] || 0) > 2000) { S.lastWeak[type] = now; S.weak++; } return; }      // a weak signal is only counted
        if (now - (S.lastEvent[type] || 0) < EVENT_GAP_MS) return;
        S.lastEvent[type] = now; S.pendingShot = { type, label, detail, ts: now, score: sc };      // the picture is taken after the next drawing
    };
    const overlap = (p, q) => {      // how much two boxes cover each other, 0-1
        const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
        if (w <= 0 || h <= 0) return 0;
        return (w * h) / (p.w * p.h + q.w * q.h - w * h);
    };
    // End of the learning time: spots that moved again and again (a fan, a screen, a curtain) are ignored from now on
    function finishLearning() {
        S.learning = false;
        const need = Math.max(2, S.learnTicks * 0.2);
        S.mask = Array.from(S.cellHits, n => n >= need); S.masked = S.mask.filter(Boolean).length;
        const notes = [];
        if (S.masked) notes.push(`${S.masked} busy spot${S.masked > 1 ? 's' : ''} ignored`);
        if (S.knownShapes.length) notes.push(`${S.knownShapes.length} face-like pattern${S.knownShapes.length > 1 ? 's' : ''} ignored`);
        setStatus(ui.status, S.masked > GX * GY / 2 ? 'Watching, but the room is very busy: too much moves all the time. Try a quieter view.'
            : `Watching. Room learned${notes.length ? ` (${notes.join(', ')})` : ''}. A picture is kept for alerts of ${MIN_SCORE}% and more.`, true);
    }

    // =====================================================================
    // 1. Measuring: movement, light, faint face-like shapes, optional sensors
    // =====================================================================
    function analyse(now) {
        if (S.learning && now - S.startedAt >= LEARN_MS) finishLearning();
        a.drawImage(videoEl, 0, 0, AW, AH);
        const d = a.getImageData(0, 0, AW, AH).data, N = AW * AH, gray = new Uint8Array(N);
        let sum = 0;
        for (let i = 0; i < N; i++) { const v = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; gray[i] = v; sum += v; }
        const lum = sum / N;
        S.energy *= 0.93;                                   // the meter falls back by itself
        if (S.prev) {
            let total = 0; const diff = new Uint8Array(N);
            for (let i = 0; i < N; i++) { const v = Math.abs(gray[i] - S.prev[i]); diff[i] = v; total += v; }
            const meanDiff = total / N;
            // Camera grain in a dark room looks like movement everywhere: learn how big it is and stay above it
            S.noiseEma += (meanDiff - S.noiseEma) * (meanDiff < S.noiseEma ? 0.3 : 0.02);
            const thr = Math.max(9, S.noiseEma * 3.2) * (1.6 - sens() * 0.11);
            let activePx = 0, x0 = GX, y0 = GY, x1 = -1, y1 = -1, cells = 0;
            const cw = AW / GX, ch = AH / GY;
            for (let cy = 0; cy < GY; cy++) for (let cx = 0; cx < GX; cx++) {
                let n = 0;
                for (let y = cy * ch; y < (cy + 1) * ch; y++) for (let x = cx * cw; x < (cx + 1) * cw; x++) if (diff[y * AW + x] > thr) n++;
                const busy = n >= cw * ch * 0.25, c = cy * GX + cx;
                if (S.learning) { if (busy) S.cellHits[c]++; }
                else if (S.mask && S.mask[c]) continue;                // a spot that always moves in this room
                activePx += n;
                if (busy) { cells++; if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy; }
            }
            S.motionPct = 100 * activePx / N;
            if (S.learning) S.learnTicks++;
            const lumJump = S.lumEma !== null && Math.abs(lum - S.lumEma) > 14;
            S.disturbance = S.motionPct > 45 || lumJump;      // the WHOLE picture changed: a light, or the camera moved
            const deviceMoving = now < S.shakeUntil;
            if (S.disturbance) {
                S.blob = null; S.blobTicks = 0;
                if (!deviceMoving) trigger('light', lumJump ? 'Light change' : 'Big disturbance', lumJump ? `brightness ${Math.round(S.lumEma)} → ${Math.round(lum)}` : `${Math.round(S.motionPct)}% of the picture changed`, now, 8, lumJump ? 55 + Math.min(45, (Math.abs(lum - S.lumEma) - 14) * 2.5) : 50 + Math.min(40, S.motionPct - 45));
            } else if (cells >= 1 && !deviceMoving) {
                S.blob = { x: x0 / GX, y: y0 / GY, w: (x1 - x0 + 1) / GX, h: (y1 - y0 + 1) / GY, ts: now };
                S.blobTicks++;
                addEnergy(clamp(1 + S.motionPct * 0.4, 1, 6));
                if (S.blobTicks >= 2) trigger('move', 'Movement', `${S.motionPct.toFixed(1)}% of the picture, ${cells} zone${cells > 1 ? 's' : ''}`, now, 4, 25 + 5 * Math.min(S.blobTicks, 8) + Math.min(35, S.motionPct * 5));      // small and short = weak: it must last about a second, or be bigger
            } else S.blobTicks = 0;
        }
        S.prev = gray;
        S.lumEma = S.lumEma === null ? lum : S.lumEma + (lum - S.lumEma) * 0.1;

        // Optional sensors
        if (S.mic) {
            S.mic.an.getByteTimeDomainData(S.mic.buf);
            let sq = 0; for (let i = 0; i < S.mic.buf.length; i++) { const v = (S.mic.buf[i] - 128) / 128; sq += v * v; }
            const rms = Math.sqrt(sq / S.mic.buf.length);
            S.mic.level = rms;
            if (S.mic.floor === null) S.mic.floor = rms;
            const loudAt = Math.max(S.mic.floor * 3, S.mic.floor + 0.03) * (1.5 - sens() * 0.08), loud = rms > loudAt;
            if (loud && S.mic.warm > 8) trigger('sound', 'Sound', `level ${(rms * 100).toFixed(1)} (quiet level ${(S.mic.floor * 100).toFixed(1)})`, now, 12, 45 + Math.min(55, (rms / loudAt - 1) * 40));
            S.mic.floor += (rms - S.mic.floor) * (rms < S.mic.floor ? 0.2 : 0.02); S.mic.warm++;
        }
        if (S.motion && S.motion.bump) {
            const b = S.motion.bump; S.motion.bump = 0;
            if (now > S.shakeUntil) trigger('bump', 'Vibration', `a small knock was felt (${b.toFixed(2)})`, now, 8, 60 + Math.min(40, b * 15));
        }
        if (S.emf && S.emf.spike) {
            const sp = S.emf.spike; S.emf.spike = 0;
            trigger('emf', 'Magnetic change', `${sp.toFixed(1)} µT away from the usual ${S.emf.base.toFixed(0)} µT`, now, 18, 60 + Math.min(40, sp));
        }
        if (ui.faces.checked && !S.faceBusy && (now - S.lastFaceTs) >= FACE_MS) lookForFaintFaces(now);
        updatePanel(now);
    }

    // The face finder with a very low limit: it then also reports faint face-like shapes (shadows, curtains, patterns)
    async function lookForFaintFaces(now) {
        if (typeof faceapi === 'undefined' || !modelLoaded.tinyFace) return;
        S.faceBusy = true; S.lastFaceTs = now;
        try {
            fCtx.drawImage(videoEl, 0, 0, fC.width, fC.height);
            const limit = clamp(0.20 - sens() * 0.012, 0.07, 0.2);
            const dets = await faceapi.detectAllFaces(fC, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: limit }));
            if (!S.running) return;
            const t = Date.now();
            S.faces = (dets || []).slice(0, 6).map(dt => ({ x: dt.box.x / fC.width, y: dt.box.y / fC.height, w: dt.box.width / fC.width, h: dt.box.height / fC.height, score: dt.score, living: dt.score >= 0.5 }));
            S.facesTs = t;
            const faintAll = S.faces.filter(f => !f.living);
            if (S.learning) {      // patterns that look like a face in this room (a poster, a curtain fold): remember where they are
                faintAll.forEach(f => { if (S.knownShapes.length < 12 && !S.knownShapes.some(k => overlap(k, f) > 0.3)) S.knownShapes.push({ x: f.x, y: f.y, w: f.w, h: f.h }); });
                return;
            }
            const faint = faintAll.filter(f => !S.knownShapes.some(k => overlap(k, f) > 0.3)).sort((p, q) => q.score - p.score)[0];
            const again = Boolean(faint && S.prevFaint && overlap(S.prevFaint, faint) > 0.3);      // at the same place as in the look before
            S.prevFaint = faint || null;
            if (faint && t > S.shakeUntil) trigger('face', 'Face-like shape', `a faint "face" (${Math.round(faint.score * 100)}% sure) where no clear person is`, t, 22, 25 + faint.score * 150 + (again ? 10 : 0));
        } catch (_) { /* the search is optional */ } finally { S.faceBusy = false; }
    }

    // =====================================================================
    // 2. Drawing: night-vision picture, marks and the small display on top
    // =====================================================================
    function render(now) {
        const r = cameraStage.getBoundingClientRect();
        if (r.width < 20 || r.height < 20) return;
        const W = Math.min(640, Math.round(r.width)), H = Math.max(1, Math.round(W * r.height / r.width));
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        const vw = videoEl.videoWidth || 640, vh = videoEl.videoHeight || 480;
        // same "Fill" / "Fit" rule as the normal camera picture
        const fill = frameFit !== 'contain', scale = (((W / H) > (vw / vh)) === fill) ? W / vw : H / vh;
        const dw = vw * scale, dh = vh * scale, ox = (W - dw) / 2, oy = (H - dh) / 2;
        const px = nx => (isMirrored ? W - (ox + nx * dw) : ox + nx * dw), py = ny => oy + ny * dh;
        const night = ui.night.checked;

        g.save(); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
        if (isMirrored) { g.translate(W, 0); g.scale(-1, 1); }
        if (night) g.filter = 'grayscale(1) brightness(1.7) contrast(1.25)';
        g.drawImage(videoEl, ox, oy, dw, dh);
        g.restore(); g.filter = 'none';
        if (night) {
            g.globalCompositeOperation = 'multiply'; g.fillStyle = '#3dff7a'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over';
            g.globalAlpha = 0.10;
            const nx0 = -Math.floor(Math.random() * 128), ny0 = -Math.floor(Math.random() * 128);
            for (let y = ny0; y < H; y += 128) for (let x = nx0; x < W; x += 128) g.drawImage(noiseTile, x, y);
            g.globalAlpha = 1;
            const sy = ((now / 9) % (H + 60)) - 30, grad = g.createLinearGradient(0, sy - 30, 0, sy + 30);
            grad.addColorStop(0, 'rgba(120,255,170,0)'); grad.addColorStop(0.5, 'rgba(120,255,170,0.16)'); grad.addColorStop(1, 'rgba(120,255,170,0)');
            g.fillStyle = grad; g.fillRect(0, sy - 30, W, 60);
            const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
            vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.6)');
            g.fillStyle = vg; g.fillRect(0, 0, W, H);
        }

        const ink = night ? '#b6ffd0' : '#a78bfa';
        const tag = (text, x, y, color) => {
            g.font = '700 11px ui-monospace, Menlo, Consolas, monospace';
            const tw = g.measureText(text).width + 10, tx = clamp(x, 4, Math.max(4, W - tw - 4)), ty = clamp(y, 4, H - 20);
            g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(tx, ty, tw, 16);
            g.fillStyle = color; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(text, tx + 5, ty + 8.5);
        };
        // where something moved: a shaky outline
        if (S.blob && (now - S.blob.ts) < 700) {
            const b = S.blob, xa = px(b.x), xb = px(b.x + b.w), bx = Math.min(xa, xb), bw = Math.abs(xb - xa), by = py(b.y), bh = b.h * dh;
            const j = () => (Math.random() - 0.5) * 5;
            g.strokeStyle = ink; g.lineWidth = 2; g.setLineDash([7, 5]);
            g.strokeRect(bx + j(), by + j(), bw + j(), bh + j()); g.setLineDash([]);
            tag('MOVEMENT', bx, by - 18, ink);
        }
        // faces: a clear face is a living person, a faint one is "something"
        if ((Date.now() - S.facesTs) < 2400) {
            S.faces.forEach(f => {
                const xa = px(f.x), xb = px(f.x + f.w), fx = Math.min(xa, xb), fw = Math.abs(xb - xa), fy = py(f.y), fh = f.h * dh;
                if (f.living) {
                    g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.5; g.strokeRect(fx, fy, fw, fh);
                    tag('LIVING PERSON', fx, fy - 18, '#ffffff');
                } else {
                    const pulse = 1 + 0.12 * Math.sin(now / 130), rad = Math.max(fw, fh) * 0.62 * pulse;
                    g.strokeStyle = '#fca5a5'; g.lineWidth = 2; g.setLineDash([4, 6]);
                    g.beginPath(); g.arc(fx + fw / 2, fy + fh / 2, rad, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
                    tag(`FACE-LIKE SHAPE ${Math.round(f.score * 100)}%`, fx, fy - rad * 0.5 - 18, '#fca5a5');
                }
            });
        }
        // small display: watching time, energy meter
        const secs = Math.floor((Date.now() - S.startedAt) / 1000), mm = String(Math.floor(secs / 60)).padStart(2, '0'), ss = String(secs % 60).padStart(2, '0');
        tag(`${Math.floor(now / 500) % 2 ? '●' : '○'} ${S.learning ? 'LEARNING THE ROOM' : 'WATCHING'} ${mm}:${ss}`, 8, 8, ink);
        const e = Math.round(S.energy), etxt = `ENERGY ${e}%`;
        g.font = '700 11px ui-monospace, Menlo, Consolas, monospace';
        tag(etxt, W - g.measureText(etxt).width - 18, 8, e >= 70 ? '#fca5a5' : e >= 40 ? '#fde68a' : ink);
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(8, H - 14, W - 16, 6);
        g.fillStyle = e >= 70 ? '#f87171' : e >= 40 ? '#fbbf24' : '#34d399'; g.fillRect(8, H - 14, (W - 16) * e / 100, 6);
        if (Date.now() < S.shakeUntil) tag('HOLD THE PHONE STILL', W / 2 - 70, H - 36, '#fde68a');

        // an alert asked for a picture: take it now, with the marks on it
        if (S.pendingShot) {
            const ev = S.pendingShot; S.pendingShot = null;
            try { ev.thumb = canvas.toDataURL('image/jpeg', 0.72); } catch (_) { ev.thumb = null; }
            S.events.unshift(ev); if (S.events.length > MAX_EVENTS) S.events.pop();
            renderLog();
        }
    }

    function updatePanel(now) {
        const e = Math.round(S.energy);
        ui.bar.style.width = `${e}%`;
        ui.bar.className = `h-full rounded-full transition-all duration-200 ${e >= 70 ? 'bg-rose-500' : e >= 40 ? 'bg-amber-400' : 'bg-emerald-400'}`;
        ui.energyVal.textContent = `${e}%`;
        ui.energyLabel.textContent = e >= 70 ? 'ACTIVITY!' : e >= 40 ? 'A presence...?' : e >= 15 ? 'Something stirs' : 'Quiet';
        const parts = [`movement ${S.motionPct.toFixed(1)}%`, `picture grain ${S.noiseEma.toFixed(1)}`];
        if (ui.faces.checked) parts.push(modelLoaded.tinyFace ? `shapes ${(Date.now() - S.facesTs) < 2400 ? S.faces.filter(f => !f.living).length : 0}` : 'shape finder loading');
        if (S.mic) parts.push(`sound ${(S.mic.level * 100).toFixed(1)}`);
        if (S.emf && S.emf.base) parts.push(`magnetic ${S.emf.now.toFixed(0)} µT`);
        if (now < S.shakeUntil) parts.push('device moving');
        ui.readout.textContent = parts.join('  •  ');
        if (S.learning) setStatus(ui.status, `Learning the room: ${Math.max(0, Math.ceil((LEARN_MS - (now - S.startedAt)) / 1000))} s. Keep the camera still and stay out of the picture.`, null);
        if (S.weak !== S.weakShown) renderCount();
    }

    function renderCount() {
        S.weakShown = S.weak;
        ui.logCount.textContent = `${S.events.length} alert${S.events.length === 1 ? '' : 's'}${S.weak ? ` • ${S.weak} weak signal${S.weak === 1 ? '' : 's'} ignored` : ''}`;
    }
    function renderLog() {
        renderCount();
        ui.log.innerHTML = '';
        if (!S.events.length) { ui.log.innerHTML = `<p class="col-span-full text-xs text-slate-500">No alerts yet. After Start the room is learned for ${LEARN_MS / 1000} seconds; then leave it quiet. Only alerts of ${MIN_SCORE}% and more are kept.</p>`; return; }
        S.events.forEach(ev => {
            const card = document.createElement('div'); card.className = 'rounded-xl border border-slate-800 bg-slate-950 p-1.5 flex flex-col gap-1';
            const time = new Date(ev.ts).toLocaleTimeString();
            if (ev.thumb) { const img = document.createElement('img'); img.src = ev.thumb; img.alt = ev.label; img.className = 'w-full aspect-video object-cover rounded-lg'; card.appendChild(img); }
            const t = document.createElement('p'); t.className = 'text-[11px] font-bold text-emerald-200'; t.textContent = `${time} • ${ev.label}${ev.score ? ` • ${ev.score}%` : ''}`;
            const dsc = document.createElement('p'); dsc.className = 'text-[10px] text-slate-400 leading-snug'; dsc.textContent = ev.detail;
            card.append(t, dsc);
            if (ev.thumb) {
                const link = document.createElement('a'); link.href = ev.thumb; link.download = `ghost-alert-${new Date(ev.ts).toISOString().replace(/[:.]/g, '-')}.jpg`;
                link.className = 'text-[10px] font-semibold text-indigo-300 hover:text-indigo-200'; link.textContent = 'Save picture';
                card.appendChild(link);
            }
            ui.log.appendChild(card);
        });
    }

    // =====================================================================
    // 3. Start / stop and the loop
    // =====================================================================
    function loop() {
        if (!S.running) return;
        if (!currentStream) { stop(); showToast('Ghost Detector stopped: the camera is off.', 'info'); return; }
        const now = performance.now();
        if (videoEl.readyState >= 2) {
            if (now - S.lastAnalyse >= ANALYSE_MS) { S.lastAnalyse = now; try { analyse(Date.now()); } catch (_) { /* one bad frame is skipped */ } }
            if (now - S.lastRender >= RENDER_MS) { S.lastRender = now; try { render(now); } catch (_) { /* one bad frame is skipped */ } }
        }
        S.raf = requestAnimationFrame(loop);
    }
    function start() {
        if (S.running) return;
        if (!currentStream) { showToast('Start the camera first, then start the Ghost Detector.', 'warn'); return; }
        S.running = true; S.startedAt = Date.now(); S.prev = null; S.lumEma = null; S.energy = 0; S.blob = null; S.faces = []; S.lastEvent = {}; S.noiseEma = 4;
        S.learning = true; S.learnTicks = 0; S.cellHits = new Uint16Array(GX * GY); S.mask = null; S.masked = 0; S.knownShapes = []; S.prevFaint = null; S.weak = 0; S.lastWeak = {}; S.lastAny = {};
        canvas.classList.remove('hidden');
        startBtn.textContent = 'Stop Watching'; startBtn.className = startBtn.className.replace('bg-emerald-600 hover:bg-emerald-500', 'bg-rose-600 hover:bg-rose-500');
        setStatus(ui.status, `Learning the room: ${LEARN_MS / 1000} s. Keep the camera still and stay out of the picture.`, null);
        if (ui.faces.checked && !modelLoaded.tinyFace) ensureModels(['tinyFace']).catch(() => {});      // only the small face finder
        S.raf = requestAnimationFrame(loop);
    }
    function stop() {
        if (!S.running) return;
        S.running = false; if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0;
        canvas.classList.add('hidden');
        startBtn.textContent = 'Start Watching'; startBtn.className = startBtn.className.replace('bg-rose-600 hover:bg-rose-500', 'bg-emerald-600 hover:bg-emerald-500');
        setStatus(ui.status, 'Stopped.', null);
        stopMic(); stopMotion(); stopEmf();
        ui.bar.style.width = '0%'; ui.energyVal.textContent = '0%'; ui.energyLabel.textContent = 'Off'; ui.readout.textContent = '';
    }

    // =====================================================================
    // 4. Optional sensors - each one asks for permission only when its button is pressed
    // =====================================================================
    async function toggleMic() {
        if (S.mic) { stopMic(); return; }
        if (!S.running) { showToast('Start watching first.', 'warn'); return; }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setStatus(ui.micStatus, 'not available in this browser', false); return; }
        try {
            setStatus(ui.micStatus, 'asking for permission...', null);
            const st = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            const Ctor = window.AudioContext || window.webkitAudioContext, ac = new Ctor(), an = ac.createAnalyser();
            an.fftSize = 512; ac.createMediaStreamSource(st).connect(an);
            S.mic = { st, ac, an, buf: new Uint8Array(an.fftSize), floor: null, level: 0, warm: 0 };
            setStatus(ui.micStatus, 'ON — listening for sudden sounds (nothing is recorded)', true); ui.micBtn.textContent = 'Microphone: ON';
        } catch (err) {
            setStatus(ui.micStatus, err && err.name === 'NotAllowedError' ? 'blocked — allow the microphone for this site' : 'no microphone found', false);
        }
    }
    function stopMic() {
        if (!S.mic) return;
        try { S.mic.st.getTracks().forEach(t => t.stop()); S.mic.ac.close(); } catch (_) { /* already closed */ }
        S.mic = null; setStatus(ui.micStatus, 'off', null); ui.micBtn.textContent = 'Use Microphone';
    }

    function onDeviceMotion(e) {
        const m = S.motion, acc = e.accelerationIncludingGravity;
        if (!m || !acc || acc.x === null) return;
        const mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0), now = Date.now();
        if (m.prev !== null) {
            const delta = Math.abs(mag - m.prev);
            if (delta > 1.2) { S.shakeUntil = now + 900; m.stillSince = now; }                 // the phone itself is being moved
            else if (delta > 0.25 && (now - m.stillSince) > 3000) { m.bump = delta; m.stillSince = now; }   // a small knock while lying still
        }
        if (!m.got) { m.got = true; setStatus(ui.motionStatus, 'ON — alerts pause while the phone moves; small knocks are reported', true); }
        m.prev = mag;
    }
    async function toggleMotion() {
        if (S.motion) { stopMotion(); return; }
        if (!S.running) { showToast('Start watching first.', 'warn'); return; }
        const DME = window.DeviceMotionEvent;
        if (typeof DME === 'undefined') { setStatus(ui.motionStatus, 'not available in this browser', false); return; }
        try {
            if (typeof DME.requestPermission === 'function') {       // iPhone asks the user
                setStatus(ui.motionStatus, 'asking for permission...', null);
                if ((await DME.requestPermission()) !== 'granted') { setStatus(ui.motionStatus, 'blocked — allow Motion & Orientation for this site', false); return; }
            }
            S.motion = { prev: null, got: false, bump: 0, stillSince: Date.now() };
            window.addEventListener('devicemotion', onDeviceMotion);
            setStatus(ui.motionStatus, 'ON — waiting for the sensor...', null); ui.motionBtn.textContent = 'Motion Sensor: ON';
            setTimeout(() => { if (S.motion && !S.motion.got) setStatus(ui.motionStatus, 'no data — this device has no motion sensor', false); }, 2500);
        } catch (_) { setStatus(ui.motionStatus, 'not available on this device', false); }
    }
    function stopMotion() {
        if (!S.motion) return;
        window.removeEventListener('devicemotion', onDeviceMotion);
        S.motion = null; S.shakeUntil = 0; setStatus(ui.motionStatus, 'off', null); ui.motionBtn.textContent = 'Use Motion Sensor';
    }

    function toggleEmf() {
        if (S.emf) { stopEmf(); return; }
        if (!S.running) { showToast('Start watching first.', 'warn'); return; }
        if (!('Magnetometer' in window)) { setStatus(ui.emfStatus, 'not available in this browser (some Android phones with Chrome only)', false); return; }
        try {
            const sensor = new window.Magnetometer({ frequency: 10 });
            S.emf = { sensor, base: 0, now: 0, spike: 0, n: 0 };
            sensor.addEventListener('reading', () => {
                const m = S.emf; if (!m) return;
                const v = Math.hypot(sensor.x || 0, sensor.y || 0, sensor.z || 0);
                m.now = v; m.n++;
                if (m.n === 1) { m.base = v; setStatus(ui.emfStatus, 'ON — watching the magnetic field', true); }
                const dev = Math.abs(v - m.base);
                if (m.n > 20 && dev > Math.max(6, 14 - sens())) m.spike = dev;
                m.base += (v - m.base) * 0.02;
            });
            sensor.addEventListener('error', ev => {
                setStatus(ui.emfStatus, ev.error && ev.error.name === 'NotAllowedError' ? 'blocked — allow sensors for this site' : 'this device has no magnetic sensor the browser can use', false);
                stopEmf(true);
            });
            sensor.start();
            setStatus(ui.emfStatus, 'starting...', null); ui.emfBtn.textContent = 'Magnetic Sensor: ON';
        } catch (_) { S.emf = null; setStatus(ui.emfStatus, 'not available on this device', false); }
    }
    function stopEmf(keepText) {
        if (!S.emf) return;
        try { S.emf.sensor.stop(); } catch (_) { /* never started */ }
        S.emf = null; ui.emfBtn.textContent = 'Use Magnetic Sensor';
        if (!keepText) setStatus(ui.emfStatus, 'off', null);
    }

    // =====================================================================
    // 5. Buttons
    // =====================================================================
    startBtn.addEventListener('click', () => (S.running ? stop() : start()));
    ui.sens.addEventListener('input', () => { ui.sensVal.textContent = String(sens()); });
    ui.faces.addEventListener('change', () => { if (ui.faces.checked && S.running && !modelLoaded.tinyFace) ensureModels(['tinyFace']).catch(() => {}); if (!ui.faces.checked) S.faces = []; });
    ui.micBtn.addEventListener('click', () => { toggleMic(); });
    ui.motionBtn.addEventListener('click', () => { toggleMotion(); });
    ui.emfBtn.addEventListener('click', toggleEmf);
    ui.clearBtn.addEventListener('click', () => { S.events = []; S.weak = 0; renderLog(); });
    // Leaving the tab switches the Ghost Detector off, so it can never disturb the other tabs
    document.querySelectorAll('.studio-tab-btn').forEach(btn => btn.addEventListener('click', () => { if (btn.dataset.tab !== 'tab-ghost') stop(); }));
    renderLog();

    // read-only peek for checks
    window.ghostDetector = { get state() { return { running: S.running, energy: Math.round(S.energy), motionPct: +S.motionPct.toFixed(2), shapes: S.faces.length, alerts: S.events.length, lastAlert: S.events[0] ? S.events[0].label : '', learning: S.learning, masked: S.masked, knownShapes: S.knownShapes.length, weak: S.weak, scores: S.events.map(e => e.score), withPicture: S.events.filter(e => e.thumb).length, mic: Boolean(S.mic), motion: Boolean(S.motion), emf: Boolean(S.emf) }; } };
})();
