import { startAurora } from './aurora.js';
import { scramble, countUp, burst, bindTilt, cursorGlow, hueOf, quiet, lite } from './fx.js';

const VERSION = '3.0.0';
const DATA_URL = 'data/encrypted.json';
// 与经典版共用同一套本地存储：密码、排序、内容筛选两边互通
const LS = { pwd: 'ouyang-pwd', sort: 'ouyang-sort', filters: 'ouyang-filters-v1', fx: 'aurora-fx' };
const PAGE = 36;   // 每次追加渲染的卡片数，滚到底部附近再加载下一批

const $ = id => document.getElementById(id);
const root = document.documentElement;
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 隐私模式 */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* 隐私模式 */ } }
};

/* ---------- 状态 ---------- */
let bookmarks = [], categories = [], catMap = {}, byId = {}, updatedAt = '';
let hiddenSet = new Set(), visible = [], catCounts = {}, groups = [], groupMap = {}, tagCounts = [], commonTags = [];
const SORTS = ['updated', 'created', 'title', 'cat'];
const state = { cat: 'all', tag: null, kw: '', sort: SORTS.includes(store.get(LS.sort)) ? store.get(LS.sort) : 'updated' };
let openedFromList = false, lastCard = null, currentId = null;

/* ---------- 工具 ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function hl(text, key) {
  const raw = String(text ?? ''), i = key ? raw.toLowerCase().indexOf(key.toLowerCase()) : -1;
  return i < 0 ? esc(raw) : esc(raw.slice(0, i)) + '<mark>' + esc(raw.slice(i, i + key.length)) + '</mark>' + esc(raw.slice(i + key.length));
}
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u || ''; } };
// 代码托管类站点 owner/repo 比域名更有信息量
const PATH_HOSTS = ['github.com', 'gitlab.com', 'gitee.com', 'huggingface.co'];
function displayHost(b) {
  try {
    const u = new URL(b.url), h = u.hostname.replace(/^www\./, '');
    if (PATH_HOSTS.includes(h)) {
      const segs = u.pathname.split('/').filter(Boolean).slice(0, 2);
      if (segs.length) return segs.join('/');
    }
    return h;
  } catch { return String(b.url || ''); }
}
const ts = v => typeof v === 'number' ? v : (Date.parse(v) || 0);
const pad = n => String(n).padStart(2, '0');
const fmtDate = t => { if (!t) return '—'; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtTime = t => { const d = new Date(t); return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const catName = id => catMap[id]?.name || '';
const shortCat = name => String(name || '').split('/').pop();
const groupOf = name => String(name || '').split('/')[0];
const coll = new Intl.Collator('zh-CN');
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 1700); }
const canVT = () => !!document.startViewTransition && !quiet();
/* ---------- 解密（与同步脚本对应：PBKDF2-SHA256 10 万次 → AES-256-GCM；v2 明文先 gzip） ---------- */
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function decrypt(password, enc) {
  const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(enc.salt), iterations: 100000, hash: 'SHA-256' },
    km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.ct));
  if ((enc.v || 1) >= 2) {
    if (typeof DecompressionStream === 'undefined') throw new Error('浏览器不支持 DecompressionStream，请升级浏览器或使用经典版');
    buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return JSON.parse(new TextDecoder().decode(buf));
}
async function loadData(pwd) {
  if (!window.crypto?.subtle) throw new Error('需通过 HTTPS 访问才能解密');
  // no-cache：每次向服务器确认，未变化时返回 304，直接复用本地缓存
  const r = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`数据加载失败（HTTP ${r.status}）`);
  const enc = await r.json();
  try { return await decrypt(pwd, enc); }
  catch (e) {
    if (e.name !== 'OperationError') throw e;   // AES-GCM 校验失败 = 密码不对
    const err = new Error('密码不正确'); err.badPwd = true; throw err;
  }
}
function ingest(data) {
  bookmarks = (data.bookmarks || []).filter(b => b && !b.isDeleted).map(b => {
    const tags = Array.isArray(b.tags) ? b.tags.filter(Boolean).map(String) : [];
    return { ...b, tags, _c: ts(b.createdAt), _u: ts(b.updatedAt),
      _s: [b.title, b.url, b.description, ...tags].filter(Boolean).join('\n').toLowerCase() };
  });
  categories = data.categories || [];
  catMap = Object.fromEntries(categories.map(c => [c.id, c]));
  updatedAt = data.updatedAt || '';
}

