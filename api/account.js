// Camera Studio - api/account.js
// The only server code of the app. Vercel runs it at /api/account. It keeps two kinds of files in the
// PRIVATE Vercel Blob store that is connected to this project:
//   users/<username>.json        the login
//   data/<username>/profiles.bin that user's saved people, exactly as the browser sent them
//
// END-TO-END ENCRYPTION: this server never sees the real password and cannot read the saved people.
//   - The browser turns the password into two keys (js/cloud.js). One, the "login key", is sent here in
//     place of the password and is stored only as a salted scrypt hash. The other never leaves the browser.
//   - The saved people arrive already encrypted (AES-256-GCM) with a random data key. That data key is kept
//     here only in wrapped form (encrypted with the key that never leaves the browser): user.enc.wrappedKey.
//   So a copy of this store is useless without the password.
// Nothing secret is in this file: on Vercel the Blob library signs in by itself (BLOB_STORE_ID + OIDC,
// or BLOB_READ_WRITE_TOKEN when that is set).
//
//   POST /api/account?action=login     { username, password: loginKey }   -> { token, username, enc }
//   POST /api/account?action=logout                                        (needs the token)
//   POST /api/account?action=password  { oldPassword: loginKey, newPassword: loginKey, wrappedKey }   (needs the token)
//   GET  /api/account?action=data      -> the saved bytes + header X-Data-Etag, or 204 when nothing is saved
//   PUT  /api/account?action=data      body = bytes, header X-Base-Etag = the version the browser last saw
//                                      -> { etag }, or 409 when another device saved in between
'use strict';

const crypto = require('crypto');
const { put, get, BlobPreconditionFailedError } = require('@vercel/blob');

const SESSION_DAYS = 3650;                 // a device stays signed in until it signs out (or the password changes)
const MAX_SESSIONS = 10;
const MAX_FAILS = 5;                       // wrong passwords in a row...
const LOCK_MS = 15 * 60 * 1000;            // ...lock the login for this long
const MAX_DATA_BYTES = 4 * 1024 * 1024;    // Vercel accepts request bodies up to 4.5 MB
const LOGIN_KEY_RE = /^[a-f0-9]{64}$/;          // what the browser sends in place of the password
const WRAPPED_KEY_RE = /^[A-Za-z0-9+/]{80}$/;   // 12 + 32 + 16 bytes as base64
const USERNAME_RE = /^[a-z0-9_-]{3,32}$/;

const userPath = u => `users/${u}.json`;
const dataPath = u => `data/${u}/profiles.bin`;
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(password, salt) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(String(password), salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => err ? reject(err) : resolve(key.toString('hex')));
    });
}
// loginKey and wrappedKey are made from the password by tools/add-user.js (or by the browser)
async function makeUserRecord(username, loginKey, wrappedKey) {
    const salt = crypto.randomBytes(16).toString('hex');
    return { v: 1, username, salt, hash: await hashPassword(loginKey, salt), enc: { v: 1, wrappedKey }, createdAt: new Date().toISOString(), passwordChangedAt: new Date().toISOString(), sessions: [], fails: { count: 0, firstAt: 0, lockedUntil: 0 } };
}
function sameHex(a, b) {
    const x = Buffer.from(String(a), 'hex'), y = Buffer.from(String(b), 'hex');
    return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function readBlob(path) {
    const r = await get(path, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    // A download that was compressed on the way carries a "weak" tag (W/"..."); a conditional save needs the plain one
    return { bytes: Buffer.from(await new Response(r.stream).arrayBuffer()), etag: String(r.blob.etag || '').replace(/^W\//, '') };
}
async function readUser(username) {
    const b = await readBlob(userPath(username));
    if (!b) return null;
    try { const user = JSON.parse(b.bytes.toString('utf8')); return (user && user.v === 1 && user.hash && user.salt) ? { user, etag: b.etag } : null; } catch (_) { return null; }
}
// Saved only when nobody else changed the login file in between; a lost race is not worth an error
async function writeUser(user, etag) {
    try { await put(userPath(user.username), JSON.stringify(user), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, ifMatch: etag, cacheControlMaxAge: 60 }); return true; }
    catch (err) { if (err instanceof BlobPreconditionFailedError) return false; throw err; }
}

async function readBody(req) {
    const b = req.body;
    if (Buffer.isBuffer(b)) return b;
    if (typeof b === 'string') return Buffer.from(b, 'utf8');
    if (b && typeof b === 'object') return Buffer.from(JSON.stringify(b), 'utf8');
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_DATA_BYTES + 65536) throw Object.assign(new Error('too big'), { tooBig: true }); chunks.push(c); }
    return Buffer.concat(chunks);
}
async function readJson(req) {
    try { const o = JSON.parse((await readBody(req)).toString('utf8') || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; }
}
function send(res, status, obj) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(obj));
}

// "username.secret" from the Authorization header -> the signed-in user, or null
async function authenticate(req) {
    const m = /^Bearer ([a-z0-9_-]{3,32})\.([a-f0-9]{64})$/.exec(String(req.headers.authorization || ''));
    if (!m) return null;
    const found = await readUser(m[1]);
    if (!found) return null;
    const h = sha256(m[2]), now = Date.now();
    const session = (found.user.sessions || []).find(s => s.exp > now && sameHex(s.h, h));
    return session ? { user: found.user, etag: found.etag, sessionHash: session.h } : null;
}

