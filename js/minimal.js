import {
  LS, store, createVault, esc, hl, fmtDate, fmtTime, shortCat, hashHue,
  loadSavedSort, saveSort, copyText, bindImgDelegation
} from './vault.js';

const VERSION = '3.1.0';
const HUES = [211, 245, 196, 152, 28, 342, 272, 174];
const PAGE = 24;
const $ = id => document.getElementById(id);

// 记住用户本次选择了极简陈列，下次访问首页自动直达
store.set(LS.theme, 'minimal');
store.del('ouyang-pwd');
try { indexedDB.deleteDatabase('ouyang-vault-keys'); } catch { /* 缓存不可用 */ }

let vault = null;
const savedMode = store.get(LS.minimalMode);
const state = {
  cat: 'all',
  tag: null,
  kw: '',
  sort: loadSavedSort(),
  mode: savedMode === 'list' ? 'list' : 'cards'
};

let curList = [], shown = 0;
let activeSheet = null, currentId = null, editRuleId = null;
let routePushed = false, lastTrigger = null;

const $grid = $('grid'), $more = $('more'), $rail = $('rail'), $subrail = $('subrail');
const $search = $('search'), $tagQ = $('tag-q'), $bgDim = $('bg-dim');
const SHEETS = { ql: $('ql-sheet'), tags: $('tag-sheet'), filters: $('filter-sheet') };

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 1600);
}

function sqHtml(b, sz = 'sm', priority = 'low') {
  const img = b._safeFav
    ? `<img src="${esc(b._safeFav)}" alt="" loading="lazy" decoding="async" fetchpriority="${priority}" referrerpolicy="no-referrer" />`
    : '';
  return `<div class="squircle ${sz}">${img}<span>${esc(b._letter)}</span></div>`;
}

function renderFeatured() {
  const show = state.cat === 'all' && !state.tag && !state.kw && vault.visible.length > 0;
  $('featured').hidden = !show;
  if (!show) return;
  const top = vault.getSorted('updated').slice(0, 6);
  $('feat-track').innerHTML = top.map(b => {
    const h = hashHue(b._host, HUES);
    return `<button class="feat-card" style="--h:${h}" data-open="${esc(b.id)}">
      <div class="fc-top">
        ${sqHtml(b, '')}
        <span class="fc-badge">${esc(b._shortCat || '精选')}</span>
      </div>
      <h3 class="fc-title">${esc(b.title || b.url || '(无标题)')}</h3>
      <p class="fc-desc">${esc(b.description || '点击快速查看完整说明与标签。')}</p>
      <div class="fc-foot">
        <span class="fc-host">${esc(b._dhost)}</span>
        <span>${fmtDate(b._u).slice(5)}</span>
      </div>
    </button>`;
  }).join('');
}

function buildRail() {
  $rail.innerHTML = `<span class="rail-thumb" id="rail-thumb"></span>`
    + `<button data-cat="all">全部<i>${vault.visible.length}</i></button>`
    + vault.groups.map(g => `<button data-cat="g:${esc(g.name)}">${esc(g.name)}<i>${g.total}</i></button>`).join('')
    + (vault.catCounts.none ? `<button data-cat="none">未分类<i>${vault.catCounts.none}</i></button>` : '');
  syncRail();
}

function syncRail() {
  const g = vault.activeGroup(state.cat);
  const topKey = state.cat.startsWith('c:') && g ? 'g:' + g.name : state.cat;
  $rail.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.cat === topKey));
  if (!g || g.leaf) {
    $subrail.hidden = true;
    $subrail.innerHTML = '';
  } else {
    $subrail.hidden = false;
    $subrail.innerHTML = `<button class="sub-chip${state.cat === 'g:' + g.name ? ' on' : ''}" data-cat="g:${esc(g.name)}">全部 ${esc(g.name)}</button>`
      + g.children.map(c => `<button class="sub-chip${state.cat === 'c:' + c.id ? ' on' : ''}" data-cat="c:${esc(c.id)}">${esc(shortCat(c.name))} · ${vault.catCounts[c.id]}</button>`).join('');
  }
  requestAnimationFrame(moveThumb);
}

function moveThumb() {
  const on = $rail.querySelector('button.on'), thumb = $('rail-thumb');
  if (!on || !thumb) return;
  thumb.style.width = on.offsetWidth + 'px';
  thumb.style.transform = `translateX(${on.offsetLeft}px)`;
}