/* ---------- 内容筛选：命中任一启用规则的书签整体隐藏（计数、标签、分类都不算它） ---------- */
// 内置规则：屏蔽成人内容相关标签。标签名归一化后相等即命中，另对 nsfw / r18 / hentai / 🔞 做包含匹配
const DEFAULT_RULES = [{
  id: 'sfw', name: 'SFW 模式', builtin: true,
  tags: ['nsfw', 'r18', '18+', '18禁', 'adult', '成人', '成人内容', '色情', '绅士', '里番',
    '工口', 'hentai', '🔞', '限制级', 'ero', 'erotic', '涩涩', '色色', '黄色', 'p站成人', 'OnlyFans']
}];
const LOOSE = new Set(['nsfw', 'r18', 'hentai', '🔞']);
let filtRules = DEFAULT_RULES.map(r => ({ ...r, tags: [...r.tags] })), filtState = { sfw: true };
try {
  const fs = JSON.parse(store.get(LS.filters) || 'null');
  if (fs) {
    if (Array.isArray(fs.rules) && fs.rules.length) {
      filtRules = fs.rules;
      if (!filtRules.some(r => r.id === 'sfw')) filtRules.unshift(DEFAULT_RULES[0]);
    }
    if (fs.on && typeof fs.on === 'object') filtState = fs.on;
    if (!('sfw' in filtState)) filtState.sfw = true;
  }
} catch { /* 设置损坏时用默认值 */ }
const saveFilters = () => store.set(LS.filters, JSON.stringify({ rules: filtRules, on: filtState }));
const normTag = t => String(t || '').toLowerCase().replace(/[\s_\-·.]+/g, '');
function computeFilters() {
  const rules = filtRules.filter(r => filtState[r.id]).map(r => (r.tags || []).map(normTag).filter(Boolean)).filter(a => a.length);
  const hit = tags => tags.some(t => {
    const n = normTag(t);
    return n && rules.some(rule => rule.some(rt => n === rt || (LOOSE.has(rt) && n.includes(rt))));
  });
  hiddenSet = new Set(rules.length ? bookmarks.filter(b => hit(b.tags)).map(b => b.id) : []);
  visible = bookmarks.filter(b => !hiddenSet.has(b.id));
}

