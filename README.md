# camera-studio

Real-Time AI Camera Studio. The app is plain files (`index.html`, `css/`, `js/`) with no build step. Vercel deploys this repo.

## People Watch

A box in the first tab (code in `js/visits.js`). It uses the names and face boxes the live view has already worked out, so it adds no AI work.

- **Counter**: people in view now, the most at once today, how many different saved people were seen today, unknown faces now.
- **Visit log**: who was seen, from when to when, and for how long. A visit ends when the person is not seen for 20 seconds. "Export Visits CSV" saves the list as a file.
- **Alerts**: a message and a sound when a chosen saved person arrives, or when an unknown person appears. The same alert does not repeat within one minute.

The visit log and alert choices stay in this browser only (they are not sent to the cloud account). Names are logged only while Face ID is on.

## Cloud account

On the Vercel site the app opens with a login screen. A device stays signed in until "Sign out" is pressed (header, or Face ID panel → Cloud Account). From a local file or localhost there is no cloud, so the app opens without the login screen.

Saved people are kept in the browser and, when signed in, also in a private Vercel Blob store, so every device gets the same list.

The login screen only hides the app; the page files themselves are public. What protects the saved people is the server check and the encryption below.

- `js/cloud.js` — the sign-in panel and the sync in the browser.
- `api/account.js` — the only server code. Vercel runs it at `/api/account`.
- `tools/add-user.js` — adds a login or sets a new password (run on your own computer, see the top of that file).

### Encryption

The saved people are encrypted in the browser before upload (AES-256-GCM). The key comes from the password, and the password itself is never sent to the server. The store holds only scrambled data, so a copy of it is useless without the password.

- The encryption is only as strong as the password. Use 10 characters or more.
- A forgotten password cannot be recovered. The copy in the browser still works; set the login up again with `tools/add-user.js` and the app offers to upload that copy again.
- To change a known password, use "Change password" in the app (the data stays readable).

Setup on Vercel: connect a **private** Blob store to this project. Nothing else is needed. If sign-in answers "The cloud store did not answer", open the store's connection to the project and tick "Add a read-write token env var", then redeploy.

Never put the Blob read-write token into a file of this repo.