function cardHtml(b) {
  const h = hashHue(b._host, HUES);
  const kw = state.kw;
  const openBtn = b._safeUrl
    ? `<a class="get-btn" href="${esc(b._safeUrl)}" target="_blank" rel="noopener noreferrer">打开</a>`
    : '';
  return `<article class="card" style="--h:${h}" tabindex="0" data-open="${esc(b.id)}">
    <div class="c-head">
      ${sqHtml(b, 'sm')}
      <div class="c-titles">
        <h3 class="c-title">${hl(b.title || b.url || '(无标题)', kw)}</h3>
        <div class="c-host" title="${esc(b._host)}">${hl(b._dhost, kw)}</div>
      </div>
    </div>
    ${b.description ? `<p class="c-desc">${hl(b.description, kw)}</p>` : ''}
    <div class="c-foot">
      <div class="c-chips">
        ${b._shortCat ? `<span class="c-cat">${esc(b._shortCat)}</span>` : ''}
        ${b.tags.slice(0, 2).map(t => `<span class="c-tag">#${hl(t, kw)}</span>`).join('')}
      </div>
      ${openBtn}
    </div>
  </article>`;
}

const moreIO = typeof IntersectionObserver !== 'undefined'
  ? new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && shown < curList.length) appendMore();
    }, { rootMargin: '320px 0px' })
  : null;

function updateMore() {
  const rem = curList.length - shown;
  if (rem <= 0) {
    $more.hidden = true;
    $more.innerHTML = '';
    moreIO?.unobserve($more);
    return;
  }
  $more.hidden = false;
  $more.innerHTML = `<button class="nav-pill" data-more style="height:38px;padding:0 20px;font-size:13.5px">显示更多（剩余 ${rem} 项）</button>`;
  moreIO?.observe($more);
}

function appendMore() {
  const next = curList.slice(shown, shown + PAGE);
  if (!next.length) return;
  shown += next.length;
  $grid.insertAdjacentHTML('beforeend', next.map(cardHtml).join(''));
  updateMore();
}

function render() {
  $('st-bm').textContent = vault.visible.length;
  $('st-cat').textContent = vault.catTotal;
  $('st-tag').textContent = vault.tagCounts.length;
  const hiddenN = vault.hiddenCount;
  $('btn-filters').classList.toggle('blue', hiddenN > 0);
  $('btn-filters').textContent = hiddenN ? `筛选 · ${hiddenN}` : '筛选';

  renderFeatured();
  syncRail();
  $('sort-seg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.sort === state.sort));
  $('mode-seg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
  $grid.classList.toggle('list-mode', state.mode === 'list');

  curList = vault.query(state);
  $('ctrl-left').innerHTML = `共 <b>${curList.length}</b> / ${vault.visible.length} 项`
    + (state.tag ? `<button class="tag-pill-on" data-clear-tag>#${esc(state.tag)} ✕</button>` : '');

  shown = Math.min(curList.length, PAGE);
  $grid.innerHTML = shown
    ? curList.slice(0, shown).map(cardHtml).join('')
    : `<div class="empty">没有匹配的书签，请尝试其他关键词。</div>`;
  updateMore();
}

/* ---------- 弹窗 / 路由管理（手机返回键自然关闭） ---------- */
function showSheet(el) {
  if (!activeSheet && document.activeElement instanceof HTMLElement) lastTrigger = document.activeElement;
  for (const s of Object.values(SHEETS)) {
    if (s === el) continue;
    s.classList.remove('on');
    s.setAttribute('inert', '');
  }
  activeSheet = el;
  el.removeAttribute('inert');
  el.classList.add('on');
  $bgDim.classList.add('on');
  document.body.classList.add('lock');
  el.querySelector('.sh-body')?.scrollTo(0, 0);
  if (el === SHEETS.tags && matchMedia('(pointer: fine)').matches) setTimeout(() => $tagQ.focus(), 60);
  else el.focus({ preventScroll: true });
}

function hideAllSheets() {
  if (!activeSheet) return;
  for (const s of Object.values(SHEETS)) {
    s.querySelector('input')?.blur();
    s.classList.remove('on');
    s.setAttribute('inert', '');
  }
  activeSheet = null;
  currentId = null;
  $bgDim.classList.remove('on');
  document.body.classList.remove('lock');
  if (lastTrigger?.isConnected) {
    lastTrigger.focus({ preventScroll: true });
    lastTrigger = null;
  }
}

