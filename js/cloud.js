// Camera Studio - cloud.js
// Cloud account: sign in, then the saved people are also kept in the cloud (server file: api/account.js)
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 22. CLOUD ACCOUNT & SYNC
// The browser stays the working copy (IndexedDB). When signed in, the whole list of saved people is
// loaded from the cloud at start, joined with what this browser has, and saved back after changes.
//
// END-TO-END ENCRYPTION: the list is encrypted HERE, before it is uploaded (AES-256-GCM, random data key).
// The password is turned into two keys: a "lock key" that never leaves the browser and locks the data
// key, and a "login key" that is sent to the server in place of the password. So the server and the
// store only ever hold scrambled data - without the password a copy of them is useless.
// =========================================================================
const CLOUD_API = 'api/account';
const CLOUD_STATE_KEY = 'camera_studio_cloud_v1';
const CLOUD_SAVE_DELAY_MS = 30000;          // save this long after the last change...
const CLOUD_SAVE_MIN_GAP_MS = 180000;       // ...but not more often than this (the free store counts saves)
const CLOUD_KDF_ROUNDS = 600000;            // PBKDF2 rounds: makes guessing passwords slow
const CLOUD_MAGIC = [0x43, 0x53, 0x45, 0x31];   // "CSE1" = Camera Studio Encrypted, format 1
const CLOUD_STRONG_PASSWORD = 10;           // shorter passwords get a warning (a new one must be this long)
const CLOUD_OWNER_KEY = 'camera_studio_cloud_owner_v1';   // whose saved people are in this browser
// The login screen in front of the app. Where there is no cloud (a local file, localhost, a page that is
// not https) the app opens without it; "?gate=1" switches it on there for testing. Same rule as in index.html.
const CLOUD_GATE = !(location.protocol === 'file:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || !window.isSecureContext) || /[?&]gate=1/.test(location.search);

const cloudStatusBadge = el('cloudStatusBadge'), cloudStatusText = el('cloudStatusText'), cloudHint = el('cloudHint');
const cloudLoginForm = el('cloudLoginForm'), cloudUserInput = el('cloudUserInput'), cloudPassInput = el('cloudPassInput'), cloudLoginBtn = el('cloudLoginBtn');
const cloudSignedInRow = el('cloudSignedInRow'), cloudSyncBtn = el('cloudSyncBtn'), cloudPasswordBtn = el('cloudPasswordBtn'), cloudLogoutBtn = el('cloudLogoutBtn');
const cloudGate = el('cloudGate'), cloudGateForm = el('cloudGateForm'), cloudGateUser = el('cloudGateUser'), cloudGatePass = el('cloudGatePass'), cloudGateBtn = el('cloudGateBtn'), cloudGateStatus = el('cloudGateStatus');
const cloudPasswordForm = el('cloudPasswordForm'), cloudOldPass = el('cloudOldPass'), cloudNewPass = el('cloudNewPass'), cloudNewPass2 = el('cloudNewPass2'), cloudShowPass = el('cloudShowPass'), cloudPasswordSaveBtn = el('cloudPasswordSaveBtn'), cloudPasswordCancelBtn = el('cloudPasswordCancelBtn'), cloudPasswordMsg = el('cloudPasswordMsg');
const cloudUserChip = el('cloudUserChip'), cloudUserChipName = el('cloudUserChipName'), cloudHeaderLogoutBtn = el('cloudHeaderLogoutBtn');

// token: the sign-in | etag: the cloud version this browser last saw | names: who was in it |
// dirty: this browser has changes the cloud does not have yet | syncedAt: when they last agreed |
// key: the data key (base64) - kept here like the saved people themselves, so the device stays signed in |
// weak: the password is short, so the encryption is easy to break by guessing
let cloudState = { token: null, username: null, etag: null, names: null, dirty: false, syncedAt: 0, key: null, weak: false };
let cloudBusy = false, cloudApplying = false, cloudSaveTimer = null, cloudLastSaveTs = 0, cloudSaveAgain = false, cloudKeyCache = null;
let cloudIncomingSettings = null, cloudSettingsApplying = false;      // settings that follow the login (see cloudSettingsGet)

function cloudLoadState() {
    try { const s = JSON.parse(localStorage.getItem(CLOUD_STATE_KEY) || 'null'); if (s && typeof s === 'object') { cloudState = Object.assign(cloudState, s); if (!(typeof s.token === 'string' && typeof s.key === 'string')) cloudState.token = cloudState.key = null; } } catch (_) {}
}
function cloudStoreState() { try { localStorage.setItem(CLOUD_STATE_KEY, JSON.stringify(cloudState)); } catch (_) {} }
function cloudForgetSignIn() {
    cloudState = { token: null, username: cloudState.username, etag: null, names: null, dirty: false, syncedAt: 0, key: null, weak: false };
    cloudKeyCache = null; clearTimeout(cloudSaveTimer); cloudSaveTimer = null; cloudStoreState();
}

function cloudSetStatus(text, tone) {
    const signedIn = !!cloudState.token;
    cloudLoginForm.classList.toggle('hidden', signedIn);
    cloudSignedInRow.classList.toggle('hidden', !signedIn);
    if (!signedIn) cloudPasswordForm.classList.add('hidden');
    cloudStatusBadge.textContent = signedIn ? `Signed in: ${cloudState.username}` : 'Not signed in';
    cloudStatusBadge.className = `px-2 py-0.5 rounded-full border text-[10px] font-bold ${signedIn ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300' : 'bg-slate-800 border-slate-700 text-slate-300'}`;
    cloudStatusText.textContent = text || (signedIn ? '' : 'Sign in to keep your saved people in the cloud and get them on every device.');
    cloudStatusText.className = `text-[11px] ${tone === 'bad' ? 'text-rose-300' : (tone === 'good' ? 'text-emerald-300' : 'text-slate-400')}`;
    const weak = signedIn && cloudState.weak;
    cloudHint.textContent = weak ? '⚠ Your password is short. The encryption is only as strong as the password - a short one can be guessed. Use "Change password" (10 letters or more).'
        : '🔒 Encrypted on this device with your password before upload. Nobody else can read it - and if you forget the password, the cloud copy cannot be opened.';
    cloudHint.className = `text-[10px] ${weak ? 'text-amber-300 font-semibold' : 'text-slate-500'}`;
    // the login screen covers the app whenever nobody is signed in
    const gated = CLOUD_GATE && !signedIn, wasGated = cloudGate.style.display !== 'none';
    cloudGate.style.display = gated ? 'flex' : 'none';
    el('appRoot').inert = gated;                                   // no clicks, no Tab key into the app behind it
    document.documentElement.style.overflow = gated ? 'hidden' : '';
    cloudGateStatus.textContent = text || '';
    cloudGateStatus.className = `text-xs ${tone === 'bad' ? 'text-rose-300' : 'text-slate-400'}`;
    if (gated && !wasGated) { if (currentStream) stopCamera(); if (cloudState.username) cloudGateUser.value = cloudState.username; }
    cloudUserChip.classList.toggle('hidden', !signedIn);
    cloudUserChipName.textContent = signedIn ? `👤 ${cloudState.username}` : '';
}
const cloudClock = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

async function cloudRequest(method, action, opts = {}) {
    const headers = {};
    if (cloudState.token && !opts.noAuth) headers.Authorization = `Bearer ${cloudState.token}`;
    if (opts.baseEtag) headers['X-Base-Etag'] = opts.baseEtag;
    let body;
    if (opts.json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
    else if (opts.bytes) { headers['Content-Type'] = 'application/octet-stream'; body = opts.bytes; }
    let res;
    try { res = await fetch(`${CLOUD_API}?action=${action}`, { method, headers, body, cache: 'no-store' }); }
    catch (_) { throw new Error('No connection to the cloud.'); }
    // A plain file server (or the page opened as a file) has no /api: say so instead of a strange error
    if (res.status === 404 || res.status === 405 || (res.headers.get('content-type') || '').includes('text/html')) throw new Error('The cloud works only on the Vercel site.');
    return res;
}
async function cloudErrorText(res) { try { return (await res.json()).error || `Error ${res.status}`; } catch (_) { return `Error ${res.status}`; } }

// ---- keys ----
const cloudB64 = bytes => btoa(String.fromCharCode(...bytes));
const cloudUnB64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const cloudCryptoReady = () => Boolean(window.crypto && window.crypto.subtle);
// password -> lockKey (stays here, locks the data key) + loginKey (sent to the server in place of the password).
// The same steps are in tools/add-user.js.
async function cloudDeriveKeys(username, password) {
    const enc = new TextEncoder(), subtle = window.crypto.subtle;
    const salt = await subtle.digest('SHA-256', enc.encode(`camera-studio|v1|${username}`));
    const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: CLOUD_KDF_ROUNDS }, base, 512));
    return { lockKey: await subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
        loginKey: Array.from(bits.slice(32), b => b.toString(16).padStart(2, '0')).join('') };
}
// the data key as it is kept with the login: 12-byte iv + the key encrypted with the lock key (base64)
async function cloudLockDataKey(lockKey, rawKey) {
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const locked = new Uint8Array(await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lockKey, rawKey));
    const out = new Uint8Array(12 + locked.length); out.set(iv); out.set(locked, 12);
    return cloudB64(out);
}
async function cloudUnlockDataKey(lockKey, wrappedKey) {
    const all = cloudUnB64(wrappedKey);
    return new Uint8Array(await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, lockKey, all.slice(12)));
}
async function cloudDataKey() {
    if (!cloudKeyCache) cloudKeyCache = await window.crypto.subtle.importKey('raw', cloudUnB64(cloudState.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return cloudKeyCache;
}
const cloudAad = () => new TextEncoder().encode(`camera-studio|data|v1|${cloudState.username}`);   // ties a file to its owner

// ---- packing: the whole list as JSON (numbers cut to 6 decimals) -> gzip -> AES-256-GCM ----
// The upload is: "CSE1" + 12-byte iv + encrypted bytes. Names, face numbers and pictures are all inside.
async function cloudPack(profiles) {
    const data = { v: 1, savedAt: new Date().toISOString(), settings: cloudSettingsGet(), profiles: profiles.map(p => ({
        name: p.name, enabled: p.enabled !== false, colorIdx: p.colorIdx, baselineEAR: p.baselineEAR, restingBaseline: p.restingBaseline || null,
        moodMemory: p.moodMemory || null, group: p.group || '', note: p.note || '', descriptors: p.descriptors.map(d => d.map(n => Math.round(n * 1e6) / 1e6)), samplesMeta: p.samplesMeta, updatedAt: p.updatedAt
    })) };
    let bytes = new TextEncoder().encode(JSON.stringify(data));
    if (typeof CompressionStream === 'function') bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const secret = new Uint8Array(await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: cloudAad() }, await cloudDataKey(), bytes));
    const out = new Uint8Array(16 + secret.length); out.set(CLOUD_MAGIC); out.set(iv, 4); out.set(secret, 16);
    return out;
}
async function cloudUnpack(buffer) {
    const all = new Uint8Array(buffer);
    let bytes;
    try {
        if (all.length < 33 || CLOUD_MAGIC.some((b, i) => all[i] !== b)) throw new Error('not encrypted');
        bytes = new Uint8Array(await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(4, 16), additionalData: cloudAad() }, await cloudDataKey(), all.slice(16)));
    } catch (_) { const err = new Error('The cloud copy cannot be opened with this password. Press "Sync now" to replace it.'); err.cannotOpen = true; throw err; }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const data = JSON.parse(new TextDecoder().decode(bytes));
    cloudIncomingSettings = (data && data.settings && typeof data.settings === 'object' && Number.isFinite(data.settings.at)) ? data.settings : null;
    const list = (data && Array.isArray(data.profiles)) ? data.profiles : [];
    const isVec = d => Array.isArray(d) && d.length === 128 && d.every(n => typeof n === 'number' && Number.isFinite(n));
    const out = [];
    list.forEach(item => {
        if (!item || typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.descriptors)) return;
        const descriptors = [], samplesMeta = [];
        item.descriptors.forEach((d, i) => {
            if (!isVec(d) || descriptors.length >= PROFILE_MAX_SAMPLES) return;
            const m = (Array.isArray(item.samplesMeta) && item.samplesMeta[i] && typeof item.samplesMeta[i] === 'object') ? Object.assign({}, item.samplesMeta[i]) : null;
            if (m && !(typeof m.thumb === 'string' && m.thumb.startsWith('data:image/'))) m.thumb = null;
            descriptors.push(d); samplesMeta.push(m || { quality: 'Imported', pose: 'Front', sharpness: null, brightness: null, thumb: null, source: 'import', createdAt: new Date().toISOString() });
        });
        if (!descriptors.length || out.some(p => p.nameLower === item.name.trim().toLowerCase())) return;
        out.push(normalizeProfile({ name: item.name.trim().slice(0, 60), descriptors, samplesMeta, enabled: item.enabled, colorIdx: item.colorIdx, baselineEAR: item.baselineEAR,
            restingBaseline: item.restingBaseline, moodMemory: item.moodMemory, group: item.group, note: item.note, updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString() }, out.length));
    });
    return out;
}