/* ---------- 索引：分类按「组/子类」两级，标签按出现次数 ---------- */
function buildIndex() {
  byId = Object.fromEntries(visible.map(b => [b.id, b]));
  catCounts = {};
  const cnt = {};
  for (const b of visible) {
    const k = catMap[b.categoryId] ? b.categoryId : 'none';
    catCounts[k] = (catCounts[k] || 0) + 1;
    for (const t of b.tags) cnt[t] = (cnt[t] || 0) + 1;
  }
  tagCounts = Object.entries(cnt).sort((a, b) => b[1] - a[1] || coll.compare(a[0], b[0]));
  // 只出现一次的标签多为收藏时顺手打的：列表里不占位置，但搜索仍能找到
  commonTags = tagCounts.filter(([, n]) => n >= 2);
  groupMap = {};
  for (const c of categories) {
    if (!catCounts[c.id]) continue;
    const g = groupOf(c.name) || '未命名';
    const node = groupMap[g] ||= { name: g, total: 0, ids: new Set(), children: [] };
    node.ids.add(c.id); node.children.push(c); node.total += catCounts[c.id];
  }
  groups = Object.values(groupMap).sort((a, b) => b.total - a.total);
  for (const g of groups) {
    g.children.sort((a, b) => catCounts[b.id] - catCounts[a.id]);
    g.leaf = g.children.length === 1 && g.children[0].name === g.name;
  }
}
/* ---------- 动效档位：全效 / 流畅 / 安静 ---------- */
const aurora = startAurora($('aurora'));
cursorGlow($('cursor-glow'));
const FX = {
  full:  { name: '全效模式：背景与动效全开', icon: '<path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/><circle cx="12" cy="12" r="4"/>' },
  lite:  { name: '流畅模式：保留极光，精简特效', icon: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>' },
  quiet: { name: '安静模式：背景与动效已暂停', icon: '<path d="M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z"/>' }
};
const FX_ORDER = ['full', 'lite', 'quiet'];
let fx = store.get(LS.fx);
if (!FX[fx]) {   // 没选过：系统要求减少动态 → 安静；触屏 → 流畅；其余 → 全效
  fx = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'quiet' : matchMedia('(hover: none)').matches ? 'lite' : 'full';
}
setFx(fx, false);
function setFx(m, announce = true) {
  fx = m;
  root.classList.toggle('quiet', m === 'quiet');
  root.classList.toggle('lite', m === 'lite');
  const b = $('btn-fx');
  b.classList.toggle('on', m === 'quiet');
  b.title = FX[m].name + '（点击切换）';
  b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${FX[m].icon}</svg>`;
  aurora?.setLite(m === 'lite');
  aurora?.setRunning(m !== 'quiet');
  if (announce) { store.set(LS.fx, m); toast(FX[m].name); }
}
$('btn-fx').addEventListener('click', () => setFx(FX_ORDER[(FX_ORDER.indexOf(fx) + 1) % FX_ORDER.length]));

// 全效档下连续两段（各约 90 帧）平均低于 45fps，就自动降到流畅档；用户手动选过档位后不再干预
function watchFps() {
  if (store.get(LS.fx)) return;
  let frames = 0, start = 0, prev = 0, bad = 0;
  const tick = now => {
    if (fx !== 'full') return;
    if (now - prev > 250) { frames = 0; start = now; }   // 切后台或单次长停顿不计入
    else if (++frames >= 90) {
      bad = frames * 1000 / (now - start) < 45 ? bad + 1 : 0;
      frames = 0; start = now;
      if (bad >= 2) { setFx('lite', false); toast('检测到卡顿，已切换为流畅模式'); return; }
    }
    prev = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(now => { prev = start = now; requestAnimationFrame(tick); });
}

/* ---------- 解锁 ---------- */
const gateHint = $('gate-hint'), HINT = gateHint.textContent;
if (!window.crypto?.subtle) gateHint.textContent = '需通过 HTTPS 访问才能解密';
let busy = false;
function shake() { const f = $('gate-form'); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake'); }
$('gate-form').addEventListener('submit', e => { e.preventDefault(); unlock($('pwd').value, false); });

// auto = 用本地保存的密码自动解锁：跳过粒子爆发，尽快进入
async function unlock(pwd, auto) {
  if (busy) return;
  if (!pwd) { shake(); return; }
  busy = true;
  $('btn-unlock').disabled = true; $('pwd').blur();
  gateHint.classList.remove('err'); gateHint.textContent = HINT;
  const lock = $('orb-lock');
  lock.classList.add('charging');
  scramble($('gate-title'), '解密中……', 800);
  aurora?.flash(.35);
  let data;
  try { data = await loadData(pwd); }
  catch (err) {
    busy = false; $('btn-unlock').disabled = false;
    lock.classList.remove('charging');
    scramble($('gate-title'), '欧阳的收藏夹', 600);
    gateHint.textContent = err.badPwd ? (auto ? '保存的密码已失效，请重新输入' : '密码不正确，请重试') : String(err.message || err).slice(0, 80);
    gateHint.classList.add('err');
    if (err.badPwd) { store.del(LS.pwd); $('pwd').value = auto ? '' : $('pwd').value; }
    if (!auto) shake();
    if (!auto || matchMedia('(pointer: fine)').matches) { $('pwd').focus(); $('pwd').select(); }
    return;
  }
  store.set(LS.pwd, pwd);
  ingest(data); computeFilters(); buildIndex();
  if (auto || quiet()) aurora?.flash(1);
  else {
    const r = lock.getBoundingClientRect();
    await burst($('burst'), r.left + r.width / 2, r.top + r.height / 2);
    aurora?.flash(1.4);
  }
  $('gate').classList.add('leave');
  setTimeout(() => $('gate').remove(), 1100);
  enterApp();
}

function enterApp() {
  $('app').hidden = false;
  buildMarquee(); buildRail(); render(false);
  scramble($('hero-kicker'), updatedAt ? `DECRYPTED · SYNCED ${fmtTime(ts(updatedAt))}` : 'DECRYPTED · LOCAL ONLY', 900);
  scramble($('hero-title'), '欧阳的收藏夹', 1300);
  setTimeout(() => {
    countUp($('st-bm'), visible.length); countUp($('st-cat'), catTotal()); countUp($('st-tag'), tagCounts.length);
  }, 250);
  $('foot').innerHTML = `<span>v${VERSION}</span><a href="classic.html">经典版</a>`
    + (updatedAt ? `<span>数据同步于 ${esc(fmtDate(ts(updatedAt)))} ${esc(fmtTime(ts(updatedAt)).slice(6))}</span>` : '');
  setTimeout(watchFps, 1500);
  route();
}
const catTotal = () => Object.keys(catCounts).filter(k => k !== 'none').length;
function refreshStats() {
  $('st-bm').textContent = visible.length; $('st-cat').textContent = catTotal(); $('st-tag').textContent = tagCounts.length;
}
/* ---------- 标签带 ---------- */
const tagBtn = ([t, n], key = '') => `<button class="mq-tag${t === state.tag ? ' on' : ''}" data-tag="${esc(t)}">#${hl(t, key)}<i>${n}</i></button>`;
let mqRows = [], mqStarted = false, mqVisible = true, mqLast = 0;
function buildMarquee() {
  const hot = tagCounts.slice(0, 60), half = Math.ceil(hot.length / 2);   // 标签带只放热门，完整列表在「全部标签」
  const row = (list, rev) => {
    if (!list.length) return '';
    const html = list.map(x => tagBtn(x)).join('');
    return `<div class="mq-row${rev ? ' rev' : ''}"><div class="mq-track">${html}${html}</div></div>`;   // 复制一份做无缝循环
  };
  $('marquee').innerHTML = row(hot.slice(0, half)) + row(hot.slice(half), true);
  $('marquee').closest('.tags').hidden = !hot.length;
  $('tags-total').textContent = tagCounts.length;
  $('tag-count').textContent = tagCounts.length;
  mqRows = [...$('marquee').querySelectorAll('.mq-row')].map(bindRow);
  measureMarquee();
  if (!mqStarted) {
    mqStarted = true;
    new IntersectionObserver(([e]) => { mqVisible = e.isIntersecting; }).observe($('marquee'));
    requestAnimationFrame(mqTick);
  }
}
$('marquee').addEventListener('click', e => {
  const b = e.target.closest('[data-tag]'); if (!b) return;
  state.tag = state.tag === b.dataset.tag ? null : b.dataset.tag;
  update();
});
// 每行是普通的横向滚动条，手指可以随时拖动；碰到就暂停，松手（含惯性）2.5 秒后从当前位置接着滚；
// 滚过一个周期无缝跳回。安静模式下不自动滚。
function bindRow(el) {
  const r = { el, dir: el.classList.contains('rev') ? -1 : 1, pos: 0, period: 0, hold: 0, ready: false };
  const pause = () => { r.hold = Infinity; };
  const resume = (ms = 2500) => { r.hold = performance.now() + ms; };
  const nudge = () => { if (r.hold !== Infinity) r.hold = Math.max(r.hold, performance.now() + 2500); };
  el.addEventListener('touchstart', pause, { passive: true });
  el.addEventListener('touchend', () => resume(), { passive: true });
  el.addEventListener('touchcancel', () => resume(), { passive: true });
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') pause(); });
  el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') resume(600); });
  el.addEventListener('wheel', nudge, { passive: true });
  el.addEventListener('scroll', () => { if (Math.abs(el.scrollLeft - r.pos) > 2) nudge(); }, { passive: true });
  return r;
}
function measureMarquee() {
  for (const r of mqRows) {
    const items = r.el.firstElementChild.children, n = items.length / 2;
    const period = n ? items[n].offsetLeft - items[0].offsetLeft : 0;
    // 内容不够宽、滚不满一个周期时就不自动滚
    r.period = r.el.scrollWidth - r.el.clientWidth >= period ? period : 0;
    if (!r.ready && r.period) { r.ready = true; r.pos = r.dir < 0 ? r.period : 0; r.el.scrollLeft = r.pos; }
  }
}
addEventListener('resize', measureMarquee);
function mqTick(now) {
  const dt = Math.min(50, now - (mqLast || now)); mqLast = now;
  if (mqVisible && !quiet() && !document.hidden && !openSheet()) {
    for (const r of mqRows) {
      if (!r.period) continue;
      if (now < r.hold) { r.pos = r.el.scrollLeft; continue; }
      r.pos += r.dir * 24 * dt / 1000;
      if (r.pos >= r.period) r.pos -= r.period;
      else if (r.pos <= 0) r.pos += r.period;
      r.el.scrollLeft = r.pos;
    }
  }
  requestAnimationFrame(mqTick);
}

/* ---------- 底部面板：全部标签 #/tags、内容筛选 #/filters（手机返回键可关闭） ---------- */
const SHEETS = { tags: $('tag-sheet'), filters: $('filter-sheet') };
let sheetPushed = false;
const openSheet = () => Object.keys(SHEETS).find(k => !SHEETS[k].hidden) || null;
const syncLock = () => document.body.classList.toggle('lock', !!openSheet() || !$('detail').hidden);
function goSheet(name) { sheetPushed = true; location.hash = '#/' + name; }
function showSheet(name) {
  const el = SHEETS[name];
  hideSheets(name);
  if (!el.hidden) return;
  if (name === 'tags') { $('tag-q').value = ''; renderTagList(); } else renderFilters();
  el.hidden = false; syncLock();
  const p = el.querySelector('.sheet-panel');
  p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop');
  el.querySelector('.sheet-list, .filter-list').scrollTop = 0;
  if (name === 'tags' && matchMedia('(pointer: fine)').matches) setTimeout(() => $('tag-q').focus(), 60);   // 手机上不自动弹键盘
}
function hideSheets(except) {
  for (const [k, el] of Object.entries(SHEETS)) {
    if (k === except || el.hidden) continue;
    el.querySelector('input')?.blur(); el.hidden = true;
  }
  syncLock();
}
function leaveSheet() {
  hideSheets();
  if (sheetPushed) { sheetPushed = false; history.back(); }
  else history.replaceState(null, '', location.pathname + location.search);
}
for (const el of Object.values(SHEETS)) {
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) leaveSheet(); });
}
function renderTagList() {
  const k = $('tag-q').value.trim(), kl = k.toLowerCase();
  const useCommon = !kl && commonTags.length > 0 && tagCounts.length > 60;
  const list = kl ? tagCounts.filter(([t]) => t.toLowerCase().includes(kl)) : (useCommon ? commonTags : tagCounts);
  $('tag-list').innerHTML = list.length ? list.map(x => tagBtn(x, k)).join('')
    : `<p class="sheet-empty">没有包含「${esc(k)}」的标签</p>`;
  const orphan = useCommon ? tagCounts.length - commonTags.length : 0;
  $('tag-note').textContent = orphan ? `另有 ${orphan} 个仅出现一次的标签，输入关键字可查找` : '';
  $('tag-note').hidden = !orphan;
  $('tag-clear').hidden = !state.tag;
}
function pickTag(t) {
  leaveSheet();
  state.tag = t; if (t) state.cat = 'all';
  render(false); scrollToResults();
}
function scrollToResults() {
  const tb = $('toolbar'), stick = parseFloat(getComputedStyle(tb).top) || 0;
  const y = $('result-line').getBoundingClientRect().top + scrollY - stick - tb.offsetHeight;
  scrollTo({ top: Math.max(0, y), behavior: quiet() ? 'auto' : 'smooth' });
}
$('btn-tags').addEventListener('click', () => goSheet('tags'));
$('btn-tags-all').addEventListener('click', () => goSheet('tags'));
$('tag-q').addEventListener('input', renderTagList);
$('tag-q').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const b = $('tag-list').querySelector('[data-tag]'); if (b) pickTag(b.dataset.tag);
});
$('tag-sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-tag]');
  if (b) pickTag(b.dataset.tag);
  else if (e.target.closest('#tag-clear')) pickTag(null);
});