function navigateHash(hash) {
  if (location.hash === hash) { route(); return; }
  routePushed = true;
  location.hash = hash;
}

function dismissOverlay() {
  if (routePushed) {
    routePushed = false;
    history.back();
  } else {
    hideAllSheets();
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }
}

function renderQuickLook(id) {
  const b = vault.byId[id];
  if (!b) return;
  currentId = id;
  const h = hashHue(b._host, HUES);
  $('ql-kicker').textContent = b._shortCat || '快速查看';
  $('ql-body').innerHTML = `
    <div class="ql-hero" style="--h:${h}">
      ${sqHtml(b, 'lg', 'auto')}
      <div style="min-width:0">
        <h2 class="ql-title">${esc(b.title || '(无标题)')}</h2>
        <div class="ql-host">${esc(b._dhost)}</div>
      </div>
    </div>
    ${b.description ? `<div class="group-box"><div class="group-pad">${esc(b.description)}</div></div>` : ''}
    <div class="group-box">
      <div class="prop-row"><span>网址</span>${b._safeUrl ? `<a class="val" href="${esc(b._safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(b.url)}</a>` : `<span class="val">${esc(b.url || '—')}</span>`}</div>
      <div class="prop-row"><span>分类</span><span class="val">${esc(b._cname || '未分类')}</span></div>
      <div class="prop-row"><span>更新时间</span><span class="val">${fmtDate(b._u)}</span></div>
      <div class="prop-row"><span>创建时间</span><span class="val">${fmtDate(b._c)}</span></div>
    </div>
    <div class="group-box">
      <div class="tag-wrap">
        ${b._cname ? `<button class="tag-btn on" data-dcat="${esc(b.categoryId)}">${esc(b._cname)}</button>` : ''}
        ${b.tags.length ? b.tags.map(t => `<button class="tag-btn" data-dtag="${esc(t)}">#${esc(t)}</button>`).join('') : '<span style="font-size:12.5px;color:var(--ink-3)">无标签</span>'}
      </div>
    </div>
  `;
  $('ql-foot').innerHTML = `
    ${b._safeUrl ? `<a class="btn-blue" href="${esc(b._safeUrl)}" target="_blank" rel="noopener noreferrer">前往网站 ↗</a>` : ''}
    <button class="btn-gray" data-copy>复制链接</button>
  `;
  showSheet(SHEETS.ql);
}

function renderTagsSheet() {
  const k = $tagQ.value.trim(), kl = k.toLowerCase();
  const useCommon = !kl && vault.commonTags.length > 0 && vault.tagCounts.length > 60;
  const list = kl
    ? vault.tagCounts.filter(([t]) => t.toLowerCase().includes(kl))
    : (useCommon ? vault.commonTags : vault.tagCounts);
  $('ts-title').textContent = `全部标签（${vault.tagCounts.length}）`;
  $('tag-wrap').innerHTML = list.length
    ? list.map(([t, n]) => `<button class="tag-btn${state.tag === t ? ' on' : ''}" data-pick-tag="${esc(t)}">#${hl(t, k)} · ${n}</button>`).join('')
    : `<span style="font-size:13px;color:var(--ink-3)">没有包含「${esc(k)}」的标签</span>`;
  const orphan = useCommon ? vault.tagCounts.length - vault.commonTags.length : 0;
  $('tag-note').textContent = orphan ? `另有 ${orphan} 个仅出现一次的标签，输入关键字即可查找` : '';
  $('tag-note').hidden = !orphan;
  $('tag-clear').hidden = !state.tag;
}

