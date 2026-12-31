(() => {
'use strict';

const $ = id => document.getElementById(id);
const data = window.MODEL_RANKINGS;
const paths = {
  search: 'M21 21l-5-5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  share: 'M10 14 14 10M8 10l-3 3a4.3 4.3 0 0 0 6 6l3-3M16 14l3-3a4.3 4.3 0 0 0-6-6l-3 3',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
  sun: 'M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  chat: 'M21 11a9 8 0 0 1-9 8q-2 0-4-.7L3 21l1-6a9 8 0 1 1 17-4ZM8 10h8m-8 4h5',
  idea: 'M9 17c0-4-4-3-4-8a7 7 0 1 1 14 0c0 5-4 4-4 8ZM10 21h4M12 17v-5l3-3m-3 3L9 9',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  photo: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M17 8.5a1.5 1.5 0 1 0-3 0 1.5 1.5 0 1 0 3 0',
  wallet: 'M20 8H4a2 2 0 0 1 0-4h13v4M2 6v12q0 2 2 2h16V8M21 12h-6v4h6Z',
  close: 'M6 6l12 12M18 6 6 18', next: 'm9 6 6 6-6 6', prev: 'm15 6-6 6 6 6',
  down: 'm6 9 6 6 6-6', layers: 'M2 8l10-5 10 5-10 5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  time: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M12 7v5l3 2',
};
const groupIcons = ['chat', 'idea', 'code', 'eye', 'photo', 'wallet'];
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(key) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', paths[key]);
  svg.append(path);
  return svg;
}
function button(text, cls, action) {
  const node = el('button', cls, text);
  node.type = 'button';
  node.onclick = action;
  return node;
}
function link(label, url) {
  const node = el('a', '', label + ' ↗');
  node.href = url;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}
function titleButton(name, action) {
  const node = button(name, 'name', action);
  node.title = '查看详情与跨榜记录';
  return node;
}
document.querySelectorAll('[data-icon]').forEach(i => i.replaceWith(icon(i.dataset.icon)));
function theme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
  $('theme').title = dark ? '切换为浅色' : '切换为深色';
  $('theme').setAttribute('aria-label', $('theme').title);
  document.querySelector('meta[name=theme-color]').content = dark ? '#11111c' : '#f6f7fb';
}
let pref;
try { pref = localStorage.getItem('rankings-theme'); } catch {}
theme(pref ? pref === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
$('theme').onclick = () => {
  theme(document.documentElement.dataset.theme !== 'dark');
  try { localStorage.setItem('rankings-theme', document.documentElement.dataset.theme); } catch {}
};

const hf = 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset';
const prices = 'https://openrouter.ai/api/v1/models';
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai', hourCycle: 'h23'
});
const fmt = n => n == null ? '—' : n.toLocaleString('en-US');
const usd = n => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 8, minimumFractionDigits: 2 });
const intervalLabel = r => r.lo == null ? '—' : r.lo.toFixed(1) + ' – ' + r.hi.toFixed(1);
const isPrice = b => b.id === 'prices';
const isMoney = b => isPrice(b) || b.id === 'cost';
const score = (b, r) => b.id === 'cost' ? '$' + r.score.toFixed(4) : isPrice(b) ? usd(r.score) : r.score.toFixed(1);
const sourceUrl = b => isPrice(b) ? prices : hf + '/tree/' + data.sourceRevision + '/' + b.subset;
const refTime = () => Math.max(Date.now(), Date.parse(data.generatedAt));
const age = b => Math.floor((refTime() - Date.parse(b.sourceDate)) / 86400000);
const outdated = b => age(b) >= (isPrice(b) ? 3 : 21);
const timeLabel = b => (isPrice(b) ? '采集 ' : '发布 ') + b.sourceDate + (outdated(b) ? ' · 已过 ' + age(b) + ' 天' : '');
const sourceName = b => isPrice(b) ? 'OpenRouter' : 'Arena' + (b.subset.endsWith('_style_control') ? ' · 风格控制' : '');
const normalize = s => String(s).normalize('NFKC').toLowerCase().replace(/[\s._\-/:()]+/g, '');
const words = s => s.trim().split(/\s+/).map(normalize).filter(Boolean);
const match = (line, terms) => terms.every(w => line.includes(w));
const aliases = {
  openai:'chatgpt', anthropic:'克劳德', google:'谷歌', alibaba:'通义千问 阿里', deepseek:'深度求索',
  'z-ai':'智谱', zai:'智谱', moonshotai:'月之暗面', bytedance:'字节 豆包', tencent:'腾讯 混元',
  baidu:'百度', xai:'grok', meta:'脸书', mistral:'密斯特拉尔'
};
const rowText = r => normalize([r.org, aliases[r.org] || '', r.name, r.license || ''].join(' '));
const searchTags = {
  daily:'日常 聊天 chat', reasoning:'推理 expert', research:'研究 检索 search', coding:'编程 智能体 agent',
  work:'办公 知识工作', webdev:'前端 web', documents:'PDF', imagegen:'绘画 生图', ocr:'OCR',
  vision:'多模态 识图', open:'开源 权重 mit apache', cost:'费用', prices:'费用 定价 token 价格'
};
const limit = 20;
let cards, active, byId, index, currentPage, totalPages;
let selected = new Set();
let timer;
function notify(text) {
  clearTimeout(timer);
  $('notice').textContent = text;
  timer = setTimeout(() => $('notice').textContent = '', 2600);
}

