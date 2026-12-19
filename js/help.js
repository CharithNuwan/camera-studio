// Camera Studio - help.js
// The Guide: one window that explains every feature in simple words
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 27. GUIDE
// The text lives in HELP_SECTIONS below. Each section can point to a tab and a place on the page
// ("Take me there"). To explain a new feature, add an item here - nothing else is needed.
// =========================================================================
const helpBtn = el('helpBtn'), helpModal = el('helpModal'), helpCloseBtn = el('helpCloseBtn'), helpSearch = el('helpSearch');
const helpToc = el('helpToc'), helpBody = el('helpBody'), helpEmpty = el('helpEmpty');

const HELP_SECTIONS = [
    { id: 'start', icon: '▶', title: 'Getting started', tab: 'tab-ai', target: 'startBtn', items: [
        ['Start and stop the camera', ['Press "Start Camera". The browser asks for permission the first time: allow it.', 'Press "Stop" to switch the camera off.', 'The camera picture never leaves your device. All the AI runs inside your browser.']],
        ['Switch a feature on quickly (Quick Presets)', ['"Face ID Fast": names of saved people.', '"Mood & Eyes": mood and eye tracking.', '"Party / Studio": everything on (slowest).', '"All Off": camera only, no AI.']],
        ['Detection button', ['"Detection: ON / OFF" pauses all AI without stopping the camera.']],
        ['Speed', ['"Speed" has three choices: Eco (lightest for the computer), Balanced, and Max (sharpest, slowest).', 'The FPS number at the top shows how many pictures per second the AI handles. Fewer features on = higher number.']],
        ['Camera picture: shape, size, pin, full screen', ['"Shape" and "Picture" change the frame (wide, square, tall; fill or fit).', '"Size" makes the picture smaller or bigger.', '"Pin on Top" keeps the camera visible while you scroll.', '"Full Screen" fills the screen. On a phone, "Flip Camera" changes between front and back camera.']],
        ['Mirror, Sound, Snapshot, Record', ['"Mirror" flips the picture like a mirror.', '"Sound" plays a short sound when a person comes into view.', '"Snapshot" saves one picture. "Record" saves a video. Both open in a small window where you can download them.']],
        ['Keep my settings for next time', ['Tick "Save Startup Defaults". The switches you have on now are restored when you open the app again.', 'When you are signed in, these settings also follow your login to other devices.']]
    ] },
    { id: 'faceid', icon: '🙂', title: 'Face ID: teaching the app who is who', tab: 'tab-ai', target: 'recordEnrollBtn', items: [
        ['Save a person (best way)', ['Type the name in "Person Name".', 'Press "Record & Enroll (6s)" and let the person look at the camera, slowly turning the head a little left, right, up and down.', 'The person now appears in "Enrolled People".']],
        ['Other ways to save a person', ['"+ Add Live Angle": adds one more picture of the person who is in front of the camera now.', '"Photo / Video": pick photos or a video file of the person.', 'In the Photo Analyzer tab, every face card has an "Enroll" button.']],
        ['Auto-Save Unknown', ['When this is on, a new face that stays in view is saved by itself with a name like "Visitor-AB12". Rename it later.', 'If the new face looks a bit like a saved person, the app asks "Same person?". Answer Yes or No.']],
        ['Growing Profiles', ['While a saved person is in view, the app quietly collects the missing head angles (front, left, right, up, down). The name becomes more reliable over time.']],
        ['A face shows the wrong name', ['Press "Wrong name? Fix it". With several people in view, tap the wrong face.', 'The face is then saved as a new person.', 'If it happens often, lower "Match Distance Threshold" a little (for example 0.50). Lower = stricter.']],
        ['Match settings', ['"Match Distance Threshold": how alike a face must be. Lower is stricter (fewer wrong names, more "Unknown").', '"Runner-Up Margin": how much better the best match must be than the second best.', '"Unique 1-to-1 Match": one name can be on one face only.', '"Show Unknown Person": label faces that are not saved.', '"Display Filter": show everybody, or only the people you ticked.']],
        ['How many people at once', ['"Max Simultaneous People" is how many faces the app follows at the same time (1 to 8). It is not a limit on how many people you can save.', '"Experimental: Everyone (names only)" puts a box on every face, also small far ones, and checks names one face at a time. No mood, no auto save. It is slower.']]
    ] },
    { id: 'people', icon: '👥', title: 'Saved people: manage, groups, notes, doubles', tab: 'tab-ai', target: 'enrolledProfilesList', items: [
        ['Switch a person on or off', ['Untick the box next to a name: the app stops looking for that person, but keeps the data.', '"Select All" / "Select None" switch everybody. With a group chosen, they switch only that group.']],
        ['Open a person (rename, remove bad pictures)', ['Press the number button next to the name (for example "6 ▾").', 'Type a new name and press "Rename".', 'Press × on a picture to remove a bad one. Removing the last picture deletes the person.', '× next to the name in the list deletes the whole person.']],
        ['Groups and notes', ['Open a person, type a group (Family, Work...) and a short note, then press "Save group & note".', 'Group buttons appear above the list. Tap one to see only that group.', 'A 📝 mark means the person has a note. Hold the mouse over it to read it.']],
        ['Find doubles (one person saved twice)', ['Press "Find doubles". The app compares all saved people and lists pairs that look like one person.', '"Join, keep ..." puts the two together under the name you choose.', '"Different people" hides that pair from now on.', 'You can also join by renaming one person to the name of the other.']],
        ['Backup: Export JSON and Import JSON', ['"Export JSON" downloads all saved people as one file (names, face numbers, small pictures, groups, notes, mood memory). Keep the file somewhere safe.', '"Import JSON" loads such a file back.', 'The file is not encrypted: anyone who has it can read it.']],
        ['Clear All', ['Deletes every saved person in this browser. When signed in, they are also removed from the cloud at the next sync.']]
    ] },
    { id: 'cloud', icon: '☁', title: 'Cloud account and sign-in', tab: 'tab-ai', target: 'cloudPanel', items: [
        ['What the account does', ['Your saved people are kept in your private cloud store, so they are there on every device you sign in on.', 'They are encrypted on your device with your password before upload. Nobody else can read them.', 'If you forget the password, the cloud copy cannot be opened. Keep an Export JSON backup.']],
        ['Sign in and sign out', ['Type your username and password on the login screen. You stay signed in on this device until you press "Sign out".', '"Sign out" is in the top bar and in the Cloud Account box.']],
        ['Sync', ['Changes are saved to the cloud by themselves, within a few minutes.', '"Sync now" does it at once.', 'If two devices change things, the app joins both lists.']],
        ['Change password', ['Press "Change password", type the old one and the new one twice, then "Save new password".', 'Use 10 letters or more. A short password makes the encryption weak.']],
        ['Settings follow your login', ['Your saved startup settings, your alert choices and your "Different people" answers travel with your login. The newest change wins.']]
    ] },
    { id: 'mood', icon: '😊', title: 'Mood, eyes, age', tab: 'tab-ai', target: 'moodToggleGrid', items: [
        ['The five main switches', ['"Full-Body Person": boxes around whole people.', '"Face Box": a box around each face.', '"Eye Tracking": where the eyes look, and blinks.', '"Mood & Smile": the mood of each face.', '"Age & Gender": a rough guess only.']],
        ['Choose which moods to look for', ['Tap a mood tile to switch it on or off.', 'Shortcuts: "Smile Only", "Basic 7", "Cues 7", "Lie Cues", "All", "None", "Invert".']],
        ['Mood fine-tuning', ['"Confidence Floor": how sure the app must be before it shows a mood.', '"EMA Smooth": higher reacts faster, lower is steadier.', '"Sleepy Hold": how long eyes must be closed to count as sleepy.', '"Subtle Boost": makes small expressions count more.', '"Reset" brings back the normal values.']],
        ['Better mood for one person', ['"Resting Baseline": press "Calibrate Resting Face (3s)" with a relaxed face. The app then knows your normal face.', '"Precise Mood (Face Mesh)": a finer face model. More exact, a bit slower.', '"Personal Mood Memory": the app learns each saved person\'s normal face over time.']],
        ['Vibe Guess', ['A friendly sentence about the mood. "Show as name on box" puts it on the face. "Advanced Vibe" looks at the last 12 seconds instead of one moment.', 'It is a guess for fun, not a fact.']]
    ] },
    { id: 'watch', icon: '🔔', title: 'People Watch: counter, visit log, alerts', tab: 'tab-ai', target: 'visitsCard', items: [
        ['The four numbers', ['"In view now": people in the picture.', '"Most at once today": the highest number today.', '"Saved people seen today": how many different saved people.', '"Unknown faces now": faces that are not saved.']],
        ['Visit log', ['Shows who was seen, from when to when, and for how long. Face ID must be on.', 'A visit ends when the person is not seen for 20 seconds.', '"Export Visits CSV" saves the list as a file you can open in Excel.']],
        ['Alerts', ['Tap a saved person to get a message and a sound when they arrive.', 'Tap a 👥 group to get it for anyone in that group.', '"An unknown person appears" alerts for a face that is not saved.', '"Sound" switches the sound off or on. The same alert does not repeat within one minute.']],
        ['Photo, voice and watch zone', ['"Save a photo": every alert keeps a small picture with the person marked. The photos show under the visit log; a 📷 in the log opens the photo of that visit. The newest 50 are kept, in this browser only.', '"Say it out loud": the computer speaks the alert ("Unknown person in view"). "Test voice" lets you hear it.', '"Draw zone": drag a box on the camera picture, for example over the door. With "Alert only inside the zone" on, alerts fire only for a person inside the dashed box. The counter still counts the whole picture.', '"Draw again" changes the box, "Remove zone" deletes it. All three extras are off until you switch them on.']]
    ] },
    { id: 'hands', icon: '✋', title: 'Hand Signs (experimental)', tab: 'tab-ai', target: 'handCard', items: [
        ['Control the app with your hand', ['Switch "Use hand signs" on. The first time it loads a small model (internet needed once).', 'Show a sign to the camera and hold it for one second. A small bar on the picture fills, then the action runs.', 'Seven signs: thumbs up, thumbs down, open palm, fist, victory, pointing up, love you.', 'For each sign pick what it does: snapshot, start / stop recording, detection, sound, mirror, full screen, next preset, or say who is in view.']],
        ['Good to know', ['After an action the signs rest for 3 seconds, so nothing runs twice.', 'A snapshot by sign is saved straight to your downloads, without the preview window.', 'No sign can delete anything or stop the camera.', 'It costs a little speed while it is on. Off costs nothing.']]
    ] },
    { id: 'moodlog', icon: '📊', title: 'Mood History', tab: 'tab-ai', target: 'moodLogCard', items: [
        ['What it shows', ['For each saved person: how long they showed each mood, as bars, and one small cell per day.', 'Face ID and Mood must both be on.', 'Choose the person and "Today", "Last 7 days" or "Last 14 days".']],
        ['Good to know', ['It is kept in this browser only, for 14 days.', '"Export Moods CSV" saves it as a file. "Clear" deletes it.']]
    ] },
    { id: 'focus', icon: '★', title: 'Tap a face to focus', tab: 'tab-ai', target: 'cameraStage', items: [
        ['Follow one face', ['Tap a face on the camera picture. It gets a yellow dashed ring and a ★.', 'The side numbers, the games and the log now follow that face.', 'Tap the face again, or the yellow pill at the bottom left, to release.', 'If a saved person leaves and comes back within a minute, the focus returns to them.']]
    ] },
    { id: 'log', icon: '📝', title: 'Session Logger', tab: 'tab-ai', target: 'logPreviewList', items: [
        ['Record what the camera sees', ['Switch "Auto-Log" on. Once a second one line is written: people, names, mood, eyes.', '"Copy Summary" copies a short text. "Export CSV" / "Export JSON" save the whole log. "Clear" empties it.']]
    ] },
    { id: 'photo', icon: '🖼', title: 'Photo Analyzer', tab: 'tab-photo', target: 'tab-photo', items: [
        ['Check a photo', ['Press "Upload Photo", drop a photo on the box, or paste one (Ctrl+V).', 'The app finds the faces and shows names, moods and a rough age.', 'Below the photo there is one card per face. Click a card to light up that face.']],
        ['What to show on the photo', ['Tick or untick: Face Boxes, Full-Body, Names, Moods, Age/Gender, 68pt Landmarks.', '"Blur Unknown" hides faces that are not saved. "Spotlight Matched" darkens everything except saved people.', '"Auto-Enhance Dark" brightens a dark photo before checking it.']],
        ['Save or share the result', ['"Download PNG" saves the photo with the boxes and labels.', '"Copy Report" copies a text list of the people.', '"Re-Analyze" checks the photo again after you changed a setting or saved a new person.']],
        ['Save a person from a photo', ['On a face card, type a name and press "+ Enroll Live". For a known person the button is "+ Add Angle": it adds one more picture to them.']]
    ] },
    { id: 'lie', icon: '🕵', title: 'Lie Detector (for fun)', tab: 'tab-lie', target: 'tab-lie', items: [
        ['How to play', ['Switch the meter on and press "Calibrate (3s)" while the person is relaxed.', 'Ask a question and press "Ask (5s)". After 5 seconds a verdict stamp appears.', '"Mic" adds the voice (pitch, hesitation). It stays on your device.', 'It reads eye movement, blinks and mood changes. It is a game. It cannot tell if someone lies.']]
    ] },
    { id: 'games', icon: '🎮', title: 'Games, AR and Themes', tab: 'tab-games', target: 'tab-games', items: [
        ['Fun looks', ['"Live AR Props": sunglasses, laser eyes, halo, floating mood emoji.', '"Camera Theme": Matrix green, thermal, comic, cyber.', '"Live Face Privacy": pixelate or blur all faces in the live picture.']],
        ['Games', ['"Try Not to Laugh": the timer stops when you smile.', '"Don\'t Blink": the timer stops when you blink.', '"2-Player Mood Battle": two people, "Smile Race" or "Mood Duel".']]
    ] },
    { id: 'booth', icon: '📸', title: 'Booth and Boost', tab: 'tab-booth', target: 'tab-booth', items: [
        ['Auto-Smile Photo Booth', ['Switch it on. When a person smiles (or everybody, your choice), it counts 3-2-1 and takes a photo.']],
        ['Drowsiness / Focus Alarm', ['Plays a sound when the eyes stay closed too long, or on yawning. "Eyes Closed Hold" sets how long.']],
        ['Session Mood Chart', ['Shows how much of each mood was seen since you started. Mood must be on.']],
        ['Dark or backlit room', ['"Camera Enhancement": Brightness, Contrast, Saturation, with quick buttons "Backlight" and "Low Light".', '"Face-ROI Backlight Boost" brightens only the face for the AI.', '"Turbo Downscale Mode" gives more speed with a smaller AI picture.']]
    ] },
    { id: 'ghost', icon: '👻', title: 'Ghost Detector (for fun)', tab: 'tab-ghost', target: 'tab-ghost', items: [
        ['How to use', ['Start the camera, point it at a quiet room and press "Start Watching".', 'For the first 10 seconds it learns the room: things that always move (a fan, a screen) and patterns that look like a face are ignored afterwards. Stay out of the picture.', 'Every sign gets a strength from 0 to 100%. Only alerts of 70% and more are kept, with a picture. Weaker signals are only counted.', 'It reacts to small movements, faint face-like shapes and light changes. It finds movement and shapes, not ghosts.', 'Microphone, motion and magnetic sensors are optional. Each asks for permission when you press its button.', 'The evidence log keeps the last 24 alerts until you close the page. Two different signs close together make each other stronger.']]
    ] },
    { id: 'tips', icon: '💡', title: 'Tips and problems', tab: null, target: null, items: [
        ['The app is slow', ['Switch off what you do not need ("All Off", then only the feature you want).', 'Set "Speed" to Eco. Lower "Max Simultaneous People".', 'Mood with Face Mesh, Age & Gender and Full-Body are the heaviest.', 'The first time a feature is switched on it loads its model. That takes a few seconds once.']],
        ['Faces far away are not found', ['Move closer, add light, or use "Experimental: Everyone (names only)".']],
        ['Names are wrong or jump', ['Save more angles of the person ("+ Add Live Angle"), keep "Growing Profiles" on.', 'Lower "Match Distance Threshold" a little. Run "Find doubles".']],
        ['My saved people are gone', ['Saved people belong to the login that used this browser last. Sign in with your own login and press "Sync now".', 'Clearing the browser data removes the local copy. The cloud copy comes back after sign-in.']],
        ['Privacy', ['Camera pictures stay on your device. Only your saved people (and your settings) go to your cloud account, encrypted with your password.', 'Visit log and mood history stay in this browser.']],
        ['On a phone', ['The bar at the bottom has 5 pages: Live (camera and main switches), People (Face ID and saved people), Mood, Watch (People Watch and the log) and More (photo, games, booth, this guide).', 'A box with a ▸ is folded: tap its title to open it.', 'Rarely used settings are behind a "⚙ ... ▸" button.', 'Use "Flip Camera" for the back camera. Eco speed is best.']],
        ['On a wide screen', ['On a wide window the page turns into columns, so the camera stays in view while you scroll the settings.', 'Very wide (1600 px and more): saved people on the left, camera in the middle, everything else on the right. Medium (1280 px and more): camera on the left, settings on the right.', 'The "Layout: Columns" button at the top opens a small menu. ◀ ▶ move a section left or right, so the camera can be in the middle, on the left or on the right.', 'Untick a section to hide it: the others take its room. With only one section ticked it gets the full page. Hiding switches nothing off: a hidden camera keeps running.', 'Drag the thin line between two sections to make one wider and the other narrower. Double-click the line for the normal width.', '"Classic" in the same menu gives the old one-column page, "Reset layout" puts everything back. Your choices are remembered on this computer.', 'In columns the picture fills its column, so "Size" and "Pin on Top" are hidden. "Full Screen" works as before.']]
    ] }
];

