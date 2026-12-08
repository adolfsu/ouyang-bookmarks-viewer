// 共享书签数据、索引与内容筛选规则引擎（与极光版共享 localStorage 键）
export const LS = {
  sort: 'ouyang-sort',
  filters: 'ouyang-filters-v1',
  theme: 'ouyang-theme',
  minimalMode: 'ouyang-minimal-mode'
};
export const SORTS = ['updated', 'created', 'title', 'cat'];

export const DEFAULT_RULES = [{
  id: 'sfw',
  name: 'SFW 模式',
  builtin: true,
  tags: [
    'nsfw', 'r18', '18+', '18禁', 'adult', '成人', '成人内容', '色情', '绅士', '里番',
    '工口', 'hentai', '🔞', '限制级', 'ero', 'erotic', '涩涩', '色色', '黄色', 'p站成人', 'OnlyFans'
  ]
}];

const LOOSE = new Set(['nsfw', 'r18', 'hentai', '🔞']);
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const PATH_HOSTS = new Set(['github.com', 'gitlab.com', 'gitee.com', 'huggingface.co']);
const coll = new Intl.Collator('zh-CN');

export const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 隐私模式 */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* 隐私模式 */ } }
};

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);

export function hl(text, key) {
  const raw = String(text ?? '');
  if (!key) return esc(raw);
  const i = raw.toLowerCase().indexOf(key.toLowerCase());
  if (i < 0) return esc(raw);
  return esc(raw.slice(0, i)) + '<mark>' + esc(raw.slice(i, i + key.length)) + '</mark>' + esc(raw.slice(i + key.length));
}

export function safeUrl(u) {
  try {
    const p = new URL(u).protocol;
    return (p === 'http:' || p === 'https:') ? u : '';
  } catch {
    return '';
  }
}

export function safeFav(u) {
  if (!u) return '';
  const s = String(u).trim();
  if (/^data:image\/(png|jpe?g|gif|webp|avif|x-icon|vnd\.microsoft\.icon);/i.test(s)) return s;
  return safeUrl(s);
}

