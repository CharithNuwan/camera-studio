// Camera Studio - tools/add-user.js
// Adds a login (or sets a new password for one) in the Vercel Blob store. Run it on your own computer:
//
//   set BLOB_READ_WRITE_TOKEN=<the token from the Vercel Blob page>      (PowerShell: $env:BLOB_READ_WRITE_TOKEN = "...")
//   node tools/add-user.js <username> <password>
//
// The token is a secret: never write it into a file of this repo.
//
// WARNING: this makes a NEW encryption key for the login. Use it for a new login, or when the password
// is lost. Saved people that are already in the cloud under the old key can then no longer be opened
// (the app offers to replace them with the copy in the browser). To change a known password, use the
// "Change password" button in the app instead - that keeps the data readable.
'use strict';

const { webcrypto, randomBytes } = require('crypto');
const { makeUserRecord, userPath, USERNAME_RE } = require('../api/account.js');
const subtle = webcrypto.subtle, enc = new TextEncoder();

// The same steps as cloudDeriveKeys() in js/cloud.js: password -> key that locks the data key + login key
async function deriveKeys(username, password) {
    const salt = await subtle.digest('SHA-256', enc.encode(`camera-studio|v1|${username}`));
    const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base, 512));
    return { lockKey: await subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']), loginKey: Buffer.from(bits.slice(32)).toString('hex') };
}
// A fresh random data key, locked with the password's key (12-byte iv + 48 bytes), as base64
async function buildUserRecord(username, password) {
    const { lockKey, loginKey } = await deriveKeys(username, password);
    const iv = randomBytes(12), dataKey = randomBytes(32);
    const locked = Buffer.from(await subtle.encrypt({ name: 'AES-GCM', iv }, lockKey, dataKey));
    return makeUserRecord(username, loginKey, Buffer.concat([iv, locked]).toString('base64'));
}
module.exports = { deriveKeys, buildUserRecord };

if (require.main === module) (async () => {
    const { put } = require('@vercel/blob');
    const username = String(process.argv[2] || '').trim().toLowerCase(), password = String(process.argv[3] || '');
    if (!USERNAME_RE.test(username)) throw new Error('Username: 3-32 characters, only a-z, 0-9, _ and -');
    if (password.length < 6) throw new Error('Password: 6 characters or more (10 or more is much safer)');
    if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('Set BLOB_READ_WRITE_TOKEN first (see the top of this file).');
    const saved = await put(userPath(username), JSON.stringify(await buildUserRecord(username, password)), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
    console.log(`Login "${username}" saved (${saved.pathname}) with a new encryption key. Any device that was signed in must sign in again.`);
})().catch(err => { console.error('Failed:', err.message); process.exit(1); });