// ---- settings that follow the login: they travel inside the same encrypted file ----
// What: the saved startup choices, the People Watch alert choices and the "different people" answers.
// The copy that was changed last wins (one time stamp for the whole set).
const CLOUD_SETTINGS_AT_KEY = 'camera_studio_settings_at_v1';
function cloudSettingsAt() { try { return Number(localStorage.getItem(CLOUD_SETTINGS_AT_KEY)) || 0; } catch (_) { return 0; } }
function cloudSettingsGet() {
    const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } };
    return { at: cloudSettingsAt(), startup: read(STORAGE_KEYS.STARTUP_DEFAULTS), alerts: read(VISITS_CFG_KEY), notSame: read(DOUBLES_KEY) };
}
// Called whenever one of those settings is stored in this browser
function cloudNoteSettingsChange() {
    if (cloudSettingsApplying) return;
    try { localStorage.setItem(CLOUD_SETTINGS_AT_KEY, String(Date.now())); } catch (_) {}
    cloudNoteLocalChange();
}
// Newer settings came from another device
function cloudSettingsApply(s) {
    cloudSettingsApplying = true;
    try {
        if (s.alerts && typeof s.alerts === 'object') visitsApplyCfg(s.alerts);
        if (Array.isArray(s.notSame)) { localStorage.setItem(DOUBLES_KEY, JSON.stringify(s.notSame.filter(x => typeof x === 'string').slice(-500))); doublesLoad(); }
        const incoming = (s.startup && typeof s.startup === 'object' && s.startup.saveStartupEnabled) ? JSON.stringify(s.startup) : null;
        if (incoming !== localStorage.getItem(STORAGE_KEYS.STARTUP_DEFAULTS)) {
            if (incoming) localStorage.setItem(STORAGE_KEYS.STARTUP_DEFAULTS, incoming); else localStorage.removeItem(STORAGE_KEYS.STARTUP_DEFAULTS);
            if (currentStream) showToast('Settings from your other device were loaded. They apply the next time you open the app.', 'info');
            else {
                // camera is off: same steps as when the page opens
                if (incoming) loadStartupDefaults(); else saveStartupEnabled = false;
                syncTogglesFromState(); applyCameraEnhancement();
                if (incoming) showToast('Your startup settings were loaded from your account.', 'success');
            }
        }
        localStorage.setItem(CLOUD_SETTINGS_AT_KEY, String(s.at));
    } catch (err) { console.warn('Could not apply the settings from the cloud:', err); }
    finally { cloudSettingsApplying = false; }
}