export function parseUrlMeta(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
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

export const ts = v => (typeof v === 'number' ? v : (Date.parse(v) || 0));
const pad = n => (n < 10 ? '0' + n : '' + n);

export function fmtDate(t) {
  if (!t) return '—';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtTime(t) {
  if (!t) return '—';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const shortCat = name => String(name || '').split('/').pop();
export const groupOf = name => String(name || '').split('/')[0];
export const normTag = t => String(t || '').toLowerCase().replace(/[\s_\-·.]+/g, '');

export function hashHue(str, palette) {
  let h = 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return palette[h % palette.length];
}

export function loadSavedFilters() {
  let rules = DEFAULT_RULES.map(r => ({ ...r, tags: [...r.tags] }));
  let on = { sfw: true };
  try {
    const fs = JSON.parse(store.get(LS.filters) || 'null');
    if (fs) {
      if (Array.isArray(fs.rules) && fs.rules.length) {
        rules = fs.rules.map(r => ({ ...r, tags: Array.isArray(r.tags) ? r.tags.slice() : [] }));
        if (!rules.some(r => r.id === 'sfw')) rules.unshift({ ...DEFAULT_RULES[0], tags: [...DEFAULT_RULES[0].tags] });
      }
      if (fs.on && typeof fs.on === 'object') on = { ...fs.on };
      if (!('sfw' in on)) on.sfw = true;
    }
  } catch { /* 设置损坏时使用默认值 */ }
  return { rules, on };
}

export function saveFilters(rules, on) {
  store.set(LS.filters, JSON.stringify({ rules, on }));
}

export function loadSavedSort() {
  const s = store.get(LS.sort);
  return SORTS.includes(s) ? s : 'updated';
}

export function saveSort(s) {
  store.set(LS.sort, s);
}

export async function copyText(text, onDone) {
  const finish = ok => onDone?.(ok);
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      finish(true);
      return;
    } catch { /* fallback */ }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    finish(true);
  } catch {
    finish(false);
  }
  ta.remove();
}

export async function createVault(dataUrl = 'data/bookmarks.json') {
  if (location.protocol === 'file:') {
    throw new Error('请通过 HTTP 服务或线上地址打开页面，浏览器不支持在 file:// 下直接读取 JSON 数据。');
  }
  const res = await fetch(dataUrl, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`数据加载失败（HTTP ${res.status}）`);
  const data = await res.json();
  if (!Array.isArray(data.bookmarks) || !Array.isArray(data.categories)) {
    throw new Error('书签数据格式不正确');
  }

  const categories = data.categories;
  const catMap = Object.create(null);
  for (const c of categories) {
    if (c && c.id != null) catMap[c.id] = c;
  }

  const bookmarks = [];
  for (const b of data.bookmarks) {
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
      _letter: (meta.host.charAt(0) || '?').toUpperCase(),
      _cname: cname,
      _group: cname ? (groupOf(cname) || '未命名') : '',
      _shortCat: cname ? shortCat(cname) : ''
    });
  }

  const filt = loadSavedFilters();
  const vault = {
    updatedAt: data.updatedAt || '',
    updatedTs: ts(data.updatedAt),
    categories,
    catMap,
    bookmarks,
    filtRules: filt.rules,
    filtState: filt.on,
    visible: [],
    hiddenCount: 0,
    byId: Object.create(null),
    catCounts: Object.create(null),
    groups: [],
    groupMap: Object.create(null),
    tagCounts: [],
    commonTags: [],
    catTotal: 0,
    sortedCache: Object.create(null),

    recompute() {
      const exact = new Set();
      const loose = [];
      for (const r of this.filtRules) {
        if (!this.filtState[r.id]) continue;
        for (const raw of (r.tags || [])) {
          const nt = normTag(raw);
          if (!nt) continue;
          exact.add(nt);
          if (LOOSE.has(nt)) loose.push(nt);
        }
      }
      if (!exact.size) {
        this.visible = this.bookmarks;
        this.hiddenCount = 0;
      } else {
        const out = [];
        let hid = 0;
        for (const b of this.bookmarks) {
          let blocked = false;
          for (const t of b.tags) {
            const n = normTag(t);
            if (!n) continue;
            if (exact.has(n) || loose.some(l => n.includes(l))) {
              blocked = true;
              break;
            }
          }
          if (blocked) hid++;
          else out.push(b);
        }
        this.visible = out;
        this.hiddenCount = hid;
      }

      this.sortedCache = Object.create(null);
      this.byId = Object.create(null);
      this.catCounts = Object.create(null);
      const tcnt = Object.create(null);
      for (const b of this.visible) {
        this.byId[b.id] = b;
        const k = this.catMap[b.categoryId] ? b.categoryId : 'none';
        this.catCounts[k] = (this.catCounts[k] || 0) + 1;
        for (const t of b.tags) tcnt[t] = (tcnt[t] || 0) + 1;
      }
      this.catTotal = Object.keys(this.catCounts).filter(k => k !== 'none').length;
      this.tagCounts = Object.entries(tcnt).sort((a, b) => b[1] - a[1] || coll.compare(a[0], b[0]));
      this.commonTags = this.tagCounts.filter(([, n]) => n >= 2);

      this.groupMap = Object.create(null);
      for (const c of this.categories) {
        if (!this.catCounts[c.id]) continue;
        const g = groupOf(c.name) || '未命名';
        const node = this.groupMap[g] ||= { name: g, total: 0, ids: new Set(), children: [] };
        node.ids.add(c.id);
        node.children.push(c);
        node.total += this.catCounts[c.id];
      }
      this.groups = Object.values(this.groupMap).sort((a, b) => b.total - a.total);
      for (const g of this.groups) {
        g.children.sort((a, b) => this.catCounts[b.id] - this.catCounts[a.id]);
        g.leaf = g.children.length === 1 && g.children[0].name === g.name;
      }
    },

    persistFilters() {
      saveFilters(this.filtRules, this.filtState);
      this.recompute();
    },

    toggleRule(id) {
      this.filtState[id] = !this.filtState[id];
      this.persistFilters();
    },

    addRule(name, tags) {
      const id = 'u' + Date.now();
      this.filtRules.push({ id, name, tags });
      this.filtState[id] = true;
      this.persistFilters();
      return id;
    },

    deleteRule(id) {
      this.filtRules = this.filtRules.filter(r => r.id !== id || r.builtin);
      delete this.filtState[id];
      this.persistFilters();
    },

    addRuleTags(id, newTags) {
      const rule = this.filtRules.find(r => r.id === id);
      if (!rule) return 0;
      let added = 0;
      for (const p of newTags) {
        const dup = rule.tags.some(t => normTag(t) === normTag(p));
        if (!dup) { rule.tags.push(p); added++; }
      }
      if (added) this.persistFilters();
      return added;
    },

    removeRuleTag(id, index) {
      const rule = this.filtRules.find(r => r.id === id);
      if (!rule || index < 0 || index >= rule.tags.length) return;
      rule.tags.splice(index, 1);
      this.persistFilters();
    },

    getSorted(mode) {
      const key = SORTS.includes(mode) ? mode : 'updated';
      if (!this.sortedCache[key]) {
        const arr = this.visible.slice();
        if (key === 'created') arr.sort((a, b) => b._c - a._c || b._u - a._u);
        else if (key === 'title') arr.sort((a, b) => coll.compare(a.title || '', b.title || ''));
        else if (key === 'cat') arr.sort((a, b) => (!a._cname - !b._cname) || coll.compare(a._cname, b._cname) || b._u - a._u);
        else arr.sort((a, b) => b._u - a._u || b._c - a._c);
        this.sortedCache[key] = arr;
      }
      return this.sortedCache[key];
    },

    activeGroup(catKey) {
      if (catKey.startsWith('g:')) return this.groupMap[catKey.slice(2)] || null;
      if (catKey.startsWith('c:')) {
        const c = this.catMap[catKey.slice(2)];
        return c ? (this.groupMap[groupOf(c.name) || '未命名'] || null) : null;
      }
      return null;
    },

    query({ cat = 'all', tag = null, kw = '', sort = 'updated' }) {
      const base = this.getSorted(sort);
      const k = kw.trim().toLowerCase();
      if (cat === 'all' && !tag && !k) return base;
      const gids = cat.startsWith('g:') ? this.groupMap[cat.slice(2)]?.ids : null;
      const cid = cat.startsWith('c:') ? cat.slice(2) : null;
      return base.filter(b => {
        if (cat === 'none' && this.catMap[b.categoryId]) return false;
        if (cid && b.categoryId !== cid) return false;
        if (gids && !gids.has(b.categoryId)) return false;
        if (tag && !b.tags.includes(tag)) return false;
        if (k && !b._s.includes(k)) return false;
        return true;
      });
    }
  };

  vault.recompute();
  return vault;
}

export function bindImgDelegation(container) {
  container.addEventListener('load', e => {
    if (e.target?.tagName === 'IMG') e.target.classList.add('ok');
  }, true);
  container.addEventListener('error', e => {
    if (e.target?.tagName === 'IMG') e.target.remove();
  }, true);
}
