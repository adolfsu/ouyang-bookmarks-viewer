import { startAurora } from './aurora.js';
import { scramble, countUp, stopCountUp, burst, bindTilt, cursorGlow, hueOf, quiet, lite } from './fx.js';

const VERSION = '3.0.0';
const DATA_URL = 'data/encrypted.json';
// 与经典版共用同一套本地存储：密码、排序、内容筛选两边互通
const LS = { pwd: 'ouyang-pwd', sort: 'ouyang-sort', filters: 'ouyang-filters-v1', fx: 'aurora-fx' };
const CHUNK = 12;  // 每块 12 张卡片（同时整除 1/2/3 列），配合 content-visibility: auto 离屏零开销
const PAGE = 24;   // 每次追加 2 块（24 张），降低首屏与滚屏时的 DOM 与图标并发压力

const $ = id => document.getElementById(id);
const root = document.documentElement;
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 隐私模式 */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* 隐私模式 */ } }
};

/* ---------- 缓存常用 DOM 引用 ---------- */
const $app = $('app'), $grid = $('grid'), $more = $('more'), $rail = $('rail'), $subrail = $('subrail');
const $sort = $('sort'), $marquee = $('marquee'), $resultLine = $('result-line'), $detail = $('detail');
const $detailPanel = $('detail-panel'), $toast = $('toast'), $navProgress = $('nav-progress');
const $toolbar = $('toolbar'), $search = $('search'), $tagQ = $('tag-q'), $tagList = $('tag-list');
const $filterList = $('filter-list'), $btnFx = $('btn-fx');
const SHEETS = { tags: $('tag-sheet'), filters: $('filter-sheet') };

/* ---------- 状态 ---------- */
let bookmarks = [], categories = [], catMap = {}, byId = {}, updatedAt = '';
let hiddenSet = new Set(), visible = [], catCounts = {}, catTotalVal = 0;
let groups = [], groupMap = {}, tagCounts = [], commonTags = [], sortedCache = {};
const SORTS = ['updated', 'created', 'title', 'cat'];
const state = { cat: 'all', tag: null, kw: '', sort: SORTS.includes(store.get(LS.sort)) ? store.get(LS.sort) : 'updated' };
let openedFromList = false, lastCard = null, currentId = null, sheetPushed = false;
let prevSubGroup = null, prevSortRendered = null, prevTagRendered = Symbol();
let pendingScrollResults = false, pendingDetailUpdate = false;
let mqRows = [], mqObserved = false, mqVisible = true, mqPageScrolling = false;
let mqRaf = 0, mqTimer = 0, mqLast = 0, mqScrollResumeTimer = 0;

