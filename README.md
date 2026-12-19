# camera-studio

Real-Time AI Camera Studio. The app is plain files (`index.html`, `css/`, `js/`) with no build step. Vercel deploys this repo.

## People Watch

A box in the first tab (code in `js/visits.js`). It uses the names and face boxes the live view has already worked out, so it adds no AI work.

- **Counter**: people in view now, the most at once today, how many different saved people were seen today, unknown faces now.
- **Visit log**: who was seen, from when to when, and for how long. A visit ends when the person is not seen for 20 seconds. "Export Visits CSV" saves the list as a file.
- **Alerts**: a message and a sound when a chosen saved person arrives, or when an unknown person appears. The same alert does not repeat within one minute.
- **Alert extras** (`js/guard.js`, three switches, all off by default): **Save a photo** keeps a small JPEG of the moment with the person marked (IndexedDB `CameraStudioGuard`, the newest 50, this browser only); **Say it out loud** speaks the alert with the browser's built-in voice; **Watch zone** lets the user drag a box on the camera picture, and alerts then fire only for a person whose face is inside it (the counter still counts the whole picture). The zone is stored as parts of the camera picture (`camera_studio_zone_v1`, per device); the three switches are part of the alert settings.

The visit log and alert choices stay in this browser only (they are not sent to the cloud account). Names are logged only while Face ID is on.

## Hand signs (experimental)

`js/hands.js`, a box in the first tab, off until switched on (then nothing is loaded and nothing runs). It uses the MediaPipe Gesture Recognizer from the library the face mesh already loads, plus one model file. Seven signs (thumbs up / down, open palm, fist, victory, pointing up, love you); the user picks one quick action per sign (snapshot, recording, detection, sound, mirror, full screen, next preset, say who is in view). A sign must be held for one second, then the signs rest for three. It has its own slow loop (at most 4 looks a second, fewer on a slow device), so it also works while detection is off. No action deletes data or stops the camera. Settings: `camera_studio_hands_v1`, this browser only.

## More people features

- **Groups and notes** (`js/people.js`): a saved person can have a group (Family, Work...) and a short note, set in the person's manager panel. The saved-people list can be narrowed to one group, and People Watch can alert for a whole group. Both are part of Export JSON and of the cloud copy.
- **Find doubles** (`js/people.js`): compares the saved pictures of all saved people and lists pairs that look like one person. You can join them or mark them as different people. It runs only when the button is pressed.
- **Mood History** (`js/moodlog.js`): adds up, once a second, how long each saved person showed each mood, day by day. Needs Face ID and Mood on. Kept in this browser only, for 14 days.
- **Tap a face to focus**: tap a face on the camera picture and the side panels, the games and the log follow that face. Tap it again, or the yellow pill, to release.
- **Settings follow the login**: the saved startup settings, the alert choices and the "different people" answers travel inside the encrypted cloud file. The set that was changed last wins.

## Guide

The **❓ Guide** button in the top bar opens a window that explains every feature in simple words, with a search box and a "Take me there" button per group. The text is the `HELP_SECTIONS` list in `js/help.js`: when a feature is added, add its item there. A link ending in `#guide` opens the guide directly.

## Phone layout

On a screen 640 px wide or less, `js/mobile.js` puts the class `m-phone` on the body and the rules at the end of `css/style.css` take over. A wider screen is not affected. It is one page, not a second copy.

- **Pages**: a bar at the bottom with Live, People, Mood, Watch and More. A block marked `data-mpage="people"` shows only on that page.
- **Folding boxes**: a box marked `data-fold="key"` folds to its first row (add `data-fold-open` to start open). What the user opened is remembered.
- **Expert settings**: a block marked `data-expert="Label"` sits behind a "⚙ Label" button.
- A new box for the first tab needs a `data-mpage` mark, or it shows on every phone page.

## Wide-screen layout

On a window 1280 px wide or more, `js/wide.js` turns the page into columns so the camera stays in view while the settings scroll: **two columns** (camera | everything else) from 1280 px, **three columns** (saved people | camera in the middle | everything else) from 1600 px. Below 1280 px nothing changes, and the phone layout is separate.

- **Layout menu** (the "Layout" button in the top bar): ◀ ▶ change the order of the sections (People, Camera, Settings), a tick shows or hides a section, and the others take its room. One section alone gets the full page. The last shown section cannot be hidden. Hiding switches nothing off: a hidden camera keeps running. The order and the widths are set by `wideLayout()` on `#wideGrid` (CSS `order` + `grid-template-columns`); the choice is kept in `camera_studio_wide_v1` as `{classic, order, hide, size}`, per browser, not synced. With two columns the people sit inside Settings, so only Camera and Settings can be moved or hidden. The Guide's "Take me there" shows a hidden section again (`wideReveal`).
- **Drag to resize**: the 16 px between two sections is a `.wide-bar` line. Dragging it makes the section on one side wider and the other narrower (never under 320 px); double-click gives the normal width, the arrow keys move it by 24 px. The dragged widths are kept in `size` of the same setting, one entry per set of shown sections (for example `cam+main`), so they follow the sections when the order changes. Work happens only while dragging.
- With Settings hidden the camera section gets the class `w-cam-big`: a bigger picture, and the section scrolls with the page.
- It is still one page. The blocks (`stageDock`, `camControls`, `presetBar`, `coreSwitches`, `faceIdPanel`, the tab bar and the tabs) are moved into the holders in `#wideGrid` and moved back to their exact old places when the window gets smaller or the user picks **Classic** in the Layout menu.
- The page keeps its normal scrolling; the header, the camera column, the people column and the tab bar are sticky. Do not give the columns their own scroll bars for the long content: on an Intel UHD 620 that cost about 5 FPS (measured), while this way is as fast as the classic page.
- The style rules are at the end of `css/style.css` (`w-cols`, `w-two`, `w-three`, `w-photo` on the body). Boxes inside the people and main columns arrange themselves by the width of their column (container queries), not of the screen. The camera column must not become a container: that would trap the full-screen picture inside it.
- In the Photo Analyzer tab the people section makes way, so the photo has room.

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
