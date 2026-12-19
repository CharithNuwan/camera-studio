// Camera Studio - mobile.js
// Phone layout: bottom bar with 5 pages, folding boxes, expert settings tucked away
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 28. PHONE LAYOUT
// Only on a phone-sized screen (640 px wide or less) the body gets the class "m-phone". Everything else is
// CSS (css/style.css): a block marked data-mpage="people" is shown only on the People page, a box marked
// data-fold can be folded, a block marked data-expert hides behind a "More settings" button.
// On a wider screen none of this is active, so the laptop view is unchanged. Nothing here touches the AI loop.
// =========================================================================
const MOBILE_KEY = 'camera_studio_mobile_v1';
const MOBILE_PAGES = ['live', 'people', 'mood', 'watch', 'more'];
const mobileMq = window.matchMedia('(max-width: 640px)');
const mobileNav = el('mobileNav'), mobileMore = el('mobileMore');

let mobileState = { page: 'live', folds: {} };      // folds: box key -> true (open) / false (closed), only what the user changed
const isMobileLayout = () => document.body.classList.contains('m-phone');

function mobileLoad() {
    try {
        const s = JSON.parse(localStorage.getItem(MOBILE_KEY) || 'null');
        if (s && typeof s === 'object') mobileState = { page: MOBILE_PAGES.includes(s.page) ? s.page : 'live', folds: (s.folds && typeof s.folds === 'object') ? s.folds : {} };
    } catch (_) {}
}
function mobileStore() { try { localStorage.setItem(MOBILE_KEY, JSON.stringify(mobileState)); } catch (_) {} }
function mobilePaintNav() {
    mobileNav.querySelectorAll('button').forEach(b => {
        const on = b.dataset.mnav === mobileState.page;
        b.classList.toggle('is-on', on); b.setAttribute('aria-current', on ? 'page' : 'false');
    });
}
// Shows one page. The first four pages live in the first tab; "more" is the menu of the other tabs.
function mobileSetPage(page, scrollTop = true) {
    mobileState.page = page; document.body.dataset.mpage = page;
    if (currentTab !== 'tab-ai') switchTab('tab-ai');
    mobilePaintNav(); mobileStore();
    if (scrollTop && isMobileLayout()) window.scrollTo(0, 0);
}
// Called by switchTab() (js/utils.js): another tab than the first one belongs to "More"
function mobileOnTabChange(tabId) {
    if (tabId !== 'tab-ai' && mobileState.page !== 'more') { mobileState.page = 'more'; document.body.dataset.mpage = 'more'; mobileStore(); }
    mobilePaintNav();
}

// ---- folding boxes ----
const mobileFoldIsOpen = box => (box.dataset.fold in mobileState.folds) ? Boolean(mobileState.folds[box.dataset.fold]) : box.hasAttribute('data-fold-open');
function mobilePaintFold(box) {
    const open = mobileFoldIsOpen(box), head = box.firstElementChild;
    box.classList.toggle('m-closed', !open);
    if (isMobileLayout()) { head.setAttribute('role', 'button'); head.setAttribute('tabindex', '0'); head.setAttribute('aria-expanded', String(open)); }
    else { head.removeAttribute('role'); head.removeAttribute('tabindex'); head.removeAttribute('aria-expanded'); }
}
function mobileToggleFold(box, open) {
    mobileState.folds[box.dataset.fold] = (open === undefined) ? !mobileFoldIsOpen(box) : open;
    mobilePaintFold(box); mobileStore();
}
const mobileFoldHeadOf = e => (isMobileLayout() && !e.target.closest('button, input, select, textarea, label, a')) ? e.target.closest('[data-fold-head]') : null;
document.addEventListener('click', e => { const head = mobileFoldHeadOf(e); if (head) mobileToggleFold(head.parentElement); });
document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const head = mobileFoldHeadOf(e);
    if (head && e.target === head) { e.preventDefault(); mobileToggleFold(head.parentElement); }
});

// ---- expert settings: one "More settings" button in front of each such block ----
function mobilePaintExpert(block) {
    const btn = block.previousElementSibling, open = block.classList.contains('m-show');
    btn.textContent = `⚙ ${block.dataset.expert || 'More settings'} ${open ? '▾' : '▸'}`;
    btn.setAttribute('aria-expanded', String(open));
}
function mobileBuildExpertButtons() {
    document.querySelectorAll('[data-expert]').forEach(block => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'm-expert-btn';
        btn.addEventListener('click', () => { block.classList.toggle('m-show'); mobilePaintExpert(block); });
        block.parentElement.insertBefore(btn, block);
        mobilePaintExpert(block);
    });
}

// Makes a place on the page visible (right page, box unfolded, expert block shown). Used by the Guide.
function mobileReveal(node) {
    if (!isMobileLayout() || !node) return;
    const tab = node.closest('.tab-panel'), holder = node.closest('[data-mpage]:not(body)');      // (the body carries the page that is shown now)
    if (holder) mobileSetPage(holder.dataset.mpage.split(' ')[0], false);
    else if (tab && tab.id !== 'tab-ai') mobileOnTabChange(tab.id);
    for (let box = node.closest('[data-fold]'); box; box = box.parentElement.closest('[data-fold]')) mobileToggleFold(box, true);
    const expert = node.closest('[data-expert]');
    if (expert && !expert.classList.contains('m-show')) { expert.classList.add('m-show'); mobilePaintExpert(expert); }
}

function mobileApply() {
    document.body.classList.toggle('m-phone', mobileMq.matches);
    document.body.dataset.mpage = (currentTab !== 'tab-ai') ? 'more' : mobileState.page;
    document.querySelectorAll('[data-fold]').forEach(mobilePaintFold);
    mobilePaintNav();
}

mobileNav.querySelectorAll('button').forEach(b => b.addEventListener('click', () => mobileSetPage(b.dataset.mnav)));
mobileMore.querySelectorAll('[data-go-tab]').forEach(b => b.addEventListener('click', () => { switchTab(b.dataset.goTab); window.scrollTo(0, 0); }));
el('mobileGuideBtn').addEventListener('click', () => helpOpen());
document.querySelectorAll('[data-fold]').forEach(box => box.firstElementChild.setAttribute('data-fold-head', ''));
mobileBuildExpertButtons();
mobileLoad();
if (mobileState.page === 'more') mobileState.page = 'live';      // a fresh start opens on the camera page
mobileApply();
if (mobileMq.addEventListener) mobileMq.addEventListener('change', mobileApply); else if (mobileMq.addListener) mobileMq.addListener(mobileApply);