/* ---------- 工具 ---------- */
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);
function hl(text, key) {
  const raw = String(text ?? '');
  if (!key) return esc(raw);
  const i = raw.toLowerCase().indexOf(key.toLowerCase());
  return i < 0 ? esc(raw) : esc(raw.slice(0, i)) + '<mark>' + esc(raw.slice(i, i + key.length)) + '</mark>' + esc(raw.slice(i + key.length));
}
function safeUrl(u) {
  try {
    const p = new URL(u).protocol;
    return (p === 'http:' || p === 'https:') ? u : '';
  } catch { return ''; }
}
function safeFav(u) {
  if (!u) return '';
  const s = String(u).trim();
  if (/^data:image\/[a-z0-9.+-]+;/i.test(s)) return s;
  return safeUrl(s);
}
const PATH_HOSTS = new Set(['github.com', 'gitlab.com', 'gitee.com', 'huggingface.co']);
function parseUrlMeta(url) {
  try {
    const u = new URL(url), host = u.hostname.replace(/^www\./, '');
    const safe = (u.protocol === 'http:' || u.protocol === 'https:') ? url : '';
    let dhost = host;
    if (PATH_HOSTS.has(host)) {
      const segs = u.pathname.split('/').filter(Boolean).slice(0, 2);
      if (segs.length) dhost = segs.join('/');
    }
    return { host, dhost, safe };
  } catch {
    const s = String(url || '');
    return { host: s, dhost: s, safe: '' };
  }
}
const ts = v => typeof v === 'number' ? v : (Date.parse(v) || 0);
const pad = n => n < 10 ? '0' + n : '' + n;
const fmtDate = t => { if (!t) return '—'; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtTime = t => { const d = new Date(t); return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const catName = id => catMap[id]?.name || '';
const shortCat = name => String(name || '').split('/').pop();
const groupOf = name => String(name || '').split('/')[0];
const coll = new Intl.Collator('zh-CN');
function toast(msg) { $toast.textContent = msg; $toast.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => $toast.classList.remove('on'), 1700); }
const canVT = () => !!document.startViewTransition && !quiet();

/* ---------- 密钥缓存（IndexedDB 存不可导出的 CryptoKey，二次打开跳过 10 万次 PBKDF2） ---------- */
const KEY_DB = 'ouyang-vault-keys', KEY_STORE = 'keys';
function openKeyDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    const t = setTimeout(() => finish(null), 500);
    try {
      const req = indexedDB.open(KEY_DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(KEY_STORE)) req.result.createObjectStore(KEY_STORE); };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch { finish(null); }
  });
}
async function readCachedKey() {
  const db = await openKeyDB();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const req = db.transaction(KEY_STORE, 'readonly').objectStore(KEY_STORE).get('aes');
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); resolve(null); };
    } catch { db.close(); resolve(null); }
  });
}
async function writeCachedKey(fp, key) {
  const db = await openKeyDB();
  if (!db) return;
  try {
    const tx = db.transaction(KEY_STORE, 'readwrite');
    tx.objectStore(KEY_STORE).put({ fp, key }, 'aes');
    tx.oncomplete = tx.onerror = tx.onabort = () => db.close();
  } catch { db.close(); }
}
async function clearCachedKey() {
  const db = await openKeyDB();
  if (!db) return;
  try {
    const tx = db.transaction(KEY_STORE, 'readwrite');
    tx.objectStore(KEY_STORE).delete('aes');
    tx.oncomplete = tx.onerror = tx.onabort = () => db.close();
  } catch { db.close(); }
}
async function keyFingerprint(salt, iter, pwd) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}\0${iter}\0${pwd}`));
  const u8 = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < u8.length; i++) hex += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
  return hex;
}

/* ---------- 解密（与同步脚本对应：PBKDF2-SHA256 → AES-256-GCM；v2 明文先 gzip） ---------- */
function b64(s) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(s);
  const bin = atob(s), n = bin.length, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 进入页面即并行预拉取密文，避免输入完密码后再等网络往返
let prefetchedEnc = window.crypto?.subtle
  ? fetch(DATA_URL, { cache: 'no-cache' })
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`数据加载失败（HTTP ${r.status}）`)))
      .catch(err => ({ _err: err }))
  : null;

async function fetchEncrypted() {
  if (prefetchedEnc) {
    const res = await prefetchedEnc;
    prefetchedEnc = null;
    if (res && !res._err) return res;
  }
  const r = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`数据加载失败（HTTP ${r.status}）`);
  return r.json();
}

async function decrypt(password, enc) {
  const iter = Number(enc.iter) || 100000;
  const iv = b64(enc.iv), ct = b64(enc.ct);
  const fp = await keyFingerprint(enc.salt, iter, password);
  let buf = null;

  const cached = await readCachedKey();
  if (cached && cached.fp === fp && cached.key) {
    try { buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cached.key, ct); }
    catch { clearCachedKey(); }
  }
  if (!buf) {
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64(enc.salt), iterations: iter, hash: 'SHA-256' },
      km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
    );
    buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    writeCachedKey(fp, key); // 后台写入，不阻塞首屏渲染
  }
  if ((enc.v || 1) >= 2) {
    if (typeof DecompressionStream === 'undefined') throw new Error('浏览器不支持 DecompressionStream，请升级浏览器');
    buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return JSON.parse(new TextDecoder().decode(buf));
}

async function loadData(pwd) {
  if (!window.crypto?.subtle) throw new Error('需通过 HTTPS 访问才能解密');
  const enc = await fetchEncrypted();
  try { return await decrypt(pwd, enc); }
  catch (e) {
    if (e.name !== 'OperationError') throw e;   // AES-GCM 校验失败 = 密码不对
    const err = new Error('密码不正确'); err.badPwd = true; throw err;
  }
}

function ingest(data) {
  categories = data.categories || [];
  catMap = Object.fromEntries(categories.map(c => [c.id, c]));
  updatedAt = data.updatedAt || '';
  const raw = data.bookmarks || [];
  bookmarks = [];
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (!b || b.isDeleted) continue;
    const tags = Array.isArray(b.tags) ? b.tags.filter(Boolean).map(String) : [];
    const meta = parseUrlMeta(b.url);
    const cname = catMap[b.categoryId]?.name || '';
    bookmarks.push({
      ...b,
      tags,
      _c: ts(b.createdAt),
      _u: ts(b.updatedAt),
      _s: [b.title, b.url, b.description, ...tags].filter(Boolean).join('\n').toLowerCase(),
      _host: meta.host,
      _dhost: meta.dhost,
      _safeUrl: meta.safe,
      _safeFav: safeFav(b.favicon),
      _hue: hueOf(meta.host),
      _letter: esc((meta.host.charAt(0) || '?').toUpperCase()),
      _cname: cname,
      _shortCat: cname ? shortCat(cname) : ''
    });
  }
}

/* ---------- 内容筛选：命中任一启用规则的书签整体隐藏（计数、标签、分类都不算它） ---------- */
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
  const exact = new Set(), loose = [];
  for (const r of filtRules) {
    if (!filtState[r.id]) continue;
    for (const raw of (r.tags || [])) {
      const nt = normTag(raw);
      if (!nt) continue;
      exact.add(nt);
      if (LOOSE.has(nt)) loose.push(nt);
    }
  }
  hiddenSet = new Set();
  if (!exact.size) { visible = bookmarks; return; }
  visible = [];
  for (let i = 0; i < bookmarks.length; i++) {
    const b = bookmarks[i], tags = b.tags;
    let blocked = false;
    for (let j = 0; j < tags.length; j++) {
      const n = normTag(tags[j]);
      if (!n) continue;
      if (exact.has(n)) { blocked = true; break; }
      for (let k = 0; k < loose.length; k++) {
        if (n.includes(loose[k])) { blocked = true; break; }
      }
      if (blocked) break;
    }
    if (blocked) hiddenSet.add(b.id);
    else visible.push(b);
  }
}

/* ---------- 索引：分类按「组/子类」两级，标签按出现次数，排序结果惰性缓存 ---------- */
function buildIndex() {
  sortedCache = {};
  byId = Object.create(null);
  catCounts = Object.create(null);
  const cnt = Object.create(null);
  for (let i = 0; i < visible.length; i++) {
    const b = visible[i];
    byId[b.id] = b;
    const k = catMap[b.categoryId] ? b.categoryId : 'none';
    catCounts[k] = (catCounts[k] || 0) + 1;
    const tags = b.tags;
    for (let j = 0; j < tags.length; j++) cnt[tags[j]] = (cnt[tags[j]] || 0) + 1;
  }
  catTotalVal = Object.keys(catCounts).filter(k => k !== 'none').length;
  tagCounts = Object.entries(cnt).sort((a, b) => b[1] - a[1] || coll.compare(a[0], b[0]));
  commonTags = tagCounts.filter(([, n]) => n >= 2);
  groupMap = Object.create(null);
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i];
    if (!catCounts[c.id]) continue;
    const g = groupOf(c.name) || '未命名';
    const node = groupMap[g] ||= { name: g, total: 0, ids: new Set(), children: [] };
    node.ids.add(c.id); node.children.push(c); node.total += catCounts[c.id];
  }
  groups = Object.values(groupMap).sort((a, b) => b.total - a.total);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    g.children.sort((a, b) => catCounts[b.id] - catCounts[a.id]);
    g.leaf = g.children.length === 1 && g.children[0].name === g.name;
  }
  prevSubGroup = null;
  prevTagRendered = Symbol();
}

const SORT_FN = {
  updated: (a, b) => b._u - a._u || b._c - a._c,
  created: (a, b) => b._c - a._c || b._u - a._u,
  title: (a, b) => coll.compare(a.title || '', b.title || ''),
  cat: (a, b) => (!a._cname - !b._cname) || coll.compare(a._cname, b._cname) || b._u - a._u
};
function getSorted(mode) {
  const key = SORT_FN[mode] ? mode : 'updated';
  if (!sortedCache[key]) sortedCache[key] = visible.slice().sort(SORT_FN[key]);
  return sortedCache[key];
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
if (!FX[fx]) {   // 没选过：系统要求减少动态 → 安静；触屏/粗指针 → 流畅；其余 → 全效
  fx = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'quiet'
    : matchMedia('(hover: none), (pointer: coarse)').matches ? 'lite' : 'full';
}
function setFx(m, announce = true) {
  fx = m;
  root.classList.toggle('quiet', m === 'quiet');
  root.classList.toggle('lite', m === 'lite');
  $btnFx.classList.toggle('on', m === 'quiet');
  $btnFx.title = FX[m].name + '（点击切换）';
  $btnFx.setAttribute('aria-label', FX[m].name);
  $btnFx.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${FX[m].icon}</svg>`;
  aurora?.setLite(m === 'lite');
  aurora?.setRunning(m !== 'quiet');
  if (m === 'quiet') stopMarquee();
  else wakeMarquee();
  if (announce) { store.set(LS.fx, m); toast(FX[m].name); }
}
$btnFx.addEventListener('click', () => setFx(FX_ORDER[(FX_ORDER.indexOf(fx) + 1) % FX_ORDER.length]));

