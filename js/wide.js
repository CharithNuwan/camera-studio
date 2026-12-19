// Camera Studio - wide.js
// Wide-screen layout: columns, so the camera stays in view while the settings scroll
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 29. WIDE-SCREEN LAYOUT
// 1280 px wide and more: two sections  - Camera | Settings (the saved people sit inside Settings).
// 1600 px wide and more: three sections - People | Camera | Settings.
// The "Layout" button in the top bar opens a menu: the user picks the order of the sections, hides the
// ones they do not need (the others take the room) or goes back to the classic one-column page.
// The page is still one page: the blocks are only moved into the column holders (#wideGrid) and moved
// back exactly where they were when the window gets smaller or the user picks the classic layout.
// The page keeps its normal scrolling (fastest for the browser); the header, the camera column, the
// people column and the tab bar are "sticky", so they stay in view.
// The look is in css/style.css ("w-cols", "w-two", "w-three" on <body>). Nothing here touches the AI loop.
// =========================================================================
const WIDE_KEY = 'camera_studio_wide_v1';           // {classic, order, hide} - kept per browser, not synced
const wideMqTwo = window.matchMedia('(min-width: 1280px)'), wideMqThree = window.matchMedia('(min-width: 1600px)');
const widePeople = el('widePeople'), wideCam = el('wideCam'), wideMain = el('wideMain'), wideGrid = el('wideGrid');
const wideToggleBtn = el('wideToggleBtn'), wideMenu = el('wideMenu'), wideRows = el('wideRows'), wideMenuHint = el('wideMenuHint');
const wideColsBtn = el('wideColsBtn'), wideClassicBtn = el('wideClassicBtn'), wideResetBtn = el('wideResetBtn');
const WIDE_SECTIONS = { people: { col: widePeople, label: 'People' }, cam: { col: wideCam, label: 'Camera' }, main: { col: wideMain, label: 'Settings' } };
const WIDE_ORDER = ['people', 'cam', 'main'];
const WIDE_TABS = ['tabsNav', 'tab-ai', 'tab-photo', 'tab-lie', 'tab-games', 'tab-ghost', 'tab-booth'];
const WIDE_PLAN = {
    two: [[wideCam, ['stageDock', 'camControls', 'presetBar']], [wideMain, WIDE_TABS]],
    three: [[widePeople, ['faceIdPanel']], [wideCam, ['stageDock', 'camControls', 'presetBar', 'coreSwitches']], [wideMain, WIDE_TABS]]
};
let wideMode = 'off';                 // 'off' | 'two' | 'three'
let wideMoved = [];                   // [block, marker left at its old place]
let wideCfg = { classic: false, order: WIDE_ORDER.slice(), hide: {} };
try {
    const raw = localStorage.getItem(WIDE_KEY);
    if (raw === 'classic') wideCfg.classic = true;                   // what the first version stored
    else if (raw && raw[0] === '{') {
        const c = JSON.parse(raw);
        wideCfg.classic = c.classic === true;
        if (Array.isArray(c.order) && c.order.length === 3 && WIDE_ORDER.every(s => c.order.includes(s))) wideCfg.order = c.order.slice();
        WIDE_ORDER.forEach(s => { if (c.hide && c.hide[s] === true) wideCfg.hide[s] = true; });
    }
} catch (_) {}
function wideSave() { try { localStorage.setItem(WIDE_KEY, JSON.stringify(wideCfg)); } catch (_) {} }

// The sections this window width has, in the user's order (two columns: the people are inside Settings)
function wideSections() { return wideMode === 'three' ? wideCfg.order : wideCfg.order.filter(s => s !== 'people'); }
// ...and the ones to show now. The Photo Analyzer needs room: the people section makes way for it.
function wideShown() {
    const shown = wideSections().filter(s => !wideCfg.hide[s] && !(s === 'people' && currentTab === 'tab-photo'));
    return shown.length ? shown : ['main'];          // never an empty page
}