let helpBuilt = false, helpPrevOverflow = '';
function helpBuild() {
    if (helpBuilt) return;
    helpBuilt = true;
    HELP_SECTIONS.forEach(sec => {
        const chip = document.createElement('button');
        chip.type = 'button'; chip.textContent = `${sec.icon} ${sec.title.split(':')[0]}`;
        chip.className = 'px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 text-[11px] font-semibold cursor-pointer';
        chip.addEventListener('click', () => { const node = el(`help-${sec.id}`); if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        chip.dataset.sec = sec.id; helpToc.appendChild(chip);

        const box = document.createElement('section'); box.id = `help-${sec.id}`; box.className = 'rounded-2xl bg-slate-900 border border-slate-800 p-3 space-y-2';
        const head = document.createElement('div'); head.className = 'flex flex-wrap items-center justify-between gap-2';
        const h = document.createElement('h3'); h.className = 'text-sm font-bold text-white'; h.textContent = `${sec.icon} ${sec.title}`;
        head.appendChild(h);
        if (sec.tab) {
            const go = document.createElement('button');
            go.type = 'button'; go.textContent = 'Take me there →';
            go.className = 'px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer';
            go.addEventListener('click', () => helpGoTo(sec));
            head.appendChild(go);
        }
        box.appendChild(head);
        sec.items.forEach(([title, lines]) => {
            const d = document.createElement('details'); d.className = 'help-item rounded-xl bg-slate-950 border border-slate-800 px-3 py-2';
            const s = document.createElement('summary'); s.className = 'text-xs font-semibold text-indigo-200 cursor-pointer'; s.textContent = title;
            const ul = document.createElement('ul'); ul.className = 'mt-1.5 space-y-1 list-disc pl-5 text-xs text-slate-300 leading-relaxed';
            lines.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
            d.append(s, ul); d.dataset.text = `${sec.title} ${title} ${lines.join(' ')}`.toLowerCase();
            box.appendChild(d);
        });
        helpBody.appendChild(box);
    });
}
// The search box: shows only the items that hold every typed word, and opens them
function helpFilter() {
    const words = helpSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    helpBody.querySelectorAll('section').forEach(box => {
        let any = false;
        box.querySelectorAll('.help-item').forEach(d => {
            const hit = words.every(w => d.dataset.text.includes(w));
            d.classList.toggle('hidden', !hit); d.open = Boolean(words.length) && hit;
            if (hit) { any = true; shown++; }
        });
        box.classList.toggle('hidden', !any);
        const chip = helpToc.querySelector(`[data-sec="${box.id.slice(5)}"]`); if (chip) chip.classList.toggle('hidden', !any);
    });
    helpEmpty.classList.toggle('hidden', shown > 0);
}
function helpOpen() {
    helpBuild();
    helpPrevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    helpModal.classList.remove('hidden');
    helpSearch.value = ''; helpFilter(); helpBody.scrollTop = 0;
    if (!isPhoneLike) helpSearch.focus();      // on a phone the keyboard would cover the guide
}
function helpClose() {
    if (helpModal.classList.contains('hidden')) return;
    helpModal.classList.add('hidden');
    document.documentElement.style.overflow = helpPrevOverflow;
    helpBtn.focus();
}
// Closes the guide, opens the right tab and scrolls to the feature
function helpGoTo(sec) {
    helpClose();
    const tabBtn = document.querySelector(`.studio-tab-btn[data-tab="${sec.tab}"]`);
    if (tabBtn) tabBtn.click();
    const node = el(sec.target);
    if (!node) return;
    mobileReveal(node);      // phone layout (js/mobile.js): the right page, the box unfolded
    wideReveal(node);        // wide layout (js/wide.js): a hidden section is shown again
    setTimeout(() => {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        node.classList.add('ring-2', 'ring-amber-400');
        setTimeout(() => node.classList.remove('ring-2', 'ring-amber-400'), 2200);
    }, 60);
}
helpBtn.addEventListener('click', helpOpen);
helpCloseBtn.addEventListener('click', helpClose);
helpSearch.addEventListener('input', helpFilter);
helpModal.addEventListener('click', e => { if (e.target === helpModal) helpClose(); });      // a click beside the window closes it
document.addEventListener('keydown', e => { if (e.key === 'Escape') helpClose(); });
if (window.location.hash === '#guide') helpOpen();      // a link ending in #guide opens the guide directly