// ---- joining the cloud list with this browser's list (by name) ----
const cloudTime = p => Date.parse(p.updatedAt) || 0;
const cloudMoodMs = p => Object.values((p.moodMemory && p.moodMemory.angles) || {}).reduce((s, a) => s + ((a && a.ms) || 0), 0);
function cloudMergeLists(cloudList, localList) {
    const base = Array.isArray(cloudState.names) ? new Set(cloudState.names) : null;   // null = this browser never synced
    const localBy = new Map(localList.map(p => [p.nameLower, p])), cloudBy = new Map(cloudList.map(p => [p.nameLower, p]));
    const result = []; let differsFromCloud = false;
    cloudList.forEach(c => {
        const l = localBy.get(c.nameLower);
        if (!l) {
            if (base && base.has(c.nameLower)) differsFromCloud = true;   // was deleted (or renamed) on this browser
            else result.push(c);                                          // new from another device
            return;
        }
        if (base && base.has(c.nameLower)) {
            // both come from the same saved person: the newer one wins, the longer mood memory is kept
            const localWins = cloudTime(l) > cloudTime(c) || (cloudTime(l) === cloudTime(c) && cloudState.dirty);
            const win = localWins ? l : c, lose = localWins ? c : l;
            if (cloudMoodMs(lose) > cloudMoodMs(win)) { win.moodMemory = lose.moodMemory; if (!localWins) differsFromCloud = true; }
            if (localWins) differsFromCloud = true;
            result.push(win);
        } else {
            // saved separately on two devices under one name: keep the pictures of both
            l.descriptors.forEach((d, i) => {
                if (c.descriptors.some(x => euclideanDistance(x, d) < 0.001)) return;   // the very same picture
                c.descriptors.push(d); c.samplesMeta.push(l.samplesMeta[i]); differsFromCloud = true;
            });
            recomputeProfileDerivedStats(c); trimProfileSamples(c);
            if (!c.baselineEAR && l.baselineEAR) c.baselineEAR = l.baselineEAR;
            if (!c.restingBaseline && l.restingBaseline) c.restingBaseline = l.restingBaseline;
            if (cloudMoodMs(l) > cloudMoodMs(c)) c.moodMemory = l.moodMemory;
            if (!c.group && l.group) c.group = l.group;
            if (!c.note && l.note) c.note = l.note;
            if (cloudTime(l) > cloudTime(c)) c.updatedAt = l.updatedAt;
            result.push(c);
        }
    });
    localList.forEach(l => {
        if (cloudBy.has(l.nameLower)) return;
        // gone from the cloud: deleted on another device - unless this browser changed the person since
        if (base && base.has(l.nameLower) && !(cloudState.dirty && cloudTime(l) > cloudState.syncedAt)) return;
        result.push(l); differsFromCloud = true;
    });
    return { result, differsFromCloud };
}