function renderFilters() {
  $('filter-count').textContent = hiddenSet.size ? `已隐藏 ${hiddenSet.size} 条` : '未隐藏';
  $('filter-list').innerHTML = filtRules.map(r => {
    const on = !!filtState[r.id];
    const tags = r.tags || [];
    const sub = tags.length ? esc(tags.slice(0, 5).join(' · ')) + (tags.length > 5 ? ` 等 ${tags.length} 个标签` : '') : '未设置标签';
    return `<div class="filter-row">
      <div class="filter-info"><b>${esc(r.name)}</b><span>${sub}</span></div>
      <button class="switch${on ? ' on' : ''}" data-fswitch="${esc(r.id)}" role="switch" aria-checked="${on}" aria-label="${esc(r.name)}"></button>
    </div>`;
  }).join('');
}
$('filter-list').addEventListener('click', e => {
  const sw = e.target.closest('[data-fswitch]'); if (!sw) return;
  const id = sw.dataset.fswitch;
  filtState[id] = !filtState[id];
  saveFilters(); computeFilters(); buildIndex();
  if (state.cat.startsWith('g:') && !groupMap[state.cat.slice(2)]) state.cat = 'all';
  if (state.cat.startsWith('c:') && !catCounts[state.cat.slice(2)]) state.cat = 'all';
  if (state.tag && !tagCounts.some(([t]) => t === state.tag)) state.tag = null;
  refreshStats(); buildMarquee(); buildRail(); render(false); renderFilters();
  const rule = filtRules.find(r => r.id === id);
  toast(`${rule?.name || '筛选'}${filtState[id] ? '已开启' : '已关闭'}`);
});