// 启动期有限窗口 FPS 探测：全效档下连续两段低于 45fps 自动降到流畅档，采样 4 段后即退出不再常驻 rAF
function watchFps() {
  if (store.get(LS.fx) || fx !== 'full') return;
  let frames = 0, start = 0, prev = 0, bad = 0, windows = 0;
  const tick = now => {
    if (fx !== 'full' || store.get(LS.fx)) return;
    if (document.hidden || now - prev > 250) { frames = 0; start = now; }
    else if (++frames >= 90) {
      windows++;
      bad = frames * 1000 / (now - start) < 45 ? bad + 1 : 0;
      frames = 0; start = now;
      if (bad >= 2) { setFx('lite', false); toast('检测到卡顿，已切换为流畅模式'); return; }
      if (windows >= 4 && bad === 0) return; // 确认流畅后立即停止采样，释放 rAF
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
    if (err.badPwd) { store.del(LS.pwd); clearCachedKey(); if (auto) $('pwd').value = ''; }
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
  setTimeout(() => $('gate')?.remove(), 1100);
  enterApp();
}

function enterApp() {
  $app.hidden = false;
  buildMarquee(); buildRail(); render(false);
  // Hero 滚出视口时自动暂停大标题背景渐变重绘，消除持续主线程绘制
  const heroEl = document.querySelector('.hero'), heroTitle = $('hero-title');
  if (heroEl && heroTitle) {
    new IntersectionObserver(([e]) => heroTitle.classList.toggle('paused', !e.isIntersecting)).observe(heroEl);
  }
  scramble($('hero-kicker'), updatedAt ? `DECRYPTED · SYNCED ${fmtTime(ts(updatedAt))}` : 'DECRYPTED · LOCAL ONLY', 900);
  scramble(heroTitle, '欧阳的收藏夹', 1300);
  setTimeout(() => {
    countUp($('st-bm'), visible.length); countUp($('st-cat'), catTotalVal); countUp($('st-tag'), tagCounts.length);
  }, 250);
  $('foot').innerHTML = `<span>v${VERSION}</span><a href="classic.html">经典版</a>`
    + (updatedAt ? `<span>数据同步于 ${esc(fmtDate(ts(updatedAt)))} ${esc(fmtTime(ts(updatedAt)).slice(6))}</span>` : '');
  initScrollProgress();
  setTimeout(watchFps, 1500);
  route();
}
function refreshStats() {
  const bm = $('st-bm'), cat = $('st-cat'), tg = $('st-tag');
  stopCountUp(bm); stopCountUp(cat); stopCountUp(tg);
  bm.textContent = visible.length; cat.textContent = catTotalVal; tg.textContent = tagCounts.length;
}

/* ---------- 标签带（按需唤醒：滚离视口/安静/弹窗/竖向滚屏/暂停期零 rAF 空转） ---------- */
const tagBtn = ([t, n], key = '') => `<button class="mq-tag${t === state.tag ? ' on' : ''}" data-tag="${esc(t)}">#${hl(t, key)}<i>${n}</i></button>`;

function canRunMarquee() {
  return mqRows.length > 0 && mqVisible && !quiet() && !document.hidden && !openSheet() && $detail.hidden && !mqPageScrolling;
}
function stopMarquee() {
  if (mqRaf) { cancelAnimationFrame(mqRaf); mqRaf = 0; }
  if (mqTimer) { clearTimeout(mqTimer); mqTimer = 0; }
  mqLast = 0;
}
function wakeMarquee() {
  if (!canRunMarquee()) { stopMarquee(); return; }
  if (mqRaf) return;
  if (mqTimer) { clearTimeout(mqTimer); mqTimer = 0; }
  mqLast = 0;
  mqRaf = requestAnimationFrame(mqTick);
}
function buildMarquee() {
  stopMarquee();
  const hot = tagCounts.slice(0, 60), half = Math.ceil(hot.length / 2);
  const row = (list, rev) => {
    if (!list.length) return '';
    const html = list.map(x => tagBtn(x)).join('');
    return `<div class="mq-row${rev ? ' rev' : ''}"><div class="mq-track">${html}${html}</div></div>`;
  };
  $marquee.innerHTML = row(hot.slice(0, half)) + row(hot.slice(half), true);
  $marquee.closest('.tags').hidden = !hot.length;
  $('tags-total').textContent = tagCounts.length;
  $('tag-count').textContent = tagCounts.length;
  mqRows = [...$marquee.querySelectorAll('.mq-row')].map(bindRow);
  measureMarquee();
  if (!mqObserved) {
    mqObserved = true;
    new IntersectionObserver(([e]) => {
      mqVisible = e.isIntersecting;
      if (mqVisible) wakeMarquee();
      else stopMarquee();
    }).observe($marquee);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopMarquee();
      else wakeMarquee();
    });
    addEventListener('scroll', () => {
      if (!mqVisible) return;
      mqPageScrolling = true;
      stopMarquee();
      clearTimeout(mqScrollResumeTimer);
      mqScrollResumeTimer = setTimeout(() => { mqPageScrolling = false; wakeMarquee(); }, 180);
    }, { passive: true });
  }
  wakeMarquee();
}
$marquee.addEventListener('click', e => {
  const b = e.target.closest('[data-tag]'); if (!b) return;
  state.tag = state.tag === b.dataset.tag ? null : b.dataset.tag;
  update();
});
function bindRow(el) {
  const r = { el, dir: el.classList.contains('rev') ? -1 : 1, pos: 0, lastWritten: 0, period: 0, hold: 0, ready: false };
  const pause = () => { r.hold = Infinity; };
  const resume = (ms = 2500) => { r.hold = performance.now() + ms; wakeMarquee(); };
  const nudge = () => { if (r.hold !== Infinity) { r.hold = Math.max(r.hold, performance.now() + 2500); } };
  el.addEventListener('touchstart', pause, { passive: true });
  el.addEventListener('touchend', () => resume(), { passive: true });
  el.addEventListener('touchcancel', () => resume(), { passive: true });
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') pause(); });
  el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') resume(600); });
  el.addEventListener('wheel', nudge, { passive: true });
  el.addEventListener('scroll', () => {
    if (Math.abs(el.scrollLeft - r.lastWritten) > 2) {
      r.pos = r.lastWritten = el.scrollLeft;
      nudge();
    }
  }, { passive: true });
  return r;
}
function measureMarquee() {
  for (let i = 0; i < mqRows.length; i++) {
    const r = mqRows[i], items = r.el.firstElementChild.children, n = items.length / 2;
    const period = n ? items[n].offsetLeft - items[0].offsetLeft : 0;
    r.period = r.el.scrollWidth - r.el.clientWidth >= period ? period : 0;
    if (!r.ready && r.period) {
      r.ready = true;
      r.pos = r.lastWritten = r.dir < 0 ? r.period : 0;
      r.el.scrollLeft = r.pos;
    }
  }
}
let resizeRaf = 0;
addEventListener('resize', () => {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    measureMarquee();
    movePill();
  });
}, { passive: true });

