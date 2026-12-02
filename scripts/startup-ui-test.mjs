// Vite + CHROMIUM_PATH=/path/to/chromium BASE_URL=http://localhost:5173 node scripts/startup-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const newer = { build: 4102444800, sha: 'abcdef0', version: '9.9.9' };
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let requests = 0;
    await page.route('**/version.json?*', route => { requests++; return route.fulfill({ json: newer }); });
    await page.goto(base);
    await page.locator('[data-startup-screen]').waitFor();
    await page.getByRole('button', { name: 'Другой совет →' }).click();
    assert.match(await page.locator('.launch-tip').innerText(), /У каждого плана есть цена/);
    const dialog = page.getByRole('dialog', { name: /Свежий лёд/ }); await dialog.waitFor();
    assert.match(await dialog.innerText(), /9.9.9/);
    assert.equal(await page.getByRole('button', { name: 'Карьера', exact: true }).count(), 0, 'game must not mount behind the gate');
    assert.equal(requests, 1, 'StrictMode must not duplicate the startup check');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.getByRole('button', { name: 'Пропустить обновление' }).evaluate(el => el === document.activeElement), true);
    await page.screenshot({ path: `.cache/startup-update-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Пропустить обновление' }).click();
    await page.locator('[data-startup-screen]').waitFor({ state: 'detached' });
    assert.ok((await page.locator('#root').innerText()).length > 40);
    await page.waitForTimeout(4300);
    assert.equal(await page.locator('[data-update-banner]').count(), 0, 'skip must not immediately produce another reminder');
    assert.deepEqual(errors, []);
    console.log(`✓ ${width}px: splash, tips, one check, update dialog, focus, skip, game entry, no duplicate banner/overflow/errors`);
    await page.close();
  }
  for (const scenario of ['current', 'older', 'offline', 'invalid', 'timeout']) {
    const page = await browser.newPage();
    await page.route('**/version.json?*', async route => {
      if (scenario === 'timeout') return new Promise(() => {});
      if (scenario === 'offline') return route.abort();
      if (scenario === 'invalid') return route.fulfill({ body: 'not json', contentType: 'application/json' });
      const build = scenario === 'current' ? await page.evaluate(async () => (await import('/src/update.ts')).currentBuild()) : { build: 1, sha: '', version: '' };
      return route.fulfill({ json: build });
    });
    await page.goto(base);
    await page.locator('[data-startup-screen]').waitFor();
    await page.screenshot({ path: `.cache/startup-${scenario}.png` });
    await page.locator('[data-startup-screen]').waitFor({ state: 'detached', timeout: 10000 });
    assert.equal(await page.locator('[data-startup-update]').count(), 0);
    console.log(`✓ ${scenario}: no mandatory update, game starts within deadline`);
    await page.close();
  }
  // Actual browser update must replace the page with a cache-busting URL.
  const reload = await browser.newPage();
  await reload.route('**/version.json?*', route => route.fulfill({ json: newer }));
  await reload.goto(base); await reload.getByRole('button', { name: 'Обновить игру', exact: true }).click();
  await reload.waitForURL(url => url.searchParams.get('v') === String(newer.build));
  await reload.close(); console.log('✓ browser update reloads with the latest build in the URL');
  // Desktop uses the published release assets; downloading does not trap the player.
  const desktop = await browser.newPage();
  await desktop.addInitScript(() => { window.khlDesktop = { platform: 'windows', info: async () => ({ portable: true }) }; window.open = url => { window.downloadedUpdate = url; return null; }; });
  await desktop.route('https://api.github.com/repos/ClubGames/KHL_Manager/releases/tags/app', route => route.fulfill({ json: { body: '<!-- khl-build: 4102444800 abcdef0 9.9.9 -->', assets: [{ name: 'Game-Portable.exe', browser_download_url: 'https://github.com/ClubGames/KHL_Manager/releases/download/app/Game-Portable.exe' }] } }));
  await desktop.goto(base); await desktop.getByRole('button', { name: 'Скачать обновление', exact: true }).click();
  assert.match(await desktop.evaluate(() => window.downloadedUpdate), /Game-Portable.exe$/);
  assert.match(await desktop.getByRole('dialog').innerText(), /Ссылка на загрузку открыта/);
  await desktop.getByRole('button', { name: 'Пропустить обновление' }).click();
  await desktop.locator('[data-startup-screen]').waitFor({ state: 'detached' });
  await desktop.close(); console.log('✓ Windows portable download uses release asset and still permits game entry');
} finally { await browser.close(); }