function wideRestore() {
    wideMoved.reverse().forEach(([node, mark]) => { mark.parentNode.insertBefore(node, mark); mark.remove(); });
    wideMoved = [];
}
// Order, show / hide and the width of each section
function wideLayout() {
    if (wideMode === 'off') { wideGrid.style.gridTemplateColumns = ''; document.body.classList.remove('w-cam-big'); return; }
    const shown = wideShown();
    const narrow = shown.includes('people') ? 'people' : 'cam';      // with two sections: this one is the smaller one
    wideGrid.style.gridTemplateColumns = shown.map(s => {
        if (shown.length === 1) return 'minmax(0, 1fr)';
        if (shown.length === 2) return s === narrow ? 'minmax(400px, 5fr)' : 'minmax(0, 7fr)';
        return s === 'cam' ? 'minmax(480px, 1.2fr)' : 'minmax(380px, 1fr)';
    }).join(' ');
    WIDE_ORDER.forEach(s => {
        const col = WIDE_SECTIONS[s].col, at = shown.indexOf(s);
        col.classList.toggle('w-hide', at < 0); col.style.order = String(Math.max(at, 0));
    });
    // Settings hidden: the camera has the big part of the page, so the picture may be bigger
    document.body.classList.toggle('w-cam-big', shown.includes('cam') && !shown.includes('main'));
    // the camera picture has a new size: the drawing layer follows
    syncCanvasSizes(); redrawCurrentOverlay(); drawPolygraphGraph();
}
function wideApply() {
    const want = (wideCfg.classic || !wideMqTwo.matches) ? 'off' : (wideMqThree.matches ? 'three' : 'two');
    el('wideMenuWrap').classList.toggle('hidden', !wideMqTwo.matches);
    wideToggleBtn.textContent = wideCfg.classic ? '▥ Layout: Classic' : '▥ Layout: Columns';
    if (!wideMqTwo.matches) wideMenuClose();
    if (want !== wideMode) {
        wideRestore();
        wideMode = want;
        if (want !== 'off') {
            WIDE_PLAN[want].forEach(([col, ids]) => ids.forEach(id => {
                const node = el(id), mark = document.createComment(`wide:${id}`);
                node.parentNode.insertBefore(mark, node); col.appendChild(node);
                wideMoved.push([node, mark]);
            }));
            window.scrollTo(0, 0);
        }
        document.body.classList.toggle('w-cols', want !== 'off');
        document.body.classList.toggle('w-two', want === 'two');
        document.body.classList.toggle('w-three', want === 'three');
        if (want === 'off') { syncCanvasSizes(); redrawCurrentOverlay(); drawPolygraphGraph(); }
    }
    wideLayout(); wideMenuRender();
}
// Called by switchTab() (js/utils.js)
function wideOnTabChange() {
    if (wideMode === 'off') return;
    wideLayout(); wideMenuRender();
    if (window.scrollY > 0) window.scrollTo(0, 0);      // the tab bar stays in view: a new tab starts at its top
}
// Called by the Guide's "Take me there": a hidden section that holds the wanted box is shown again
function wideReveal(node) {
    if (wideMode === 'off' || !node) return;
    const sec = WIDE_ORDER.find(s => WIDE_SECTIONS[s].col.contains(node));
    if (sec && wideCfg.hide[sec]) { wideCfg.hide[sec] = false; wideSave(); wideLayout(); wideMenuRender(); }
}