function mqTick(now) {
  mqRaf = 0;
  if (!canRunMarquee()) { mqLast = 0; return; }
  const dt = mqLast ? Math.min(50, now - mqLast) : 16.6667;
  mqLast = now;
  let activeCount = 0, nextWake = Infinity;
  for (let i = 0; i < mqRows.length; i++) {
    const r = mqRows[i];
    if (!r.period) continue;
    if (now < r.hold) {
      r.pos = r.lastWritten = r.el.scrollLeft;
      if (r.hold < nextWake) nextWake = r.hold;
      continue;
    }
    activeCount++;
    r.pos += r.dir * 24 * dt / 1000;
    if (r.pos >= r.period) r.pos -= r.period;
    else if (r.pos <= 0) r.pos += r.period;
    const target = Math.round(r.pos);
    // 仅在整数像素发生变化时才写 scrollLeft（24px/s ≈ 24 次/秒，避免高刷屏无意义写入）
    if (target !== r.lastWritten) {
      r.lastWritten = target;
      r.el.scrollLeft = target;
    }
  }
  if (activeCount > 0) {
    mqRaf = requestAnimationFrame(mqTick);
  } else if (nextWake < Infinity) {
    // 所有行都在悬停/滑动冷却中：改用单次定时器唤醒，冷却期内 0 rAF
    mqLast = 0;
    mqTimer = setTimeout(() => { mqTimer = 0; wakeMarquee(); }, Math.max(16, nextWake - now));
  }
}