// iOS 键盘弹出时只缩小可视区域：把抽屉托到键盘上方
if (window.visualViewport) {
  const vv = visualViewport, fit = () => {
    root.style.setProperty('--vvh', vv.height + 'px');
    root.style.setProperty('--kb', Math.max(0, innerHeight - vv.height - vv.offsetTop) + 'px');
  };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit();
}

/* ---------- 分类导轨 + 子分类 + 排序 ---------- */
function activeGroup() {
  if (state.cat.startsWith('g:')) return groupMap[state.cat.slice(2)] || null;
  if (state.cat.startsWith('c:')) return groupMap[groupOf(catName(state.cat.slice(2)))] || null;
  return null;
}
function buildRail() {
  const rail = $('rail');
  rail.innerHTML = `<span class="rail-pill" id="rail-pill"></span><button data-cat="all">全部<i>${visible.length}</i></button>`
    + groups.map(g => `<button data-cat="g:${esc(g.name)}">${esc(g.name)}<i>${g.total}</i></button>`).join('')
    + (catCounts.none ? `<button data-cat="none">未分类<i>${catCounts.none}</i></button>` : '');
  syncRail();
}
function renderSubrail() {
  const g = activeGroup(), box = $('subrail');
  if (!g || g.leaf) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = `<button class="sub-chip${state.cat === 'g:' + g.name ? ' on' : ''}" data-cat="g:${esc(g.name)}">全部 ${esc(g.name)}<i>${g.total}</i></button>`
    + g.children.map(c => `<button class="sub-chip${state.cat === 'c:' + c.id ? ' on' : ''}" data-cat="c:${esc(c.id)}">${esc(shortCat(c.name))}<i>${catCounts[c.id]}</i></button>`).join('');
}
function syncRail() {
  const g = activeGroup();
  const topKey = state.cat.startsWith('c:') && g ? 'g:' + g.name : state.cat;
  $('rail').querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === topKey));
  renderSubrail();
  requestAnimationFrame(movePill);
}
function movePill() {
  const btn = $('rail').querySelector('button.on'), pill = $('rail-pill');
  if (!btn || !pill) return;
  pill.style.width = btn.offsetWidth + 'px';
  pill.style.transform = `translateX(${btn.offsetLeft}px)`;
}
addEventListener('resize', movePill);
$('rail').addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'); if (!b) return;
  state.cat = b.dataset.cat;
  b.scrollIntoView({ behavior: quiet() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  update();
});
$('subrail').addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'); if (!b) return;
  state.cat = b.dataset.cat;
  update();
});
$('sort').addEventListener('click', e => {
  const b = e.target.closest('[data-sort]'); if (!b) return;
  state.sort = b.dataset.sort;
  store.set(LS.sort, state.sort);
  update();
});
let searchTimer;
$('search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.kw = e.target.value.trim(); update(); }, 150);
});