// ---- the Layout menu ----
function wideMenuRender() {
    if (wideMenu.classList.contains('hidden')) return;
    const on = wideMode !== 'off', secs = on ? wideSections() : [], shown = on ? wideShown() : [];
    [[wideColsBtn, !wideCfg.classic], [wideClassicBtn, wideCfg.classic]].forEach(([b, active]) => {
        b.classList.toggle('bg-indigo-600', active); b.classList.toggle('text-white', active); b.classList.toggle('border-indigo-400', active);
        b.classList.toggle('bg-slate-900', !active); b.classList.toggle('text-slate-300', !active); b.classList.toggle('border-slate-700', !active);
    });
    wideRows.textContent = '';
    wideRows.classList.toggle('opacity-40', !on);
    const places = shown.length === 1 ? ['full page'] : shown.length === 2 ? ['left', 'right'] : ['left', 'middle', 'right'];
    wideCfg.order.forEach(s => {
        const inUse = secs.includes(s), at = secs.indexOf(s), vis = shown.indexOf(s);
        const row = document.createElement('div');
        row.className = 'flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800';
        const arrow = (text, dir, title) => {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = text; b.title = title; b.dataset.wideMove = `${s}:${dir}`;
            b.disabled = !on || !inUse || at + dir < 0 || at + dir >= secs.length;
            b.className = 'w-7 h-7 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-bold cursor-pointer disabled:opacity-30 disabled:cursor-default';
            return b;
        };
        const name = document.createElement('div');
        name.className = 'flex-1 min-w-0';
        const where = !inUse ? 'inside Settings at this window width' : vis >= 0 ? places[vis] : (wideCfg.hide[s] ? 'hidden' : 'makes way for the photo');
        name.innerHTML = `<div class="font-bold text-slate-100">${WIDE_SECTIONS[s].label}</div><div class="text-[10px] text-slate-400">${where}</div>`;
        const box = document.createElement('input');
        box.type = 'checkbox'; box.checked = inUse && !wideCfg.hide[s]; box.dataset.wideShow = s; box.title = `Show or hide ${WIDE_SECTIONS[s].label}`;
        box.setAttribute('aria-label', box.title);
        // the last section on the page cannot be switched off
        box.disabled = !on || !inUse || (!wideCfg.hide[s] && secs.filter(x => !wideCfg.hide[x]).length <= 1);
        box.className = 'w-4 h-4 rounded accent-indigo-500 cursor-pointer disabled:cursor-default';
        row.append(arrow('◀', -1, 'Move to the left'), arrow('▶', 1, 'Move to the right'), name, box);
        wideRows.appendChild(row);
    });
    wideMenuHint.textContent = !on ? 'Classic: one column, as before. Pick Columns to arrange the sections.'
        : (wideCfg.hide.cam ? 'The camera is only hidden: it keeps running, alerts and logs keep working.' : 'A hidden section gives its room to the others. Hiding does not switch anything off.');
}
function wideMenuOpen() { wideMenu.classList.remove('hidden'); wideToggleBtn.setAttribute('aria-expanded', 'true'); wideMenuRender(); }
function wideMenuClose() { wideMenu.classList.add('hidden'); wideToggleBtn.setAttribute('aria-expanded', 'false'); }

wideToggleBtn.addEventListener('click', () => { if (wideMenu.classList.contains('hidden')) wideMenuOpen(); else wideMenuClose(); });
wideColsBtn.addEventListener('click', () => { wideCfg.classic = false; wideSave(); wideApply(); });
wideClassicBtn.addEventListener('click', () => { wideCfg.classic = true; wideSave(); wideApply(); });
wideResetBtn.addEventListener('click', () => { wideCfg = { classic: false, order: WIDE_ORDER.slice(), hide: {} }; wideSave(); wideApply(); });
wideRows.addEventListener('click', e => {
    const b = e.target.closest('[data-wide-move]');
    if (!b || b.disabled) return;
    const [sec, dir] = b.dataset.wideMove.split(':'), secs = wideSections(), other = secs[secs.indexOf(sec) + Number(dir)];
    if (!other) return;
    const i = wideCfg.order.indexOf(sec), j = wideCfg.order.indexOf(other);
    wideCfg.order[i] = other; wideCfg.order[j] = sec;
    wideSave(); wideLayout(); wideMenuRender();
});
wideRows.addEventListener('change', e => {
    const s = e.target.dataset.wideShow;
    if (!s) return;
    wideCfg.hide[s] = !e.target.checked;
    wideSave(); wideLayout(); wideMenuRender();
});
document.addEventListener('click', e => { if (!wideMenu.classList.contains('hidden') && !e.composedPath().includes(wideMenu) && e.target !== wideToggleBtn) wideMenuClose(); });      // composedPath: a clicked row is rebuilt before this runs
document.addEventListener('keydown', e => { if (e.key === 'Escape') wideMenuClose(); });

[wideMqTwo, wideMqThree].forEach(mq => { if (mq.addEventListener) mq.addEventListener('change', wideApply); else if (mq.addListener) mq.addListener(wideApply); });
// the sticky parts sit right under the header: tell the style sheet how tall the header is
const wideHeader = document.querySelector('#appRoot > header');
function wideSetTop() { document.documentElement.style.setProperty('--wide-top', `${wideHeader.offsetHeight}px`); }
if (window.ResizeObserver) new ResizeObserver(wideSetTop).observe(wideHeader);
wideApply(); wideSetTop();