function renderFilterSheet() {
  $('fs-title').textContent = vault.hiddenCount ? `内容筛选 · 已隐藏 ${vault.hiddenCount} 条` : '内容筛选';
  $('filter-list').innerHTML = vault.filtRules.map(r => {
    const on = !!vault.filtState[r.id];
    const sub = r.tags.length
      ? esc(r.tags.slice(0, 4).join(' · ')) + (r.tags.length > 4 ? ` 等 ${r.tags.length} 个标签` : '')
      : '未设置标签';
    const editor = editRuleId === r.id ? `
      <div class="f-editor">
        <div class="f-chips">
          ${r.tags.length
            ? r.tags.map((t, idx) => `<span class="f-chip">${esc(t)}<button type="button" data-fdeltag="${idx}" aria-label="移除标签">✕</button></span>`).join('')
            : '<span style="font-size:12px;color:var(--ink-3)">暂无标签，在下方输入添加</span>'}
        </div>
        <input class="field-in" data-fnewtag type="text" placeholder="输入标签后回车添加（可用逗号分隔多个）" />
        ${r.builtin ? '' : '<div style="margin-top:10px"><button type="button" class="btn-danger" data-frmdel>删除此规则</button></div>'}
      </div>` : '';
    return `<div class="f-item">
      <div class="f-row">
        <button type="button" class="f-trigger" data-redit="${esc(r.id)}" aria-expanded="${editRuleId === r.id}">
          <div class="f-name">${esc(r.name)}</div>
          <div class="f-sub">${sub}</div>
        </button>
        <button type="button" class="ios-switch${on ? ' on' : ''}" data-fswitch="${esc(r.id)}" role="switch" aria-checked="${on}" aria-label="${esc(r.name)}"></button>
      </div>
      ${editor}
    </div>`;
  }).join('');
}

function afterFilterChange() {
  if (state.cat.startsWith('g:') && !vault.groupMap[state.cat.slice(2)]) state.cat = 'all';
  if (state.cat.startsWith('c:') && !vault.catCounts[state.cat.slice(2)]) state.cat = 'all';
  if (state.tag && !vault.tagCounts.some(([t]) => t === state.tag)) state.tag = null;
  buildRail();
  render();
  renderFilterSheet();
}

function route() {
  if (!vault) return;
  if (location.hash === '#/tags') {
    $tagQ.value = '';
    renderTagsSheet();
    showSheet(SHEETS.tags);
    return;
  }
  if (location.hash === '#/filters') {
    editRuleId = null;
    $('filter-add').hidden = true;
    renderFilterSheet();
    showSheet(SHEETS.filters);
    return;
  }
  const m = location.hash.match(/^#\/b\/(.+)$/);
  let id = null;
  if (m) { try { id = decodeURIComponent(m[1]); } catch { id = null; } }
  if (id && vault.byId[id]) {
    if (currentId !== id) renderQuickLook(id);
  } else {
    routePushed = false;
    hideAllSheets();
  }
}

/* ---------- 事件绑定 ---------- */
bindImgDelegation($grid);
bindImgDelegation($('feat-track'));
bindImgDelegation($('ql-body'));

for (const el of [$rail, $subrail]) {
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    state.cat = b.dataset.cat;
    if (el === $rail) b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    render();
  });
}
$('sort-seg').addEventListener('click', e => {
  const b = e.target.closest('[data-sort]'); if (!b) return;
  state.sort = b.dataset.sort;
  saveSort(state.sort);
  render();
});
$('mode-seg').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  state.mode = b.dataset.mode;
  store.set(LS.minimalMode, state.mode);
  render();
});
$('ctrl-left').addEventListener('click', e => {
  if (e.target.closest('[data-clear-tag]')) { state.tag = null; render(); }
});
$('btn-tags').addEventListener('click', () => navigateHash('#/tags'));
$('btn-filters').addEventListener('click', () => navigateHash('#/filters'));
$tagQ.addEventListener('input', renderTagsSheet);
$tagQ.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const first = $('tag-wrap').querySelector('[data-pick-tag]');
  if (first) first.click();
});
$('tag-sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-pick-tag]');
  if (b) {
    state.tag = state.tag === b.dataset.pickTag ? null : b.dataset.pickTag;
    if (state.tag) state.cat = 'all';
    render();
    dismissOverlay();
    return;
  }
  if (e.target.closest('#tag-clear')) {
    state.tag = null;
    render();
    dismissOverlay();
  }
});