/* ---------- 列表（分批渲染 + 滚动加载） ---------- */
function inCat(b) {
  if (state.cat === 'all') return true;
  if (state.cat === 'none') return !catMap[b.categoryId];
  if (state.cat.startsWith('c:')) return b.categoryId === state.cat.slice(2);
  if (state.cat.startsWith('g:')) return !!groupMap[state.cat.slice(2)]?.ids.has(b.categoryId);
  return true;
}
function filtered() {
  const k = state.kw.toLowerCase();
  const list = visible.filter(b => inCat(b) && (!state.tag || b.tags.includes(state.tag)) && (!k || b._s.includes(k)));
  const by = {
    updated: (a, b) => b._u - a._u || b._c - a._c,
    created: (a, b) => b._c - a._c || b._u - a._u,
    title: (a, b) => coll.compare(a.title || '', b.title || ''),
    cat: (a, b) => { const na = catName(a.categoryId), nb = catName(b.categoryId); return (!na - !nb) || coll.compare(na || '', nb || '') || b._u - a._u; }
  }[state.sort] || ((a, b) => b._u - a._u);
  return list.sort(by);
}
function orbHtml(b, cls = 'orb') {
  const letter = esc((hostOf(b.url).charAt(0) || '?').toUpperCase());
  const img = b.favicon ? `<img src="${esc(b.favicon)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('ok')" onerror="this.remove()" />` : '';
  return `<div class="${cls}">${img}<span>${letter}</span></div>`;
}
function cardHtml(b) {
  const kw = state.kw, hue = hueOf(hostOf(b.url)), cname = catName(b.categoryId);
  return `<article class="card" data-id="${esc(b.id)}" style="--hue:${hue}">
    <div class="card-top">${orbHtml(b)}
      <div class="card-titles"><h3 class="card-title">${hl(b.title || b.url || '(无标题)', kw)}</h3><div class="card-host">${hl(displayHost(b), kw)}</div></div></div>
    ${b.description ? `<p class="card-desc">${hl(b.description, kw)}</p>` : ''}
    <div class="card-foot">${cname ? `<span class="chip cat">${esc(shortCat(cname))}</span>` : ''}${b.tags.slice(0, 2).map(t => `<span class="chip">#${hl(t, kw)}</span>`).join('')}</div>
    <a class="card-jump" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer" aria-label="直接打开网站">↗</a>
  </article>`;
}

// 滚动浮现：同一批进入视口的卡片按顺序错开
const io = new IntersectionObserver(entries => {
  let n = 0;
  entries.filter(e => e.isIntersecting).forEach(e => {
    const el = e.target; io.unobserve(el); el.classList.add('in');
    if (quiet()) return;
    const frames = lite()   // 流畅档不做模糊和 3D 翻转，只做位移淡入
      ? [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }]
      : [{ opacity: 0, transform: 'translateY(48px) scale(.94) rotateX(14deg)', filter: 'blur(10px)' },
         { opacity: 1, transform: 'none', filter: 'blur(0)' }];
    el.animate(frames, { duration: lite() ? 650 : 900, delay: (n++) * 70, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' });
  });
}, { rootMargin: '0px 0px -40px 0px' });

let curList = [], shown = 0;
const moreIO = new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting) && shown < curList.length) appendMore();
}, { rootMargin: '320px 0px' });

function updateMore() {
  const rem = curList.length - shown, box = $('more');
  if (rem <= 0) { box.hidden = true; box.innerHTML = ''; moreIO.unobserve(box); return; }
  box.hidden = false;
  box.innerHTML = `<button class="btn-ghost" data-more>加载更多（剩余 ${rem} 条）</button>`;
  moreIO.observe(box);
}
function appendMore() {
  const next = curList.slice(shown, shown + PAGE);
  if (!next.length) return;
  shown += next.length;
  const grid = $('grid'), startIdx = grid.children.length;
  grid.insertAdjacentHTML('beforeend', next.map(cardHtml).join(''));
  const cards = grid.children;
  for (let i = startIdx; i < cards.length; i++) io.observe(cards[i]);
  updateMore();
}
$('more').addEventListener('click', e => { if (e.target.closest('[data-more]')) appendMore(); });

function render(instant) {
  curList = filtered();
  shown = Math.min(curList.length, PAGE);
  const left = (state.kw || state.tag || state.cat !== 'all'
    ? `MATCHED <b>${curList.length}</b> / ${visible.length}` : `SHOWING <b>${curList.length}</b> BOOKMARKS`)
    + (state.tag ? `<button class="rl-tag" data-clear-tag aria-label="清除标签筛选">#${esc(state.tag)} ✕</button>` : '');
  const fbtn = `<button class="rl-filter${hiddenSet.size ? ' on' : ''}" data-open-filters>内容筛选${hiddenSet.size ? ` · 已隐藏 ${hiddenSet.size}` : ''}</button>`;
  $('result-line').innerHTML = `<span class="rl-left">${left}</span>${fbtn}`;

  $('grid').innerHTML = shown ? curList.slice(0, shown).map(cardHtml).join('')
    : `<div class="empty"><b>∅</b>没有匹配的书签，换个关键词试试</div>`;
  $('grid').querySelectorAll('.card').forEach(c => instant ? c.classList.add('in') : io.observe(c));
  updateMore();

  syncRail();
  $('sort').querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('on', b.dataset.sort === state.sort));
  $('marquee').querySelectorAll('[data-tag]').forEach(b => b.classList.toggle('on', b.dataset.tag === state.tag));
}