function show(title, ...nodes) {
  $('modalTitle').textContent = title;
  $('body').replaceChildren(...nodes);
  if (!$('modal').open) $('modal').showModal();
  $('body').scrollTop = 0;
  $('close').focus({ preventScroll: true });
}
$('close').onclick = () => $('modal').close();
$('modal').onclick = e => {
  if (e.target !== $('modal')) return;
  const rect = $('modal').getBoundingClientRect();
  if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) $('modal').close();
};
function guide() {
  const nodes = [];
  if (active) nodes.push(el('h3', '', '当前榜单 · ' + active.title),
    el('p', '', active.note), link(active.subset + ' / ' + active.category, sourceUrl(active)));
  nodes.push(
    el('h3', '', '怎样读榜'),
    el('p', '', 'Arena 分反映同场景下的相对偏好。文字和视觉主榜采用风格控制。代理指数来自对应的 Agent Arena 子榜。不同榜的分数不能直接相减，也不能换算成正确率。'),
    el('p', '', '区间取自上游置信区间上下限。图中横线表示区间，圆点表示得分，刻度按当前页范围调整。相近名次可能没有明显差异，建议同时看对战或会话数。名次按原榜保留，筛选和排序不改变原名次。点击模型名称可看详情，勾选 2 至 4 项可同榜对比。'),
    el('p', '', '单任务成本采用代理任务美元中位数。API 价格按每百万文本 Token 计，取标准模型的输入和输出基础报价。两榜各自按正值升序排名，同价并列。实际账单还受上下文、路由和额外费用影响。'),
    el('h3', '', '更新与归因'),
    el('p', '', '每天计划于北京时间 10:23 刷新，任务可能延迟。Arena 标注上游发布日期，满 21 天提醒。价格按 UTC 采集日标注，满 3 天提醒。价格源异常时仅展示 Arena 榜单。'),
    el('p', '', 'Arena 公开数据经分类、筛选、排序与格式调整。各榜同取一次数据集快照。许可筛选仅依据上游标签。'),
    link('Arena 数据与说明', hf), link('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'),
    link('OpenRouter 计费字段', 'https://openrouter.ai/docs/guides/overview/models'),
    el('h3', '', '补充评测'),
    el('p', '', '下面的评测任务和评分方法各异，保留原榜供独立核对。'),
    link('中文能力 · SuperCLUE', 'https://www.superclueai.com/static/classification10.html'),
    link('代码修复 · SWE-bench', 'https://www.swebench.com/'),
    link('能力与速度 · Artificial Analysis', 'https://artificialanalysis.ai/leaderboards/models/'),
    link('Arena 原榜', 'https://arena.ai/leaderboard')
  );
  show('来源与口径', ...nodes);
}
$('guide').onclick = guide;