async function cloudApplyList(list) {
    cloudApplying = true;
    try {
        enrolledProfiles = list;
        await saveProfiles();
        invalidateTrackIdentities(); renderEnrolledProfiles(); rematchPhotoIfLoaded();
    } finally { cloudApplying = false; }
}

// Save this browser's list to the cloud. Returns 'ok', 'conflict' (another device saved first) or throws.
async function cloudPush() {
    const res = await cloudRequest('PUT', 'data', { bytes: await cloudPack(enrolledProfiles), baseEtag: cloudState.etag });
    if (res.status === 409) return 'conflict';
    if (!res.ok) { const err = new Error(await cloudErrorText(res)); err.status = res.status; throw err; }
    cloudState.etag = (await res.json()).etag;
    cloudState.names = enrolledProfiles.map(p => p.nameLower); cloudState.dirty = false; cloudState.syncedAt = Date.now(); cloudStoreState();
    cloudLastSaveTs = Date.now();
    return 'ok';
}

// Load from the cloud, join, and save back when this browser had something new. The one entry point.
async function cloudSync(showToasts) {
    if (!cloudState.token) return;
    if (cloudBusy) { cloudSaveAgain = true; return; }
    cloudBusy = true; clearTimeout(cloudSaveTimer); cloudSaveTimer = null;
    cloudSetStatus('Syncing…');
    try {
        for (let round = 0; round < 3; round++) {
            const res = await cloudRequest('GET', 'data');
            if (res.status === 401) { cloudForgetSignIn(); cloudSetStatus('Please sign in again.', 'bad'); return; }
            if (res.status !== 200 && res.status !== 204) throw new Error(await cloudErrorText(res));
            let needPush;
            if (res.status === 204) { cloudState.etag = null; needPush = enrolledProfiles.length > 0 || cloudSettingsAt() > 0; if (!needPush) { cloudState.names = []; cloudState.dirty = false; cloudState.syncedAt = Date.now(); } }
            else {
                const etag = res.headers.get('X-Data-Etag');
                if (etag && etag === cloudState.etag && !cloudState.dirty) needPush = false;      // nothing new on either side
                else {
                    const before = enrolledProfiles.length;
                    let cloudList, replaced = false;
                    cloudIncomingSettings = null;
                    try { cloudList = await cloudUnpack(await res.arrayBuffer()); }
                    catch (err) {
                        // made with another key (the login was set up again after a lost password): never joined, only replaced on request
                        if (!err.cannotOpen || !showToasts || !window.confirm('The cloud copy cannot be opened (it was made with another password).\n\nReplace it with the saved people of THIS device?')) throw err;
                        cloudState.etag = etag; cloudState.names = null; cloudList = []; replaced = true;
                    }
                    const merged = cloudMergeLists(cloudList, enrolledProfiles);
                    if (replaced) merged.differsFromCloud = true;
                    // settings: the newer set wins
                    const inSet = cloudIncomingSettings, localAt = cloudSettingsAt();
                    if (inSet && inSet.at > localAt) cloudSettingsApply(inSet);
                    else if (localAt > (inSet ? inSet.at : 0)) merged.differsFromCloud = true;
                    cloudState.etag = etag;
                    await cloudApplyList(merged.result);
                    needPush = merged.differsFromCloud;
                    if (!needPush) { cloudState.names = merged.result.map(p => p.nameLower); cloudState.dirty = false; cloudState.syncedAt = Date.now(); }
                    if (showToasts && merged.result.length !== before) showToast(`Cloud: ${merged.result.length} saved people loaded.`, 'success');
                }
            }
            cloudStoreState();
            if (!needPush || (await cloudPush()) === 'ok') { cloudSetStatus(`Synced at ${cloudClock(Date.now())} • ${enrolledProfiles.length} saved people • encrypted`, 'good'); return; }
        }
        throw new Error('Another device keeps saving. Try again.');
    } catch (err) {
        cloudSetStatus(`Not synced: ${err.message}`, 'bad');
        if (showToasts) showToast(`Cloud: ${err.message}`, 'error');
        if (cloudState.token && cloudState.dirty) cloudScheduleSave(CLOUD_SAVE_MIN_GAP_MS);   // try again later
    } finally {
        cloudBusy = false;
        if (cloudSaveAgain) { cloudSaveAgain = false; cloudNoteLocalChange(); }
    }
}