/* ---------- 底部面板：全部标签 #/tags、内容筛选 #/filters（手机返回键可关闭） ---------- */
const openSheet = () => Object.keys(SHEETS).find(k => !SHEETS[k].hidden) || null;
const syncLock = () => {
  const locked = !!openSheet() || !$detail.hidden;
  document.body.classList.toggle('lock', locked);
  aurora?.setPaused(locked);
  if (locked) stopMarquee();
  else wakeMarquee();
};
function goSheet(name) { sheetPushed = true; location.hash = '#/' + name; }
function showSheet(name) {
  const el = SHEETS[name];
  hideSheets(name);
  if (!el.hidden) return;
  if (name === 'tags') { $tagQ.value = ''; renderTagList(); } else renderFilters();
  fitSheetViewport(el);
  el.hidden = false; syncLock();
  const p = el.querySelector('.sheet-panel');
  p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop');
  el.querySelector('.sheet-list, .filter-list').scrollTop = 0;
  if (name === 'tags' && matchMedia('(pointer: fine)').matches) setTimeout(() => $tagQ.focus(), 60);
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
  const k = $tagQ.value.trim(), kl = k.toLowerCase();
  const useCommon = !kl && commonTags.length > 0 && tagCounts.length > 60;
  const list = kl ? tagCounts.filter(([t]) => t.toLowerCase().includes(kl)) : (useCommon ? commonTags : tagCounts);
  $tagList.innerHTML = list.length ? list.map(x => tagBtn(x, k)).join('')
    : `<p class="sheet-empty">没有包含「${esc(k)}」的标签</p>`;
  const orphan = useCommon ? tagCounts.length - commonTags.length : 0;
  $('tag-note').textContent = orphan ? `另有 ${orphan} 个仅出现一次的标签，输入关键字可查找` : '';
  $('tag-note').hidden = !orphan;
  $('tag-clear').hidden = !state.tag;
}
function pickTag(t) {
  const wasPushed = sheetPushed;
  state.tag = t; if (t) state.cat = 'all';
  render(false);
  if (wasPushed) pendingScrollResults = true;
  leaveSheet();
  if (!wasPushed) requestAnimationFrame(scrollToResults);
}
function scrollToResults() {
  const stick = parseFloat(getComputedStyle($toolbar).top) || 0;
  const y = $resultLine.getBoundingClientRect().top + scrollY - stick - $toolbar.offsetHeight;
  scrollTo({ top: Math.max(0, y), behavior: quiet() ? 'auto' : 'smooth' });
}
$('btn-tags').addEventListener('click', () => goSheet('tags'));
$('btn-tags-all').addEventListener('click', () => goSheet('tags'));
$tagQ.addEventListener('input', renderTagList);
$tagQ.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const b = $tagList.querySelector('[data-tag]'); if (b) pickTag(b.dataset.tag);
});
$('tag-sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-tag]');
  if (b) pickTag(b.dataset.tag);
  else if (e.target.closest('#tag-clear')) pickTag(null);
});

function renderFilters() {
  $('filter-count').textContent = hiddenSet.size ? `已隐藏 ${hiddenSet.size} 条` : '未隐藏';
  $filterList.innerHTML = filtRules.map(r => {
    const on = !!filtState[r.id];
    const tags = r.tags || [];
    const sub = tags.length ? esc(tags.slice(0, 5).join(' · ')) + (tags.length > 5 ? ` 等 ${tags.length} 个标签` : '') : '未设置标签';
    return `<div class="filter-row">
      <div class="filter-info"><b>${esc(r.name)}</b><span>${sub}</span></div>
      <button class="switch${on ? ' on' : ''}" data-fswitch="${esc(r.id)}" role="switch" aria-checked="${on}" aria-label="${esc(r.name)}"></button>
    </div>`;
  }).join('');
}
$filterList.addEventListener('click', e => {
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

// iOS 键盘弹出适配：仅在抽屉打开时更新抽屉自身的局部 CSS 变量，避免写 :root 触发整页样式重算
let lastVvh = -1, lastKb = -1;
function fitSheetViewport(targetEl) {
  if (!window.visualViewport) return;
  const el = targetEl || SHEETS[openSheet()];
  if (!el) return;
  const vv = visualViewport;
  const vvh = Math.round(vv.height), kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
  if (el === targetEl || vvh !== lastVvh) { lastVvh = vvh; el.style.setProperty('--vvh', vvh + 'px'); }
  if (el === targetEl || kb !== lastKb) { lastKb = kb; el.style.setProperty('--kb', kb + 'px'); }
}
if (window.visualViewport) {
  let vvRaf = 0;
  const onVV = () => {
    if (!openSheet() || vvRaf) return;
    vvRaf = requestAnimationFrame(() => { vvRaf = 0; fitSheetViewport(); });
  };
  visualViewport.addEventListener('resize', onVV, { passive: true });
  visualViewport.addEventListener('scroll', onVV, { passive: true });
}

/* ---------- 分类导轨 + 子分类 + 排序 ---------- */
function activeGroup() {
  if (state.cat.startsWith('g:')) return groupMap[state.cat.slice(2)] || null;
  if (state.cat.startsWith('c:')) return groupMap[groupOf(catName(state.cat.slice(2)))] || null;
  return null;
}
function buildRail() {
  $rail.innerHTML = `<span class="rail-pill" id="rail-pill"></span><button data-cat="all">全部<i>${visible.length}</i></button>`
    + groups.map(g => `<button data-cat="g:${esc(g.name)}">${esc(g.name)}<i>${g.total}</i></button>`).join('')
    + (catCounts.none ? `<button data-cat="none">未分类<i>${catCounts.none}</i></button>` : '');
  prevSubGroup = null;
  syncRail();
}
function renderSubrail() {
  const g = activeGroup();
  if (!g || g.leaf) {
    if (!$subrail.hidden) { $subrail.hidden = true; $subrail.innerHTML = ''; }
    prevSubGroup = null;
    return;
  }
  $subrail.hidden = false;
  if (prevSubGroup === g.name) {
    const btns = $subrail.children;
    for (let i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.cat === state.cat);
    return;
  }
  prevSubGroup = g.name;
  $subrail.innerHTML = `<button class="sub-chip${state.cat === 'g:' + g.name ? ' on' : ''}" data-cat="g:${esc(g.name)}">全部 ${esc(g.name)}<i>${g.total}</i></button>`
    + g.children.map(c => `<button class="sub-chip${state.cat === 'c:' + c.id ? ' on' : ''}" data-cat="c:${esc(c.id)}">${esc(shortCat(c.name))}<i>${catCounts[c.id]}</i></button>`).join('');
}
function syncRail() {
  const g = activeGroup();
  const topKey = state.cat.startsWith('c:') && g ? 'g:' + g.name : state.cat;
  $rail.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === topKey));
  renderSubrail();
  requestAnimationFrame(movePill);
}
function movePill() {
  const btn = $rail.querySelector('button.on'), pill = $('rail-pill');
  if (!btn || !pill) return;
  pill.style.width = btn.offsetWidth + 'px';
  pill.style.transform = `translateX(${btn.offsetLeft}px)`;
}
function ensureNearResults() {
  const rect = $resultLine.getBoundingClientRect();
  if (rect.top < 0) scrollToResults();
}
$rail.addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'); if (!b) return;
  state.cat = b.dataset.cat;
  b.scrollIntoView({ behavior: quiet() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  update();
  ensureNearResults();
});
$subrail.addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'); if (!b) return;
  state.cat = b.dataset.cat;
  update();
  ensureNearResults();
});
$sort.addEventListener('click', e => {
  const b = e.target.closest('[data-sort]'); if (!b) return;
  state.sort = b.dataset.sort;
  store.set(LS.sort, state.sort);
  update();
  ensureNearResults();
});
let searchTimer;
$search.addEventListener('input', e => {
  clearTimeout(searchTimer);
  const val = e.target.value.trim();
  searchTimer = setTimeout(() => { state.kw = val; update(); }, 150);
});