// The fragment keeps filters local, including in shared views.
const controls = { q: 'query', org: 'maker', min: 'min', sort: 'sort', in: 'incoming', out: 'outgoing' };
const defaults = { q: '', org: '', min: '0', sort: 'rank', in: '10000', out: '2000' };
function view() {
  if (!active) return 'all';
  const params = new URLSearchParams();
  for (const [key, id] of Object.entries(controls)) {
    const value = $(id).type === 'number' ? String(Number($(id).value)) : $(id).value;
    if (value !== defaults[key]) params.set(key, value);
  }
  if (currentPage > 1) params.set('page', currentPage);
  return active.id + (params.size ? '?' + params : '');
}
function sync() {
  const hash = '#' + view();
  if (location.hash !== hash) {
    try { history.replaceState(null, '', hash); } catch {}
  }
}
function navigate(id, term = '', org = '') {
  $('modal').close();
  toggleMenu(false);
  const params = new URLSearchParams();
  if (term) params.set('q', term);
  if (org) params.set('org', org);
  const hash = '#' + id + (params.size ? '?' + params : '');
  if (hash !== location.hash) {
    try { history.pushState(null, '', hash); }
    catch { location.hash = hash; return; }
  }
  route();
}
$('share').onclick = async () => {
  const url = (location.protocol === 'file:' ? 'https://ouyang.loc.cc/rankings.html' + location.search :
    location.href.split('#')[0]) + '#' + view();
  try {
    await navigator.clipboard.writeText(url);
    notify('当前视图链接已复制');
  } catch {
    const box = el('input');
    box.value = url;
    box.readOnly = true;
    box.setAttribute('aria-label', '当前视图链接');
    show('复制当前视图链接', box, el('p', '', '链接包含当前筛选和页码，打开后使用当时可用的最新数据。'));
    box.select();
  }
};
function toggleMenu(open) {
  $('choose').setAttribute('aria-expanded', open);
  $('navigation').classList.toggle('shown', open);
}
$('choose').onclick = () => toggleMenu($('choose').getAttribute('aria-expanded') === 'false');
function navigation() {
  const nav = $('navigation');
  const all = button('全部榜单', 'group', () => navigate('all'));
  all.prepend(icon('grid'));
  all.append(el('span', 'nav-count', cards.length));
  if (!active) all.setAttribute('aria-current', 'page');
  nav.replaceChildren(all);
  data.groups.forEach((name, i) => {
    const items = cards.filter(c => c.group === i);
    if (!items.length) return;
    const list = el('div', 'subnav');
    list.id = 'group' + i;
    const toggle = button(name, 'group', () => {
      list.hidden = !list.hidden;
      toggle.setAttribute('aria-expanded', !list.hidden);
    });
    toggle.prepend(icon(groupIcons[i]));
    toggle.append(icon('down'));
    list.hidden = active?.group !== i;
    toggle.setAttribute('aria-controls', list.id);
    toggle.setAttribute('aria-expanded', !list.hidden);
    for (const b of items) {
      const entry = button(b.title, '', () => navigate(b.id));
      if (b === active) entry.setAttribute('aria-current', 'page');
      list.append(entry);
    }
    nav.append(toggle, list);
  });
  const stamp = el('div', 'stamp');
  stamp.append('站点刷新 · 北京时间', el('time', '', timeFormat.format(Date.parse(data.generatedAt))));
  nav.append(stamp);
  $('choose').replaceChildren(icon('layers'), active ? data.groups[active.group] + ' / ' + active.title : '全部榜单',
    el('span', '', '切换'), icon('down'));
}

