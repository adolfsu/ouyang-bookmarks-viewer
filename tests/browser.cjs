// Optional local browser regression. Uses a new, isolated browser context.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const live = process.argv.includes('--live');
const base = live ? 'https://ouyang.loc.cc/' : 'http://localhost/portal/';
const widths = [320, 390, 768, 1024, 1360];
const errors = [];
const fixture = {
  bookmarks: ['Alpha', 'Beta'].map((title, i) => ({
    id: String(i+1), title, url: 'https://example.org/' + i, categoryId: 'demo', tags: ['tag' + i]
  })),
  categories: [{ id: 'demo', name: '示例' }], updatedAt: '2026-01-01T00:00:00Z'
};

// A fresh context per scenario. Never serve the workspace or load real bookmarks.
async function open(browser, blocked = false) {
  const page = await browser.newPage({ reducedMotion: 'reduce', colorScheme: 'light', serviceWorkers: 'block' });
  page.setDefaultTimeout(live ? 20000 : 7000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (/Content Security Policy|violates.*directive/i.test(msg.text())) errors.push('CSP violation');
  });
  await page.addInitScript(blocked => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    if (blocked) Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked'); } });
  }, blocked);
  await page.route('**/*', route => {
    const raw = route.request().url();
    const url = new URL(raw);
    if (url.pathname.includes('/model-rankings-pages')) {
      errors.push('external rankings dependency');
      return route.abort();
    }
    if (url.hostname === 'api.github.com') return route.fulfill({ status: 403, json: {} });
    if (!raw.startsWith(base)) return route.abort();
    const file = url.pathname.slice(new URL(base).pathname.length) || 'index.html';
    if (file === 'data/bookmarks.json') return route.fulfill({ json: fixture });
    if (live) return route.continue();
    if (!/^(?:index|projects|minimal|rankings)\.html$|^(?:css|js|assets(?:\/rankings(?:\/data)?)?)\/[\w.-]+\.(?:js|css|svg|png)$|^data\/projects\.json$/.test(file)) {
      return route.fulfill({ status: 404 });
    }
    return route.fulfill({ path: file });
  });
  return page;
}

async function fits(page, label) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label);
}

async function portal(browser) {
  const page = await open(browser);
  for (const width of widths) {
    await page.setViewportSize({width, height: 820});
    await page.goto(base + 'index.html?theme=aurora');
    await fits(page, 'welcome ' + width);
    await page.locator('#btn-unlock').click();
    await page.locator('#grid article').first().waitFor();
    assert.match(await page.locator('#foot').innerText(), /v4\.0\.0/);
    await page.locator('#search').fill('Alpha');
    await page.waitForFunction(() => document.querySelectorAll('#grid article').length === 1);
    await fits(page, 'aurora ' + width);
    await page.goto(base + 'minimal.html');
    await page.locator('#grid article').first().waitFor();
    await page.locator('#search').fill('tag1');
    await page.waitForFunction(() => document.querySelectorAll('#grid article').length === 1);
    assert.match(await page.locator('#grid').innerText(), /Beta/);
    assert.match(await page.locator('#foot').innerText(), /v4\.0\.0/);
    await fits(page, 'minimal ' + width);
    if (width === 390) {
      await page.locator('#btn-mode').click();
      await page.locator('[data-mode=list]').click();
      await page.reload();
      await page.locator('#grid.list-mode').waitFor();
      assert.equal(await page.locator('html').getAttribute('data-mode'), 'dark');
      await page.goto(base);
      await page.waitForURL(/\/minimal(?:\.html)?$/);
      await page.locator('#btn-mode').click();
      assert.equal(await page.locator('html').getAttribute('data-mode'), 'light');
    }
    await page.goto(base + 'projects.html');
    await page.locator('.download-link:visible').first().waitFor();
    const links = await page.locator('.download-link:visible').evaluateAll(nodes => nodes.map(n => n.href));
    assert.equal(links.filter(url => url.endsWith('.exe')).length, 3);
    assert.equal(links.filter(url => url.endsWith('.zip')).length, 2);
    assert.equal(await page.locator('.release-notes:visible[href$="/latest"]').count(), 3);
    assert.equal(await page.locator('.online[href="rankings.html"]').count(), 1);
    await fits(page, 'projects ' + width);
    await page.locator('.download-actions button:visible').first().click();
    await page.locator('#install-guide[open]').waitFor();
    await page.keyboard.press('Escape');
  }
  await page.close();
  console.log('Both bookmark views, preferences and all five fallback downloads passed.');
}

