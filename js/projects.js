const groupsRoot = document.getElementById('project-groups');
const cardTemplate = document.getElementById('project-card');
const guide = document.getElementById('install-guide');
const releaseTTL = 60 * 60 * 1000;

guide.querySelector('button').addEventListener('click', () => guide.close());

function showGuide(project) {
  guide.querySelector('.guide-project').textContent = project.name + ' · v' + project.download.version;
  guide.querySelector('.guide-note').textContent = project.download.note;
  guide.querySelector('a').href = project.github + '#readme';
  guide.showModal();
}

function fileSize(bytes) {
  return bytes < 1024 * 1024 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

async function githubJSON(path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('https://api.github.com/' + path, {
      signal: controller.signal, cache: 'no-store', referrerPolicy: 'no-referrer'
    });
    if (!response.ok) {
      if (response.status === 404 || response.status === 410) return null;
      throw new Error('GitHub ' + response.status);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// 只按本站配置和正式版本号拼接地址，不直接使用缓存或接口返回的 URL。
function assetName(pattern, tag) {
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag)) return null;
  return pattern.replace('{version}', tag.slice(1));
}

async function latestRelease(project) {
  const pattern = project.download.asset;
  const key = 'ouyang-release:' + project.repo + ':' + pattern;
  try {
    const cached = JSON.parse(localStorage.getItem(key));
    const age = Date.now() - cached?.saved;
    if (age >= 0 && age < releaseTTL && assetName(pattern, cached.tag)
        && Number.isSafeInteger(cached.bytes) && cached.bytes > 0) return cached;
  } catch { /* 隐私模式或无效缓存不影响下载。 */ }

  const release = await githubJSON('repos/adolfsu/' + project.repo + '/releases/latest');
  if (!release) return null;
  const tag = release.tag_name;
  const name = assetName(pattern, tag);
  if (!name || release.draft || release.prerelease) return null;
  const asset = release.assets.find(item => item.name === name && item.state === 'uploaded');
  if (!asset || !Number.isSafeInteger(asset.size) || asset.size <= 0) return null;
  const result = { tag, bytes: asset.size, saved: Date.now() };
  try { localStorage.setItem(key, JSON.stringify(result)); } catch { /* 缓存可选。 */ }
  return result;
}

async function showDownload(card, project) {
  const config = project.download;
  const panel = card.querySelector('.project-download');
  const version = card.querySelector('.project-version');
  const info = panel.querySelector('.download-info');
  const link = panel.querySelector('.download-link');
  const label = link.querySelector('span');
  panel.hidden = false;

  if (config.type === 'extension') {
    version.textContent = 'v' + config.version;
    version.hidden = false;
    info.textContent = 'Edge 扩展 · ZIP · ' + fileSize(config.bytes);
    link.href = 'downloads/' + project.repo + '-v' + config.version + '.zip';
    link.download = '';
    link.removeAttribute('target');
    label.textContent = '下载插件';
    const help = panel.querySelector('button');
    help.hidden = false;
    help.addEventListener('click', () => showGuide(project));
    return;
  }

  // 请求期间和接口不可用时提供核验过的版本，同时标明最新发布页入口。
  const releases = project.github + '/releases/';
  const notes = panel.querySelector('.release-notes');
  function render(release, fallback = false) {
    const name = release && assetName(config.asset, release.tag);
    version.hidden = !name;
    notes.hidden = !name;
    info.textContent = config.platform;
    if (!name) {
      // 正式版已撤下或附件不匹配时，不猜测文件地址。
      link.href = releases + 'latest';
      label.textContent = '前往发布页 ↗';
      return;
    }
    version.textContent = release.tag;
    info.textContent += ' · ' + fileSize(release.bytes);
    link.href = releases + 'download/' + release.tag + '/' + name;
    label.textContent = config.label;
    notes.href = releases + (fallback ? 'latest' : 'tag/' + release.tag);
    notes.textContent = fallback ? '最新发布 ↗' : '更新日志 ↗';
  }
  render(config.fallback, true);
  try {
    render(await latestRelease(project));
  } catch { /* 限流或断网时保留已核验版本。 */ }
}

function projectCard(project) {
  const card = cardTemplate.content.firstElementChild.cloneNode(true);
  if (project.github) card.dataset.repo = project.repo;
  card.querySelector('h3').textContent = project.name;
  card.querySelector('code').textContent = project.repo;
  card.querySelector('.project-desc').textContent = project.desc;
  card.querySelector('use').setAttribute('href', '#icon-' + (project.icon || 'folder'));
  const github = card.querySelector('.github');
  if (project.github) github.href = project.github;
  else github.remove();
  const cnb = card.querySelector('.cnb');
  const online = card.querySelector('.online');
  if (project.cnbUrl) cnb.href = project.cnbUrl;
  else cnb.remove();
  if (project.online) online.href = project.online;
  else online.remove();
  if (project.download) showDownload(card, project);
  return card;
}

function projectGroup(group) {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = group.name;
  const count = document.createElement('span');
  count.textContent = group.projects.length;
  heading.append(count);
  const grid = document.createElement('div');
  grid.className = 'project-grid';
  grid.append(...group.projects.map(projectCard));
  section.append(heading, grid);
  return section;
}

async function showUpdates() {
  try {
    const repos = await githubJSON('users/adolfsu/repos?per_page=100');
    if (!Array.isArray(repos)) return;
    const dates = new Map(repos.map(repo => [repo.name.toLowerCase(), repo.pushed_at]));
    const format = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
    for (const card of groupsRoot.querySelectorAll('[data-repo]')) {
      const pushed = dates.get(card.dataset.repo.toLowerCase());
      if (!pushed || isNaN(Date.parse(pushed))) continue;
      const time = card.querySelector('time');
      time.dateTime = pushed;
      time.textContent = format.format(new Date(pushed));
      card.querySelector('.project-date').hidden = false;
    }
  } catch { /* GitHub 不可用时保留项目清单，隐藏日期。 */ }
}

async function loadProjects() {
  try {
    const response = await fetch('data/projects.json');
    if (!response.ok) throw new Error('项目清单不可用');
    const { groups } = await response.json();
    groupsRoot.replaceChildren(...groups.map(projectGroup));
  } catch {
    groupsRoot.querySelector('[role="status"]').textContent = '项目清单加载失败，请刷新页面重试。';
    return;
  }
  showUpdates();
}

loadProjects();