function overview() {
  const root = $('overview');
  root.replaceChildren(el('h1', '', '全部榜单'), el('p', '', cards.length + ' 个场景 · 选一个榜单查看完整排名'));
  data.groups.forEach((name, i) => {
    const group = el('div', 'grid');
    const heading = el('h2', '', name);
    heading.prepend(icon(groupIcons[i]));
    for (const b of cards.filter(c => c.group === i)) {
      const card = button('', 'box preview', () => navigate(b.id));
      const title = el('strong', '', b.title);
      title.append(el('small', '', b.rows.length + ' 项'), icon('next'));
      card.append(title, el('span', 'small', b.metric + (isPrice(b) ? ' · 输入' : '')));
      for (const r of b.rows.slice(0, 3)) {
        const line = el('span', 'line');
        line.append(el('b', '', '#' + r.rank), el('span', '', r.name), el('span', '', score(b, r)));
        card.append(line);
      }
      card.append(el('small', outdated(b) ? 'warn' : '', timeLabel(b)));
      group.append(card);
    }
    root.append(heading, group);
  });
}
function options(id, entries) {
  $(id).replaceChildren(...entries.map(([key, label]) => new Option(label, key)));
}
function route() {
  const [id, qs] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(qs);
  const missing = id === 'prices' && !byId.has(id);
  active = id === 'all' || missing ? null : byId.get(id) || byId.get('daily');
  $('modal').close();
  toggleMenu(false);
  selected.clear();
  tray();
  navigation();
  $('board').hidden = !active;
  $('overview').hidden = !!active;
  document.title = (active?.title || '全部榜单') + ' · 模型排行 · 欧阳的小站';
  window.scrollTo(0, 0);
  if (!active) {
    overview();
    return;
  }
  const b = active;
  $('title').textContent = b.title;
  $('note').textContent = b.note;
  $('size').textContent = fmt(b.rows.length) + ' 项';
  const unit = isPrice(b) ? '美元 / 百万 Token' : b.metric + (isMoney(b) ? ' · 越低越好' : ' · 越高越好');
  $('unit').textContent = unit;
  const date = el('time', outdated(b) ? 'warn' : '', timeLabel(b));
  date.prepend(icon('time'));
  date.dateTime = b.sourceDate;
  $('metadata').replaceChildren(link(sourceName(b), sourceUrl(b)), date);
  const orgs = [...new Set(b.rows.map(r => r.org))].sort((a, b) => a.localeCompare(b));
  options('maker', [['', '全部机构'], ...orgs.map(org => [org, org])]);
  $('min').hidden = isPrice(b);
  $('estimate').hidden = !isPrice(b);
  options('sort', [['rank', isPrice(b) ? '输入价最低' : b.id === 'cost' ? '成本最低' : '原榜名次'],
    ...(isPrice(b) ? [['output', '输出价最低'], ['total', '预估费用最低'], ['context', '上下文最长']] :
      [['n', '样本最多']]), ['name', '名称 A–Z']]);
  for (const [key, control] of Object.entries(controls)) {
    const input = $(control);
    const value = params.get(key) ?? defaults[key];
    if (key === 'in' || key === 'out') {
      input.value = isPrice(b) && /^\d{1,10}$/.test(value) && +value <= 1e9 ? +value : defaults[key];
    } else if (key === 'q') input.value = value.slice(0, 100);
    else input.value = !input.hidden && [...input.options].some(o => o.value === value) ? value : defaults[key];
  }
  currentPage = Math.max(1, parseInt(params.get('page'), 10) || 1);
  $('panel').hidden = false;
  render();
}
function estimate(r) {
  return (r.score * Number($('incoming').value) + r.output * Number($('outgoing').value)) / 1e6;
}
function rowInfo(r) {
  return [r.org, active.id === 'open' && r.license, r.ambiguous && '同名记录',
    r.tiered && '阶梯价', isPrice(active) && ('上下文 ' + fmt(r.context))].filter(Boolean).join(' · ');
}
function metricCells(r, range) {
  if (isPrice(active)) {
    const numbers = [usd(r.score), usd(r.output), usd(estimate(r))];
    return numbers.map((value, i) => {
      const td = el('td', 'rate', value);
      td.dataset.label = ['输入', '输出', '预估'][i];
      return td;
    });
  }
  const value = el('td', 'value', score(active, r));
  const samples = el('td', 'samples', fmt(r.n));
  samples.dataset.label = active.sample;
  if (active.id === 'cost') return [value, samples];
  const ci = el('td', 'ci');
  ci.append(el('span', '', intervalLabel(r)));
  if (r.lo != null && range.max > range.min) {
    const rail = el('div', 'rail');
    const band = el('i');
    const point = el('b');
    const position = x => (x - range.min) / (range.max - range.min) * 100 + '%';
    band.style.left = position(r.lo);
    band.style.right = 'calc(100% - ' + position(r.hi) + ')';
    point.style.left = position(r.score);
    rail.append(band, point);
    rail.title = '本页共用刻度 ' + range.min + ' – ' + range.max + '，圆点表示得分';
    ci.append(rail);
  }
  return [value, ci, samples];
}
function tableRow(r, range) {
  const tr = el('tr');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = selected.has(r);
  box.setAttribute('aria-label', '对比 ' + r.name + ' 第 ' + r.rank + ' 名');
  box.onchange = () => {
    if (box.checked && selected.size === 4) {
      box.checked = false;
      notify('最多选择 4 项，请先移除一项');
      return;
    }
    if (box.checked) selected.add(r);
    else selected.delete(r);
    tray();
  };
  const pick = el('td', 'pick');
  const label = el('label');
  label.append(box);
  pick.append(label);
  const rank = el('td', 'rank');
  rank.append(el('span', r.rank <= 3 ? 'top r' + r.rank : '', r.rank));
  const model = el('td', 'model');
  model.append(titleButton(r.name, () => detail(active, r)), el('small', r.ambiguous ? 'warn' : '', rowInfo(r)));
  tr.append(pick, rank, model, ...metricCells(r, range));
  return tr;
}
function render() {
  const b = active;
  const terms = words($('query').value);
  const org = $('maker').value;
  const min = +$('min').value;
  const sort = $('sort').value;
  const filtered = index.get(b).filter(({ r, text }) => (!org || r.org === org) &&
    (!min || r.n >= min) && match(text, terms)).map(it => it.r);
  const sorts = {
    n: (a, b) => b.n - a.n, name: (a, b) => a.name.localeCompare(b.name),
    output: (a, b) => a.output - b.output, context: (a, b) => b.context - a.context,
    total: (a, b) => estimate(a) - estimate(b)
  };
  if (sort !== 'rank') filtered.sort(sorts[sort]);
  totalPages = Math.ceil(filtered.length / limit);
  currentPage = Math.min(currentPage, totalPages || 1);
  const start = limit * (currentPage - 1);
  const shown = filtered.slice(start, start + limit);
  $('reset').hidden = Object.entries(controls).every(([key, id]) => $(id).value === defaults[key]);
  $('result').textContent = (filtered.length ? (start + 1) + '–' + (start + shown.length) + ' / ' : '') +
    fmt(filtered.length) + ' 项' + (b.id === 'open' ? ' · 沿用总榜名次' : ' · 勾选可对比');
  $('ranking').hidden = !shown.length;
  $('ranking').className = isPrice(b) ? 'pricing' : b.id === 'cost' ? 'cost' : 'rating';
  const cols = isPrice(b) ? ['输入 $/百万', '输出 $/百万', '预估费用'] :
    [b.metric, ...(b.id === 'cost' ? [] : ['置信区间']), b.sample + '数'];
  const heading = el('tr');
  for (const label of ['选', '名次', '模型 / 机构', ...cols]) {
    const th = el('th', '', label);
    th.scope = 'col';
    heading.append(th);
  }
  $('head').replaceChildren(heading);
  const intervals = shown.filter(r => r.lo != null);
  const range = { min: Math.floor(Math.min(...intervals.map(r => r.lo))), max: Math.ceil(Math.max(...intervals.map(r => r.hi))) };
  $('rows').replaceChildren(...shown.map(r => tableRow(r, range)));
  $('empty').hidden = !!shown.length;
  if (!shown.length) $('empty').replaceChildren(el('p', '', '当前筛选没有匹配记录'),
    button('清除筛选', 'plain', () => navigate(b.id)), button('跨榜查找', 'plain', () => searchAll($('query').value)));
  const pages = $('pages');
  pages.replaceChildren();
  pages.hidden = totalPages < 2;
  if (totalPages > 1) {
    const prev = button('上一页', '', () => toPage(currentPage - 1));
    const next = button('下一页', '', () => toPage(currentPage + 1));
    prev.disabled = currentPage <= 1;
    next.disabled = currentPage >= totalPages;
    const jump = el('select');
    jump.setAttribute('aria-label', '跳至指定页');
    for (let i = 1; i <= totalPages; i++) jump.add(new Option(i + ' / ' + totalPages, i));
    jump.value = currentPage;
    jump.onchange = () => toPage(+jump.value);
    pages.append(prev, jump, next);
  }
  sync();
}
function toPage(i) {
  currentPage = i;
  render();
  $('panel').scrollIntoView({ block: 'start' });
  $('query').focus({ preventScroll: true });
}
for (const id of Object.values(controls)) {
  $(id).addEventListener('input', () => {
    const field = $(id);
    if (field.type === 'number' && !field.validity.valid) {
      field.value = Math.min(1e9, Math.max(0, Math.floor(+field.value || 0)));
    }
    currentPage = 1;
    render();
  });
  if ($(id).type === 'number') $(id).onchange = () => {
    if ($(id).value === '') { $(id).value = 0; render(); }
  };
}
$('reset').onclick = () => {
  for (const [key, id] of Object.entries(controls)) $(id).value = defaults[key];
  currentPage = 1;
  render();
};