async function handleLogin(req, res) {
    const body = await readJson(req);
    const username = String(body.username || '').trim().toLowerCase(), password = String(body.password || '');
    const wrong = () => send(res, 401, { error: 'Wrong username or password.' });
    if (!USERNAME_RE.test(username) || !LOGIN_KEY_RE.test(password)) return wrong();
    const found = await readUser(username);
    if (!found) { await hashPassword(password, 'no-such-user'); return wrong(); }
    const { user, etag } = found, now = Date.now();
    const fails = user.fails || { count: 0, firstAt: 0, lockedUntil: 0 };
    if (fails.lockedUntil > now) return send(res, 429, { error: `Too many wrong tries. Try again in ${Math.ceil((fails.lockedUntil - now) / 60000)} minute(s).` });
    if (!sameHex(await hashPassword(password, user.salt), user.hash)) {
        if (now - fails.firstAt > LOCK_MS) { fails.count = 0; fails.firstAt = now; }
        fails.count++;
        if (fails.count >= MAX_FAILS) { fails.count = 0; fails.firstAt = 0; fails.lockedUntil = now + LOCK_MS; }
        user.fails = fails;
        await writeUser(user, etag);
        return wrong();
    }
    const secret = crypto.randomBytes(32).toString('hex');
    user.fails = { count: 0, firstAt: 0, lockedUntil: 0 };
    user.sessions = (user.sessions || []).filter(s => s.exp > now).slice(-(MAX_SESSIONS - 1));
    user.sessions.push({ h: sha256(secret), exp: now + SESSION_DAYS * 86400000, createdAt: new Date(now).toISOString() });
    if (!(await writeUser(user, etag))) return send(res, 503, { error: 'Busy. Please try again.' });
    return send(res, 200, { token: `${username}.${secret}`, username, enc: user.enc || null });
}

async function handler(req, res) {
    try {
        const action = String((req.query && req.query.action) || new URL(req.url, 'http://x').searchParams.get('action') || '');
        if (action === 'login' && req.method === 'POST') return await handleLogin(req, res);

        const auth = await authenticate(req);
        if (!auth) return send(res, 401, { error: 'Please sign in again.' });
        const { user } = auth;

        if (action === 'logout' && req.method === 'POST') {
            user.sessions = user.sessions.filter(s => s.h !== auth.sessionHash);
            await writeUser(user, auth.etag);
            return send(res, 200, { ok: true });
        }
        if (action === 'password' && req.method === 'POST') {
            const body = await readJson(req);
            const oldPassword = String(body.oldPassword || ''), newPassword = String(body.newPassword || ''), wrappedKey = String(body.wrappedKey || '');
            if (!LOGIN_KEY_RE.test(newPassword) || !WRAPPED_KEY_RE.test(wrappedKey)) return send(res, 400, { error: 'The new password was not accepted.' });
            if (!LOGIN_KEY_RE.test(oldPassword) || !sameHex(await hashPassword(oldPassword, user.salt), user.hash)) return send(res, 403, { error: 'The current password is wrong.' });
            user.salt = crypto.randomBytes(16).toString('hex');
            user.hash = await hashPassword(newPassword, user.salt);
            user.enc = { v: 1, wrappedKey };            // the same data key, now locked with the new password
            user.passwordChangedAt = new Date().toISOString();
            user.sessions = user.sessions.filter(s => s.h === auth.sessionHash);   // every other device must sign in again
            if (!(await writeUser(user, auth.etag))) return send(res, 503, { error: 'Busy. Please try again.' });
            return send(res, 200, { ok: true });
        }
        if (action === 'data' && req.method === 'GET') {
            const b = await readBlob(dataPath(user.username));
            res.setHeader('Cache-Control', 'no-store');
            if (!b) { res.statusCode = 204; return res.end(); }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('X-Data-Etag', b.etag);
            return res.end(b.bytes);
        }
        if (action === 'data' && req.method === 'PUT') {
            const bytes = await readBody(req);
            if (!bytes.length) return send(res, 400, { error: 'Nothing to save.' });
            if (bytes.length > MAX_DATA_BYTES) return send(res, 413, { error: 'Too much data for one save (4 MB at most).' });
            const base = String(req.headers['x-base-etag'] || '');
            const options = { access: 'private', contentType: 'application/octet-stream', addRandomSuffix: false, cacheControlMaxAge: 60 };
            if (base) options.ifMatch = base;        // only if the cloud copy is still the one this browser saw
            else options.allowOverwrite = false;     // first save from this browser: only if nothing is there yet
            try {
                const saved = await put(dataPath(user.username), bytes, options);
                return send(res, 200, { etag: saved.etag });
            } catch (err) {
                if (err instanceof BlobPreconditionFailedError || (!base && /already exists/i.test(String(err && err.message)))) return send(res, 409, { error: 'Another device saved first.' });
                throw err;
            }
        }
        return send(res, 404, { error: 'Unknown request.' });
    } catch (err) {
        if (err && err.tooBig) return send(res, 413, { error: 'Too much data for one save (4 MB at most).' });
        console.error('account api failed:', err);
        return send(res, 500, { error: 'The cloud store did not answer. Try again later.' });
    }
}

module.exports = handler;
module.exports.makeUserRecord = makeUserRecord;   // used by tools/add-user.js
module.exports.userPath = userPath;
module.exports.USERNAME_RE = USERNAME_RE;
