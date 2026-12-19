// Camera Studio - wide.js
// Wide-screen layout: columns, so the camera stays in view while the settings scroll
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 29. WIDE-SCREEN LAYOUT
// 1280 px wide and more: two columns  - camera | everything else.
// 1600 px wide and more: three columns - saved people | camera (middle) | everything else.
// The page is still one page: the blocks are only moved into the column holders (#wideGrid) and moved
// back exactly where they were when the window gets smaller or the user picks the classic layout.
// The page keeps its normal scrolling (fastest for the browser); the header, the camera column, the
// people column and the tab bar are "sticky", so they stay in view.
// The look is in css/style.css ("w-cols", "w-two", "w-three" on <body>). Nothing here touches the AI loop.
// =========================================================================
const WIDE_KEY = 'camera_studio_wide_v1';           // 'classic' = the user switched the columns off
const wideMqTwo = window.matchMedia('(min-width: 1280px)'), wideMqThree = window.matchMedia('(min-width: 1600px)');
const widePeople = el('widePeople'), wideCam = el('wideCam'), wideMain = el('wideMain'), wideToggleBtn = el('wideToggleBtn');
const WIDE_TABS = ['tabsNav', 'tab-ai', 'tab-photo', 'tab-lie', 'tab-games', 'tab-ghost', 'tab-booth'];
const WIDE_PLAN = {
    two: [[wideCam, ['stageDock', 'camControls', 'presetBar']], [wideMain, WIDE_TABS]],
    three: [[widePeople, ['faceIdPanel']], [wideCam, ['stageDock', 'camControls', 'presetBar', 'coreSwitches']], [wideMain, WIDE_TABS]]
};
let wideMode = 'off';                 // 'off' | 'two' | 'three'
let wideMoved = [];                   // [block, marker left at its old place]
let wideClassic = false;
try { wideClassic = localStorage.getItem(WIDE_KEY) === 'classic'; } catch (_) {}

function wideRestore() {
    wideMoved.reverse().forEach(([node, mark]) => { mark.parentNode.insertBefore(node, mark); mark.remove(); });
    wideMoved = [];
}
function wideApply() {
    const want = (wideClassic || !wideMqTwo.matches) ? 'off' : (wideMqThree.matches ? 'three' : 'two');
    wideToggleBtn.classList.toggle('hidden', !wideMqTwo.matches);
    wideToggleBtn.textContent = wideClassic ? '▥ Layout: Classic' : '▥ Layout: Columns';
    if (want === wideMode) return;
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
    wideOnTabChange(currentTab);
    // the camera picture has a new size: the drawing layer follows
    syncCanvasSizes(); redrawCurrentOverlay(); drawPolygraphGraph();
}
// Called by switchTab() (js/utils.js). The Photo Analyzer needs room: with three columns the people column makes way.
function wideOnTabChange(tabId) {
    document.body.classList.toggle('w-photo', wideMode === 'three' && tabId === 'tab-photo');
    if (wideMode !== 'off' && window.scrollY > 0) window.scrollTo(0, 0);      // the tab bar stays in view: a new tab starts at its top
}

wideToggleBtn.addEventListener('click', () => {
    wideClassic = !wideClassic;
    try { localStorage.setItem(WIDE_KEY, wideClassic ? 'classic' : 'columns'); } catch (_) {}
    wideApply();
});
[wideMqTwo, wideMqThree].forEach(mq => { if (mq.addEventListener) mq.addEventListener('change', wideApply); else if (mq.addListener) mq.addListener(wideApply); });
// the sticky parts sit right under the header: tell the style sheet how tall the header is
const wideHeader = document.querySelector('#appRoot > header');
function wideSetTop() { document.documentElement.style.setProperty('--wide-top', `${wideHeader.offsetHeight}px`); }
if (window.ResizeObserver) new ResizeObserver(wideSetTop).observe(wideHeader);
wideApply(); wideSetTop();