/* ---------- 列表（分块 + 分批渲染 + 滚动加载 + 捕获委托图标状态） ---------- */
function inCat(b) {
  if (state.cat === 'all') return true;
  if (state.cat === 'none') return !catMap[b.categoryId];
  if (state.cat.startsWith('c:')) return b.categoryId === state.cat.slice(2);
  if (state.cat.startsWith('g:')) return !!groupMap[state.cat.slice(2)]?.ids.has(b.categoryId);
  return true;
}
function filtered() {
  const base = getSorted(state.sort);
  const k = state.kw.toLowerCase(), tag = state.tag, allCat = state.cat === 'all';
  if (allCat && !tag && !k) return base;
  const out = [];
  for (let i = 0; i < base.length; i++) {
    const b = base[i];
    if ((allCat || inCat(b)) && (!tag || b.tags.includes(tag)) && (!k || b._s.includes(k))) out.push(b);
  }
  return out;
}
function orbHtml(b, cls = 'orb', priority = 'low') {
  const img = b._safeFav
    ? `<img src="${esc(b._safeFav)}" alt="" loading="lazy" decoding="async" fetchpriority="${priority}" referrerpolicy="no-referrer" />`
    : '';
  return `<div class="${cls}">${img}<span>${b._letter}</span></div>`;
}
function cardHtml(b) {
  const kw = state.kw;
  const jump = b._safeUrl
    ? `<a class="card-jump" href="${esc(b._safeUrl)}" target="_blank" rel="noopener noreferrer" aria-label="直接打开网站">↗</a>`
    : '';
  return `<article class="card" tabindex="0" data-id="${esc(b.id)}" style="--hue:${b._hue}">
    <div class="card-top">${orbHtml(b)}
      <div class="card-titles"><h3 class="card-title">${hl(b.title || b.url || '(无标题)', kw)}</h3><div class="card-host">${hl(b._dhost, kw)}</div></div></div>
    ${b.description ? `<p class="card-desc">${hl(b.description, kw)}</p>` : ''}
    <div class="card-foot">${b._shortCat ? `<span class="chip cat">${esc(b._shortCat)}</span>` : ''}${b.tags.slice(0, 2).map(t => `<span class="chip">#${hl(t, kw)}</span>`).join('')}</div>
    ${jump}
  </article>`;
}
function chunksHtml(slice) {
  let out = '';
  for (let i = 0; i < slice.length; i += CHUNK) {
    let body = '';
    const end = Math.min(i + CHUNK, slice.length);
    for (let j = i; j < end; j++) body += cardHtml(slice[j]);
    out += `<div class="grid-chunk">${body}</div>`;
  }
  return out;
}

// 用单次捕获监听替代每张图标的内联 onload/onerror，避免为每张卡片编译独立事件函数
for (const host of [$grid, $detailPanel]) {
  host.addEventListener('load', e => {
    if (e.target.tagName === 'IMG') e.target.classList.add('ok');
  }, true);
  host.addEventListener('error', e => {
    if (e.target.tagName === 'IMG') e.target.remove();
  }, true);
}

// 滚动浮现：同一批进入视口的卡片按顺序错开（上限 5 阶，快速滚动不拖尾）
const io = new IntersectionObserver(entries => {
  let n = 0;
  const q = quiet(), l = lite();
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.isIntersecting) continue;
    const el = e.target;
    io.unobserve(el);
    el.classList.add('in');
    if (q || e.boundingClientRect.bottom < 0) continue;
    const frames = l
      ? [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }]
      : [{ opacity: 0, transform: 'translateY(48px) scale(.94) rotateX(14deg)', filter: 'blur(10px)' },
         { opacity: 1, transform: 'none', filter: 'blur(0)' }];
    el.animate(frames, { duration: l ? 560 : 820, delay: Math.min(n++, 5) * 55, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' });
  }
}, { rootMargin: '0px 0px -40px 0px' });

let curList = [], shown = 0;
const moreIO = new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting) && shown < curList.length) appendMore();
}, { rootMargin: '320px 0px' });

function updateMore() {
  const rem = curList.length - shown;
  if (rem <= 0) { $more.hidden = true; $more.innerHTML = ''; moreIO.unobserve($more); return; }
  $more.hidden = false;
  $more.innerHTML = `<button class="btn-ghost" data-more>加载更多（剩余 ${rem} 条）</button>`;
  moreIO.observe($more);
}
function appendMore() {
  const next = curList.slice(shown, shown + PAGE);
  if (!next.length) return;
  shown += next.length;
  const startChunk = $grid.children.length;
  $grid.insertAdjacentHTML('beforeend', chunksHtml(next));
  const chunks = $grid.children;
  for (let i = startChunk; i < chunks.length; i++) {
    const cards = chunks[i].children;
    for (let j = 0; j < cards.length; j++) io.observe(cards[j]);
  }
  updateMore();
}
$more.addEventListener('click', e => { if (e.target.closest('[data-more]')) appendMore(); });

function syncMarqueeTagState() {
  if (prevTagRendered === state.tag) return;
  prevTagRendered = state.tag;
  $marquee.querySelectorAll('[data-tag]').forEach(b => b.classList.toggle('on', b.dataset.tag === state.tag));
}
function syncSortState() {
  if (prevSortRendered === state.sort) return;
  prevSortRendered = state.sort;
  $sort.querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('on', b.dataset.sort === state.sort));
}

function render(instant) {
  io.disconnect();
  curList = filtered();
  shown = Math.min(curList.length, PAGE);
  const left = (state.kw || state.tag || state.cat !== 'all'
    ? `MATCHED <b>${curList.length}</b> / ${visible.length}` : `SHOWING <b>${curList.length}</b> BOOKMARKS`)
    + (state.tag ? `<button class="rl-tag" data-clear-tag aria-label="清除标签筛选">#${esc(state.tag)} ✕</button>` : '');
  const fbtn = `<button class="rl-filter${hiddenSet.size ? ' on' : ''}" data-open-filters>内容筛选${hiddenSet.size ? ` · 已隐藏 ${hiddenSet.size}` : ''}</button>`;
  $resultLine.innerHTML = `<span class="rl-left">${left}</span>${fbtn}`;

  $grid.innerHTML = shown ? chunksHtml(curList.slice(0, shown))
    : `<div class="empty"><b>∅</b>没有匹配的书签，换个关键词试试</div>`;
  const cards = $grid.querySelectorAll('.card');
  if (instant) {
    for (let i = 0; i < cards.length; i++) cards[i].classList.add('in');
  } else {
    for (let i = 0; i < cards.length; i++) io.observe(cards[i]);
  }
  updateMore();
  syncRail();
  syncSortState();
  syncMarqueeTagState();
}

