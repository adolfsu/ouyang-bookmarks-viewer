const groupsRoot = document.getElementById('project-groups');
const cardTemplate = document.getElementById('project-card');

function projectCard(project) {
  const card = cardTemplate.content.firstElementChild.cloneNode(true);
  card.dataset.repo = project.repo;
  card.querySelector('h3').textContent = project.name;
  card.querySelector('code').textContent = project.repo;
  card.querySelector('.project-desc').textContent = project.desc;
  card.querySelector('use').setAttribute('href', '#icon-' + (project.icon || 'folder'));
  card.querySelector('.github').href = project.github;
  const cnb = card.querySelector('.cnb');
  const online = card.querySelector('.online');
  if (project.cnbUrl) cnb.href = project.cnbUrl;
  else cnb.remove();
  if (project.online) online.href = project.online;
  else online.remove();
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
    const response = await fetch('https://api.github.com/users/adolfsu/repos?per_page=100', {
      cache: 'no-store', referrerPolicy: 'no-referrer'
    });
    if (!response.ok) return;
    const repos = await response.json();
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