// 筛选变化：用 View Transitions 让卡片平滑移到新位置（卡片太多时退化为直接重绘）
function update() {
  const cards = [...$('grid').querySelectorAll('.card')];
  if (!canVT() || cards.length > (lite() ? 40 : 80)) { render(false); return; }
  const name = c => { c.style.viewTransitionName = 'c-' + c.dataset.id.replace(/[^a-zA-Z0-9_-]/g, '_'); };
  cards.forEach(name);
  const vt = document.startViewTransition(() => { render(true); $('grid').querySelectorAll('.card').forEach(name); });
  vt.finished.finally(() => $('grid').querySelectorAll('.card').forEach(c => { c.style.viewTransitionName = ''; }));
}

/* ---------- 明细（卡片 ↔ 面板共享元素过渡） ---------- */
function detailHtml(b) {
  const hue = hueOf(hostOf(b.url)), cname = catName(b.categoryId);
  $('detail-panel').style.setProperty('--hue', hue);
  return `<button class="icon-btn d-close" data-close aria-label="关闭">✕</button>
    <div class="d-hero">${orbHtml(b)}
      <div><h2 class="d-title">${esc(b.title || '(无标题)')}</h2><div class="d-host">${esc(displayHost(b))}</div></div></div>
    <div class="d-sec"><p class="d-label">DESCRIPTION</p><p class="d-text">${esc(b.description || '这条书签没有描述')}</p></div>
    <div class="d-sec"><p class="d-label">URL</p><a class="d-url" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">${esc(b.url)}</a></div>
    <div class="d-sec"><p class="d-label">TAGS</p><div class="d-tags">${cname
      ? `<button class="chip cat" style="--hue:${hue}" data-dcat="${esc(b.categoryId)}">${esc(cname)}</button>`
      : `<span class="chip">未分类</span>`}
      ${b.tags.map(t => `<button class="chip" data-dtag="${esc(t)}">#${esc(t)}</button>`).join('')}</div></div>
    <div class="d-meta"><span>CREATED ${fmtDate(b._c)}</span><span>UPDATED ${fmtDate(b._u)}</span></div>
    <div class="d-actions"><a class="btn-main" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">打开网站 ↗</a>
      <button class="btn-ghost" data-copy>复制链接</button></div>`;
}
function openDetail(id) {
  const b = byId[id]; if (!b) return;
  currentId = id;
  const card = lastCard && lastCard.dataset.id === id ? lastCard : null;
  const panel = $('detail-panel');
  const show = () => {
    panel.innerHTML = detailHtml(b);
    $('detail').hidden = false; syncLock();
    panel.scrollTop = 0;
  };
  if (card && canVT()) {
    card.style.viewTransitionName = 'hero-card';
    const vt = document.startViewTransition(() => { card.style.viewTransitionName = ''; panel.style.viewTransitionName = 'hero-card'; show(); });
    vt.finished.finally(() => { panel.style.viewTransitionName = ''; });
  } else {
    show(); panel.classList.remove('pop'); void panel.offsetWidth; panel.classList.add('pop');
  }
}
function closeDetail() {
  if ($('detail').hidden) return;
  const id = currentId; currentId = null;
  const panel = $('detail-panel');
  const hide = () => { $('detail').hidden = true; syncLock(); };
  const card = $('grid').querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  const r = card?.getBoundingClientRect();
  if (card && canVT() && r.bottom > 0 && r.top < innerHeight) {
    panel.style.viewTransitionName = 'hero-card';
    const vt = document.startViewTransition(() => { panel.style.viewTransitionName = ''; card.style.viewTransitionName = 'hero-card'; hide(); });
    vt.finished.finally(() => { card.style.viewTransitionName = ''; });
  } else hide();
}
function route() {
  if (location.hash === '#/tags') { closeDetail(); showSheet('tags'); return; }
  if (location.hash === '#/filters') { closeDetail(); showSheet('filters'); return; }
  hideSheets();
  const m = location.hash.match(/^#\/b\/(.+)$/);
  const id = m && decodeURIComponent(m[1]);
  if (id && byId[id]) { if (currentId !== id) openDetail(id); } else closeDetail();
}
addEventListener('hashchange', route);

$('grid').addEventListener('click', e => {
  if (e.target.closest('.card-jump')) return;
  const card = e.target.closest('.card'); if (!card) return;
  lastCard = card; openedFromList = true;
  location.hash = '#/b/' + encodeURIComponent(card.dataset.id);
});
function back() { if (openedFromList) { openedFromList = false; history.back(); } else location.hash = ''; }
function copyText(text) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('链接已复制'), () => fallbackCopy(text));
  } else fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('链接已复制'); } catch { toast('复制失败，请长按网址'); }
  ta.remove();
}
$('detail').addEventListener('click', e => {
  if (e.target.closest('[data-close]')) { back(); return; }
  const t = e.target.closest('[data-dtag]');
  if (t) { state.tag = t.dataset.dtag; state.cat = 'all'; back(); setTimeout(update, 450); return; }
  const c = e.target.closest('[data-dcat]');
  if (c) { state.cat = 'c:' + c.dataset.dcat; state.tag = null; back(); setTimeout(update, 450); return; }
  if (e.target.closest('[data-copy]')) { const url = byId[currentId]?.url; if (url) copyText(url); }
});
$('result-line').addEventListener('click', e => {
  if (e.target.closest('[data-clear-tag]')) { state.tag = null; update(); }
  else if (e.target.closest('[data-open-filters]')) goSheet('filters');
});
bindTilt($('grid'));

/* ---------- 键盘与滚动 ---------- */
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (openSheet()) leaveSheet(); else if (!$('detail').hidden) back(); }
  if (e.key === '/' && !$('app').hidden && !openSheet() && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('search').focus(); }
});
addEventListener('scroll', () => {
  const max = document.documentElement.scrollHeight - innerHeight;
  $('nav-progress').style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
}, { passive: true });

/* ---------- 启动：有已保存密码则自动解锁 ---------- */
const saved = store.get(LS.pwd);
if (saved) { $('pwd').value = saved; unlock(saved, true); }
else if (matchMedia('(pointer: fine)').matches) setTimeout(() => $('pwd')?.focus(), 400);