// 仅给当前视口内可见的卡片分配 viewTransitionName，避免移动端离屏卡片创建数十张 GPU 快照纹理
function visibleCards(limit) {
  const all = $grid.querySelectorAll('.card'), out = [];
  const topBound = -60, botBound = innerHeight + 60;
  for (let i = 0; i < all.length && out.length < limit; i++) {
    const r = all[i].getBoundingClientRect();
    if (r.bottom >= topBound && r.top <= botBound) out.push(all[i]);
  }
  return out;
}
function update() {
  if (!canVT()) { render(false); return; }
  const limit = lite() ? 10 : 18;
  const oldVis = visibleCards(limit);
  const name = c => { c.style.viewTransitionName = 'c-' + c.dataset.id.replace(/[^a-zA-Z0-9_-]/g, '_'); };
  oldVis.forEach(name);
  let newVis = [];
  const vt = document.startViewTransition(() => {
    render(true);
    newVis = visibleCards(limit);
    newVis.forEach(name);
  });
  vt.finished.catch(() => {}).finally(() => {
    newVis.forEach(c => { c.style.viewTransitionName = ''; });
  });
}

/* ---------- 明细（卡片 ↔ 面板共享元素过渡） ---------- */
function detailHtml(b) {
  $detailPanel.style.setProperty('--hue', b._hue);
  const urlBlock = b._safeUrl
    ? `<a class="d-url" href="${esc(b._safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(b.url)}</a>`
    : `<div class="d-url">${esc(b.url || '')}</div>`;
  const openBtn = b._safeUrl
    ? `<a class="btn-main" href="${esc(b._safeUrl)}" target="_blank" rel="noopener noreferrer">打开网站 ↗</a>`
    : '';
  return `<button class="icon-btn d-close" data-close aria-label="关闭">✕</button>
    <div class="d-hero">${orbHtml(b, 'orb', 'auto')}
      <div><h2 class="d-title">${esc(b.title || '(无标题)')}</h2><div class="d-host">${esc(b._dhost)}</div></div></div>
    <div class="d-sec"><p class="d-label">DESCRIPTION</p><p class="d-text">${esc(b.description || '这条书签没有描述')}</p></div>
    <div class="d-sec"><p class="d-label">URL</p>${urlBlock}</div>
    <div class="d-sec"><p class="d-label">TAGS</p><div class="d-tags">${b._cname
      ? `<button class="chip cat" style="--hue:${b._hue}" data-dcat="${esc(b.categoryId)}">${esc(b._cname)}</button>`
      : `<span class="chip">未分类</span>`}
      ${b.tags.map(t => `<button class="chip" data-dtag="${esc(t)}">#${esc(t)}</button>`).join('')}</div></div>
    <div class="d-meta"><span>CREATED ${fmtDate(b._c)}</span><span>UPDATED ${fmtDate(b._u)}</span></div>
    <div class="d-actions">${openBtn}<button class="btn-ghost" data-copy>复制链接</button></div>`;
}
function openDetail(id) {
  const b = byId[id]; if (!b) return;
  currentId = id;
  const card = lastCard && lastCard.isConnected && lastCard.dataset.id === id ? lastCard : null;
  const show = () => {
    $detailPanel.innerHTML = detailHtml(b);
    $detail.hidden = false; syncLock();
    $detailPanel.scrollTop = 0;
  };
  if (card && canVT()) {
    card.style.viewTransitionName = 'hero-card';
    const vt = document.startViewTransition(() => { card.style.viewTransitionName = ''; $detailPanel.style.viewTransitionName = 'hero-card'; show(); });
    vt.finished.catch(() => {}).finally(() => { $detailPanel.style.viewTransitionName = ''; });
  } else {
    show(); $detailPanel.classList.remove('pop'); void $detailPanel.offsetWidth; $detailPanel.classList.add('pop');
  }
}
function closeDetail() {
  if ($detail.hidden) return;
  const id = currentId; currentId = null;
  const hide = () => { $detail.hidden = true; syncLock(); };
  const afterClose = () => {
    if (pendingDetailUpdate) { pendingDetailUpdate = false; update(); }
  };
  const card = id ? $grid.querySelector(`.card[data-id="${CSS.escape(id)}"]`) : null;
  const r = card?.getBoundingClientRect();
  if (card && canVT() && r.bottom > 0 && r.top < innerHeight) {
    $detailPanel.style.viewTransitionName = 'hero-card';
    const vt = document.startViewTransition(() => { $detailPanel.style.viewTransitionName = ''; card.style.viewTransitionName = 'hero-card'; hide(); });
    vt.finished.catch(() => {}).finally(() => { card.style.viewTransitionName = ''; afterClose(); });
  } else {
    hide();
    afterClose();
  }
}
function route() {
  if ($app.hidden) return; // 未解锁时禁止通过 hash 在锁屏页之上唤起抽屉或明细
  if (location.hash === '#/tags') { closeDetail(); showSheet('tags'); return; }
  if (location.hash === '#/filters') { closeDetail(); showSheet('filters'); return; }
  sheetPushed = false;
  hideSheets();
  if (pendingScrollResults) {
    pendingScrollResults = false;
    requestAnimationFrame(scrollToResults);
  }
  const m = location.hash.match(/^#\/b\/(.+)$/);
  let id = null;
  if (m) { try { id = decodeURIComponent(m[1]); } catch { id = null; } }
  if (id && byId[id]) {
    if (currentId !== id) openDetail(id);
  } else {
    openedFromList = false;
    closeDetail();
  }
}
addEventListener('hashchange', route);

function triggerCard(card) {
  if (!card) return;
  lastCard = card; openedFromList = true;
  location.hash = '#/b/' + encodeURIComponent(card.dataset.id);
}
$grid.addEventListener('click', e => {
  if (e.target.closest('.card-jump')) return;
  triggerCard(e.target.closest('.card'));
});
$grid.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('.card-jump')) return;
  const card = e.target.closest('.card');
  if (!card) return;
  e.preventDefault();
  triggerCard(card);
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
$detail.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) { back(); return; }
  const t = e.target.closest('[data-dtag]');
  if (t) { state.tag = t.dataset.dtag; state.cat = 'all'; pendingDetailUpdate = true; back(); return; }
  const c = e.target.closest('[data-dcat]');
  if (c) { state.cat = 'c:' + c.dataset.dcat; state.tag = null; pendingDetailUpdate = true; back(); return; }
  if (e.target.closest('[data-copy]')) { const url = byId[currentId]?.url; if (url) copyText(url); }
});
$resultLine.addEventListener('click', e => {
  if (e.target.closest('[data-clear-tag]')) { state.tag = null; update(); }
  else if (e.target.closest('[data-open-filters]')) goSheet('filters');
});
bindTilt($grid);

/* ---------- 键盘与顶部滚动进度（优先用 CSS Scroll-Driven Animations 零 JS；降级采用缓存高度 + rAF） ---------- */
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (openSheet()) leaveSheet(); else if (!$detail.hidden) back(); }
  if (e.key === '/' && !$app.hidden && !openSheet() && $detail.hidden) {
    const tag = document.activeElement?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); $search.focus(); }
  }
});

let scrollProgInit = false;
function initScrollProgress() {
  if (scrollProgInit) return;
  scrollProgInit = true;
  if (window.CSS?.supports?.('animation-timeline: scroll()')) return; // 交由浏览器合成器线程驱动，零 JS
  let maxScroll = 0, raf = 0;
  const measure = () => { maxScroll = Math.max(0, document.documentElement.scrollHeight - innerHeight); };
  const flush = () => {
    raf = 0;
    $navProgress.style.transform = `scaleX(${maxScroll > 0 ? Math.min(1, scrollY / maxScroll) : 0})`;
  };
  measure();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe($app);
  addEventListener('resize', measure, { passive: true });
  addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(flush); }, { passive: true });
}

/* ---------- 启动：应用初始动效档位，有已保存密码则自动解锁 ---------- */
setFx(fx, false);
const saved = store.get(LS.pwd);
if (saved) { $('pwd').value = saved; unlock(saved, true); }
else if (matchMedia('(pointer: fine)').matches) setTimeout(() => $('pwd')?.focus(), 400);