// Called by saveProfiles() after every change to the saved people
function cloudNoteLocalChange() {
    if (!cloudState.token || cloudApplying) return;
    if (!cloudState.dirty) { cloudState.dirty = true; cloudStoreState(); }
    if (cloudBusy) { cloudSaveAgain = true; return; }
    cloudScheduleSave(CLOUD_SAVE_DELAY_MS);
    cloudSetStatus('Changes waiting to be saved…');
}
// One waiting save at a time: later changes ride along with it (they do not push it further away)
function cloudScheduleSave(delayMs) {
    if (cloudSaveTimer) return;
    cloudSaveTimer = setTimeout(() => { cloudSaveTimer = null; cloudSync(false); }, Math.max(delayMs, cloudLastSaveTs + CLOUD_SAVE_MIN_GAP_MS - Date.now()));
}

// Called once at start-up (main.js), after the browser's own copy was loaded
function cloudInit() {
    cloudLoadState();
    if (cloudState.username) cloudUserInput.value = cloudGateUser.value = cloudState.username;
    cloudSetStatus();
    if (cloudState.token) cloudSync(false);
}

// Used by the login screen and by the form in the Cloud Account panel
async function cloudSignIn(usernameRaw, password) {
    const username = usernameRaw.trim().toLowerCase();
    if (!username || !password) { cloudSetStatus('Enter your username and password.', 'bad'); return; }
    if (!cloudCryptoReady()) { cloudSetStatus('Encryption needs a secure (https) page.', 'bad'); return; }
    cloudLoginBtn.disabled = cloudGateBtn.disabled = true; cloudSetStatus('Signing in…');
    try {
        const keys = await cloudDeriveKeys(username, password);       // the password itself is never sent
        const res = await cloudRequest('POST', 'login', { json: { username, password: keys.loginKey }, noAuth: true });
        if (!res.ok) { cloudSetStatus(await cloudErrorText(res), 'bad'); return; }
        const data = await res.json();
        let rawKey;
        try { rawKey = await cloudUnlockDataKey(keys.lockKey, data.enc.wrappedKey); }
        catch (_) { cloudSetStatus('This login has no usable encryption key. Set it up again with tools/add-user.js.', 'bad'); return; }
        // The saved people in this browser belong to the login that used it last: another login starts
        // empty, so one person's faces never end up in another person's cloud copy.
        let owner = null; try { owner = localStorage.getItem(CLOUD_OWNER_KEY); } catch (_) {}
        if (owner && owner !== data.username && enrolledProfiles.length) await cloudApplyList([]);
        if (owner && owner !== data.username) {
            // the log, alert choices and settings time of the login before are not carried over
            visitsClearAll(); moodLogClearAll();
            try { localStorage.removeItem(DOUBLES_KEY); localStorage.removeItem(CLOUD_SETTINGS_AT_KEY); } catch (_) {}
            doublesLoad();
        }
        try { localStorage.setItem(CLOUD_OWNER_KEY, data.username); } catch (_) {}
        cloudState = { token: data.token, username: data.username, etag: null, names: null, dirty: false, syncedAt: 0, key: cloudB64(rawKey), weak: password.length < CLOUD_STRONG_PASSWORD };
        cloudKeyCache = null; cloudStoreState(); cloudPassInput.value = cloudGatePass.value = ''; cloudUserInput.value = cloudGateUser.value = data.username;
        cloudSetStatus();
        await cloudSync(true);
    } catch (err) { cloudSetStatus(err.message, 'bad'); }
    finally { cloudLoginBtn.disabled = cloudGateBtn.disabled = false; }
}
cloudLoginForm.addEventListener('submit', e => { e.preventDefault(); cloudSignIn(cloudUserInput.value, cloudPassInput.value); });
cloudGateForm.addEventListener('submit', e => { e.preventDefault(); cloudSignIn(cloudGateUser.value, cloudGatePass.value); });
cloudSyncBtn.addEventListener('click', () => cloudSync(true));
async function cloudSignOut() {
    if (!cloudState.token) return;
    if (cloudState.dirty) await cloudSync(false);                    // last changes go up first
    try { await cloudRequest('POST', 'logout'); } catch (_) {}
    cloudForgetSignIn();
    cloudSetStatus(CLOUD_GATE ? 'Signed out.' : 'Signed out. The saved people stay in this browser.');
}
cloudLogoutBtn.addEventListener('click', cloudSignOut);
cloudHeaderLogoutBtn.addEventListener('click', cloudSignOut);
// ---- change password: a form in the panel, with its own clear message ----
const CLOUD_PASSWORD_NOTE = 'If you forget the new password, the cloud copy cannot be opened. Write it down somewhere safe.';
function cloudPasswordSay(text, tone) {
    cloudPasswordMsg.textContent = text;
    cloudPasswordMsg.className = `text-[11px] ${tone === 'bad' ? 'text-rose-300 font-semibold' : (tone === 'good' ? 'text-emerald-300 font-semibold' : 'text-slate-400')}`;
}
function cloudPasswordFormShow(show) {
    cloudPasswordForm.classList.toggle('hidden', !show);
    cloudOldPass.value = cloudNewPass.value = cloudNewPass2.value = '';
    cloudShowPass.checked = false; cloudOldPass.type = cloudNewPass.type = cloudNewPass2.type = 'password';
    cloudPasswordSay(CLOUD_PASSWORD_NOTE);
    if (show) cloudOldPass.focus();
}
cloudPasswordBtn.addEventListener('click', () => cloudPasswordFormShow(cloudPasswordForm.classList.contains('hidden')));
cloudPasswordCancelBtn.addEventListener('click', () => cloudPasswordFormShow(false));
cloudShowPass.addEventListener('change', () => { cloudOldPass.type = cloudNewPass.type = cloudNewPass2.type = cloudShowPass.checked ? 'text' : 'password'; });
cloudPasswordForm.addEventListener('submit', async e => {
    e.preventDefault();
    const oldPassword = cloudOldPass.value, newPassword = cloudNewPass.value;
    if (!oldPassword || !newPassword || !cloudNewPass2.value) { cloudPasswordSay('Fill in all three boxes.', 'bad'); return; }
    if (newPassword.length < CLOUD_STRONG_PASSWORD) { cloudPasswordSay(`NOT changed: the new password has ${newPassword.length} letters, it needs ${CLOUD_STRONG_PASSWORD} or more.`, 'bad'); return; }
    if (cloudNewPass2.value !== newPassword) { cloudPasswordSay('NOT changed: the two new passwords are not the same.', 'bad'); return; }
    if (newPassword === oldPassword) { cloudPasswordSay('NOT changed: the new password is the same as the current one.', 'bad'); return; }
    cloudPasswordSaveBtn.disabled = true; cloudPasswordSay('Changing the password…');
    try {
        // the saved people keep their data key; only the lock on that key changes
        const oldKeys = await cloudDeriveKeys(cloudState.username, oldPassword), newKeys = await cloudDeriveKeys(cloudState.username, newPassword);
        const res = await cloudRequest('POST', 'password', { json: { oldPassword: oldKeys.loginKey, newPassword: newKeys.loginKey, wrappedKey: await cloudLockDataKey(newKeys.lockKey, cloudUnB64(cloudState.key)) } });
        if (res.status === 401) { cloudForgetSignIn(); cloudSetStatus('Please sign in again.', 'bad'); return; }
        if (!res.ok) { cloudPasswordSay(`NOT changed: ${await cloudErrorText(res)}`, 'bad'); return; }
        cloudState.weak = false; cloudStoreState();
        cloudPasswordFormShow(false);
        cloudSetStatus('✓ Password changed. Use the new password from now on. Other devices must sign in again.', 'good');
        showToast('Password changed.', 'success');
    } catch (err) { cloudPasswordSay(`NOT changed: ${err.message}`, 'bad'); }
    finally { cloudPasswordSaveBtn.disabled = false; }
});
// Leaving the page or hiding the tab: waiting changes go up now
document.addEventListener('visibilitychange', () => { if (document.hidden && cloudState.token && cloudState.dirty && !cloudBusy) cloudSync(false); });