// 筛选规则交互
$('filter-list').addEventListener('click', e => {
  const sw = e.target.closest('[data-fswitch]');
  if (sw) {
    const id = sw.dataset.fswitch;
    vault.toggleRule(id);
    afterFilterChange();
    const rule = vault.filtRules.find(r => r.id === id);
    toast(`${rule?.name || '筛选'}${vault.filtState[id] ? '已开启' : '已关闭'}`);
    return;
  }
  const ed = e.target.closest('[data-redit]');
  if (ed) {
    editRuleId = editRuleId === ed.dataset.redit ? null : ed.dataset.redit;
    renderFilterSheet();
    return;
  }
  const delTag = e.target.closest('[data-fdeltag]');
  if (delTag && editRuleId) {
    vault.removeRuleTag(editRuleId, parseInt(delTag.dataset.fdeltag, 10));
    afterFilterChange();
    return;
  }
  if (e.target.closest('[data-frmdel]') && editRuleId) {
    vault.deleteRule(editRuleId);
    editRuleId = null;
    afterFilterChange();
    toast('筛选规则已删除');
  }
});
$('filter-list').addEventListener('keydown', e => {
  const input = e.target.closest('[data-fnewtag]');
  if (!input || e.key !== 'Enter') return;
  e.preventDefault();
  const parts = input.value.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  if (!parts.length || !editRuleId) return;
  vault.addRuleTags(editRuleId, parts);
  afterFilterChange();
});
$('btn-add-filter').addEventListener('click', () => {
  const box = $('filter-add');
  box.hidden = !box.hidden;
  if (!box.hidden) $('filt-name').focus();
});
$('filt-cancel').addEventListener('click', () => {
  $('filter-add').hidden = true;
  $('filt-name').value = '';
  $('filt-tags').value = '';
});
$('filt-save').addEventListener('click', () => {
  const name = $('filt-name').value.trim();
  const tags = $('filt-tags').value.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  if (!name || !tags.length) { toast('请输入名称和至少一个标签'); return; }
  vault.addRule(name, tags);
  $('filter-add').hidden = true;
  $('filt-name').value = '';
  $('filt-tags').value = '';
  afterFilterChange();
  toast('筛选规则已添加并开启');
});

// 搜索防抖
let sTimer;
$search.addEventListener('input', e => {
  clearTimeout(sTimer);
  const v = e.target.value.trim();
  sTimer = setTimeout(() => { state.kw = v; render(); }, 130);
});

// 卡片点击与键盘打开
for (const c of [$grid, $('feat-track')]) {
  c.addEventListener('click', e => {
    if (e.target.closest('.get-btn')) return;
    const item = e.target.closest('[data-open]');
    if (item) navigateHash('#/b/' + encodeURIComponent(item.dataset.open));
  });
}
$grid.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('.get-btn')) return;
  const item = e.target.closest('[data-open]');
  if (!item) return;
  e.preventDefault();
  navigateHash('#/b/' + encodeURIComponent(item.dataset.open));
});

$more.addEventListener('click', e => {
  if (e.target.closest('[data-more]')) appendMore();
});

$('ql-sheet').addEventListener('click', e => {
  const t = e.target.closest('[data-dtag]');
  if (t) { state.tag = t.dataset.dtag; state.cat = 'all'; render(); dismissOverlay(); return; }
  const c = e.target.closest('[data-dcat]');
  if (c) { state.cat = 'c:' + c.dataset.dcat; state.tag = null; render(); dismissOverlay(); return; }
  const cp = e.target.closest('[data-copy]');
  if (cp) {
    const u = vault.byId[currentId]?.url;
    if (u) copyText(u, ok => {
      if (ok) {
        cp.textContent = '✓ 已复制';
        cp.classList.add('done');
        setTimeout(() => { cp.textContent = '复制链接'; cp.classList.remove('done'); }, 1500);
      } else {
        toast('复制失败，请长按网址');
      }
    });
  }
});

// 切回极光版时先记住偏好
function rememberAurora() { store.set(LS.theme, 'aurora'); }
$('btn-aurora').addEventListener('click', rememberAurora);
$('foot').addEventListener('click', e => {
  if (e.target.closest('[data-switch-aurora]')) rememberAurora();
});

$bgDim.addEventListener('click', dismissOverlay);
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) dismissOverlay(); });
addEventListener('hashchange', route);
addEventListener('resize', moveThumb, { passive: true });
addEventListener('keydown', e => {
  if (e.key === 'Escape' && activeSheet) dismissOverlay();
  if (e.key === '/' && !activeSheet && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
    e.preventDefault();
    $search.focus();
  }
});

createVault('data/bookmarks.json').then(v => {
  vault = v;
  if (vault.updatedTs) {
    $('hero-kicker').textContent = `BOOKMARK GALLERY · SYNCED ${fmtTime(vault.updatedTs)}`;
  }
  $('foot').innerHTML = `<span>v${VERSION}</span><a href="index.html?theme=aurora" data-switch-aurora>切换到极光版</a>`
    + (vault.updatedTs ? `<span>数据同步于 ${esc(fmtDate(vault.updatedTs))} ${esc(fmtTime(vault.updatedTs).slice(6))}</span>` : '');
  buildRail();
  render();
  route();
}).catch(err => {
  $grid.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
});