async function check(browser) {
  const page = await open(browser);
  await page.goto(base + 'rankings.html?from=portal#daily');
  assert.equal(await page.locator('iframe').count(), 0);
  assert.equal(new URL(page.url()).search, '?from=portal');
  await page.locator('#rows .name').first().waitFor();
  const ids = await page.evaluate(() => window.MODEL_RANKINGS.cards.map(c => c.id));
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.locator('#choose').isVisible(), width <= 920);
    if (width <= 920) {
      await page.locator('#choose').click();
      await page.locator('#navigation .group').first().click();
      await page.locator('.preview').first().click();
      await page.locator('#panel').waitFor();
    }
    for (const id of ids) {
      await page.evaluate(key => { location.hash = key; }, id);
      await page.waitForFunction(key => document.querySelector('#title').textContent ===
        window.MODEL_RANKINGS.cards.find(b => b.id === key).title, id);
      assert.ok(await page.locator('#rows tr').count());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + ' / ' + id);
    }
  }
  const boxes = page.locator('.pick input');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.locator('#compare').click();
  assert.equal(await page.locator('dialog .profile').count(), 2);
  await page.keyboard.press('Escape');
  for (const i of [2, 3, 4]) await boxes.nth(i).click();
  assert.equal(await page.locator('.pick input:checked').count(), 4);
  await page.locator('#compare').click();
  assert.equal(await page.locator('dialog .profile').count(), 4);
  await page.keyboard.press('Escape');
  await page.locator('#clear').click();
  await page.locator('#global').click();
  await page.locator('#body input').fill('中文对话');
  await page.locator('#body .hit').first().click();
  await page.waitForFunction(() => document.querySelector('#title').textContent === '中文对话');
  const last = await page.evaluate(() => window.MODEL_RANKINGS.cards.find(b => b.id === 'chinese').rows.at(-1).name);
  await page.locator('#query').fill(last);
  assert.ok((await page.locator('#rows .name').allTextContents()).includes(last));
  await page.locator('#query').fill('no-match-xyz-qq-12345');
  await page.locator('#empty').waitFor();
  await page.goto(base + 'rankings.html?from=portal#daily');
  await page.getByRole('button', { name: '下一页' }).click();
  await page.waitForURL(/page=2/);
  await page.locator('#share').click();
  const shared = page.getByLabel('当前视图链接', {exact:true});
  assert.equal(await shared.inputValue(), page.url());
  await page.keyboard.press('Escape');
  await page.locator('#theme').click();
  await page.reload();
  await page.locator('#rows tr').first().waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  const revision = await page.evaluate(() => window.MODEL_RANKINGS.sourceRevision);
  assert.ok((await page.locator('#metadata a').first().getAttribute('href')).includes(revision));
  await page.locator('#maker').selectOption({index:1});
  assert.match(page.url(), /org=/);
  await page.locator('#maker').selectOption({index:0});
  await page.locator('#min').selectOption('1000');
  await page.locator('#sort').selectOption('n');
  assert.match(page.url(), /min=1000.*sort=n/);
  if (ids.includes('prices')) {
    await page.evaluate(() => { location.hash = 'prices'; });
    await page.locator('#incoming').fill('1000000');
    await page.locator('#outgoing').fill('0');
    const prices = await page.locator('#rows tr').first().locator('.rate').allTextContents();
    assert.equal(prices.length, 3);
    assert.equal(prices[0], prices[2]);
    await page.locator('#share').click();
    assert.match(await shared.inputValue(), /\?from=portal#prices\?in=1000000&out=0/);
    await page.keyboard.press('Escape');
    await page.goBack();
    await page.waitForURL(/#daily\?min=1000/);
  }
  await page.evaluate(() => { location.hash = 'all'; });
  await page.locator('#overview').waitFor();
  assert.equal(await page.locator('#overview .preview').count(), ids.length);
  console.log(await page.evaluate(() => {
    const { generatedAt, sourceRevision, cards } = window.MODEL_RANKINGS;
    return { generatedAt, sourceRevision, entries: cards.reduce((n,c) => n+c.rows.length,0),
      quotes: cards.find(c => c.id === 'prices')?.rows.length, footer: document.querySelector('#updated').textContent };
  }));
  await page.close();
  console.log('Browser checks passed for %d boards at five viewport widths.', ids.length);
}

async function degraded(browser) {
  const page = await open(browser, true);
  await page.route('**/assets/rankings/data/leaderboards.js*', route => {
    const body = fs.readFileSync('assets/rankings/data/leaderboards.js','utf8') +
      '\nwindow.MODEL_RANKINGS.cards = window.MODEL_RANKINGS.cards.filter(c => c.id !== "prices");';
    return route.fulfill({contentType: 'text/javascript', body});
  });
  await page.goto(base + 'rankings.html#prices');
  await page.locator('#overview').waitFor();
  assert.match(await page.locator('#delay').textContent(), /价格源暂不可用/);
  await page.locator('.brand').click();
  await page.locator('#rows tr').first().waitFor();
  const longest = await page.evaluate(() => window.MODEL_RANKINGS.cards.flatMap(c =>
    c.rows.map(r => [c.id, r.name])).reduce((a, b) => a[1].length >= b[1].length ? a : b));
  await page.setViewportSize({width: 320, height: 750});
  await page.evaluate(([id, name]) => { location.hash = id + '?q=' + encodeURIComponent(name); }, longest);
  await page.getByText(longest[1], {exact:true}).first().waitFor();
  await fits(page, 'long model');
  await page.locator('#theme').click();
  await page.goto(base + 'minimal.html');
  await page.locator('#grid article').first().waitFor();
  await page.locator('#btn-mode').click();
  await page.goto(base + 'index.html');
  await page.locator('#btn-unlock').click();
  await page.locator('#grid article').first().waitFor();
  await page.close();
  console.log('Blocked storage and missing prices passed.');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try { await check(browser); await portal(browser); await degraded(browser); assert.deepEqual(errors, []); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