function tray() {
  const n = selected.size;
  $('tray').hidden = !n;
  document.body.classList.toggle('comparing', n > 0);
  $('count').textContent = '已选 ' + n + ' / 4';
  $('compare').disabled = n < 2;
  $('compare').textContent = n === 1 ? '再选一项' : '查看对比';
  const picks = [...selected].map(r => {
    const pick = button(r.name + ' ×', '', () => { selected.delete(r); tray(); render(); });
    pick.title = '移除 ' + r.name;
    return pick;
  });
  $('picks').replaceChildren(...picks);
}
$('clear').onclick = () => { selected.clear(); tray(); render(); };
function facts(b, r) {
  const lines = [['名次', '#' + r.rank], ['机构', r.org]];
  if (isPrice(b)) {
    lines.push(['输入 / 百万', usd(r.score)], ['输出 / 百万', usd(r.output)], ['预估费用', usd(estimate(r))],
      ['上下文', fmt(r.context)], ['阶梯价', r.tiered ? '有' : '未标明']);
  } else {
    lines.push([b.metric, b.id === 'cost' ? usd(r.score) : score(b, r)]);
    if (b.id !== 'cost') lines.push(['置信区间', intervalLabel(r)]);
    lines.push([b.sample + '数', fmt(r.n)], ['许可标签', r.license || '—']);
  }
  if (r.ambiguous) lines.push(['同名记录', '上游有多个条目']);
  return lines;
}
function profile(b, r) {
  const box = el('article', 'box profile');
  box.append(el('h3', '', r.name));
  const list = el('dl');
  for (const [key, val] of facts(b, r)) list.append(el('dt', '', key), el('dd', '', val));
  box.append(list);
  return box;
}
function priceNote() {
  return '按 ' + fmt(+$('incoming').value) + ' 输入和 ' + fmt(+$('outgoing').value) + ' 输出 Token 估算基础费用，未计阶梯价等附加项。';
}
$('compare').onclick = () => {
  const rows = [...selected].sort((a, b) => a.rank - b.rank);
  const grid = el('div', 'compare');
  grid.append(...rows.map(r => profile(active, r)));
  const message = isPrice(active) ? priceNote() :
    active.id === 'cost' ? '单任务成本中位数越低，样本中典型任务的花费越少。任务和结果质量可能不同。' :
      '最高与最低相差 ' + (Math.max(...rows.map(r => r.score)) - Math.min(...rows.map(r => r.score))).toFixed(1) +
      ' 分。请结合置信区间和样本量判断，名次接近时尤其要留意区间重叠。';
  show(active.title + ' · 同榜对比', el('p', '', timeLabel(active) + ' · ' + message), grid, link('核对来源', sourceUrl(active)));
};
function resultButton(title, secondary, action) {
  const node = button('', 'hit', action);
  node.append(el('strong', '', title), el('span', '', secondary), icon('next'));
  return node;
}
function detail(b, r) {
  const nodes = [el('p', '', b.title + ' · ' + timeLabel(b)), profile(b, r)];
  if (isPrice(b)) {
    nodes.push(el('p', '', priceNote()), link('OpenRouter 型号', 'https://openrouter.ai/' + encodeURIComponent(r.org) + '/' + encodeURIComponent(r.name)));
  } else {
    const related = [];
    for (const other of cards) {
      if (other === b || isPrice(other)) continue;
      for (const item of other.rows) {
        if (item.name !== r.name || item.org !== r.org) continue;
        related.push(resultButton(other.title + '  #' + item.rank + (item.ambiguous ? ' · 同名' : ''),
          score(other, item) + ' · ' + other.sourceDate, () => navigate(other.id, item.name, item.org)));
      }
    }
    if (related.length) nodes.push(el('h3', '', '其他场景 · 同机构同名记录'),
      el('p', '', '同名可能对应不同配置。各榜独立计分，未合并同名条目。'), ...related);
    else nodes.push(el('p', '', '其他 Arena 榜单暂无同机构同名记录。'));
  }
  nodes.push(link('核对当前来源', sourceUrl(b)));
  show('模型详情', ...nodes);
}
function searchAll(initial = '') {
  const field = el('input');
  field.placeholder = '搜索模型、机构或场景，例如「中文」「代码」';
  field.maxLength = 100;
  field.type = 'search';
  field.setAttribute('aria-label', '跨榜关键词');
  field.value = initial;
  const status = el('p');
  status.setAttribute('role', 'status');
  const hits = el('div');
  const run = () => {
    const terms = words(field.value);
    const results = [];
    let matches = 0;
    for (const b of cards) {
      const label = normalize([b.title, data.groups[b.group], b.subset, b.category, searchTags[b.id] || '', sourceName(b)].join(' '));
      const remaining = terms.filter(t => !label.includes(t));
      const rows = remaining.length ? index.get(b).filter(it => match(it.text, remaining)) : index.get(b);
      if (!rows.length) continue;
      matches += rows.length;
      const first = rows[0].r;
      const query = remaining.length === terms.length ? field.value.trim() : remaining.join(' ');
      const entry = resultButton(b.title + ' · ' + rows.length + ' 项',
        '#' + first.rank + ' ' + first.name, () => navigate(b.id, query));
      results.push({ entry, direct: !remaining.length });
    }
    status.textContent = results.length ? results.length + ' 个榜单 · ' + fmt(matches) + ' 条记录，点击查看本榜匹配项' : '没有匹配记录，请试试更短的型号或机构名称。';
    hits.replaceChildren(...results.sort((a, b) => b.direct - a.direct).map(x => x.entry));
  };
  field.oninput = run;
  field.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) hits.firstElementChild?.click(); };
  run();
  show('跨榜搜索', field, status, hits);
  field.focus();
}
function init() {
  if (data?.schemaVersion !== 2 || !Array.isArray(data.groups) || !Array.isArray(data.cards) ||
      !data.cards.some(b => b.id === 'daily') || !Number.isFinite(Date.parse(data.generatedAt)) ||
      !/^[a-f0-9]{40}$/.test(data.sourceRevision) ||
      !data.cards.every(b => b && Array.isArray(b.rows) && b.rows.length && b.rows.every(r =>
        r && typeof r.name === 'string' && typeof r.org === 'string' && Number.isFinite(r.score) &&
        Number.isInteger(r.rank) && (!isPrice(b) || Number.isFinite(r.output))))) {
    $('note').textContent = '榜单暂时不可用，请刷新重试，或通过「来源与口径」查看原榜。';
    return;
  }
  cards = data.cards;
  byId = new Map(cards.map(b => [b.id, b]));
  index = new Map(cards.map(b => [b, b.rows.map(r => ({ r, text: rowText(r) }))]));
  $('updated').textContent = '排行 v' + data.version + ' · 刷新于 ' + timeFormat.format(Date.parse(data.generatedAt)) + ' 北京时间';
  const warnings = [];
  if (!byId.has('prices')) warnings.push('API 价格源暂不可用，其他榜单可正常查询。');
  if (Date.now() - Date.parse(data.generatedAt) >= 3 * 86400000) warnings.push('距上次刷新已超过 3 天，请核对原榜。');
  if (warnings.length) {
    $('delay').hidden = false;
    $('delay').textContent = warnings.join(' ');
  }
  $('global').disabled = $('choose').disabled = $('share').disabled = false;
  $('global').onclick = () => searchAll();
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') toggleMenu(false);
    if (e.key === '/' && !$('modal').open && !e.ctrlKey && !e.metaKey && !e.altKey &&
        !e.target.matches('input,select,textarea')) {
      e.preventDefault();
      searchAll();
    }
  });
  document.querySelector('.skip').onclick = event => {
    event.preventDefault();
    $('content').focus();
  };
  window.addEventListener('hashchange', route);
  route();
}
init();
})();
