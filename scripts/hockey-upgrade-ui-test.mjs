// Start Vite; CHROMIUM_PATH=/tmp/chromium node scripts/hockey-upgrade-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport }); const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(new URL('/scripts/fixtures/hockey-upgrade-preview.html', process.env.BASE_URL ?? 'http://localhost:5173').href);
    const panel = page.locator('[data-coach-plan]'); await panel.waitFor();
    await panel.getByRole('button', { name: /^Высокий прессинг/ }).click();
    assert.equal(await panel.getByRole('button', { name: /^Высокий прессинг/ }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => window.hockeyUpgrade.rink.forecheck[0]), 1);
    assert.match(await panel.innerText(), /Смена затянулась/);
    await panel.getByRole('button', { name: 'Заказать безопасную смену' }).click();
    const review = page.locator('[data-match-review]');
    assert.equal(await review.locator('ol > li').count(), 3);
    await review.getByText('Сочетания · равные составы', { exact: true }).click();
    assert.match(await review.innerText(), /Пара/); assert.match(await review.innerText(), /Пятёрка/);
    await review.getByText('Что происходило при разных установках', { exact: true }).click();
    assert.match(await review.innerText(), /не доказательство причинности/);
    await review.getByRole('button', { name: '▶ Повтор', exact: true }).first().click();
    assert.ok((await page.locator('[data-review-replay]').innerText()).length > 4);
    await review.getByRole('button', { name: 'На карте', exact: true }).last().click();
    assert.ok(await review.locator('svg').count() > 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'phone overflows horizontally');
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `.cache/hockey-upgrade-${viewport.width}.png`, fullPage: true });
    console.log(`✓ ${viewport.width}px: real coach plan setter, shift warning, three conclusions, exact combinations, tactics, replay callback and shot map`);
    await page.close();
  }
} finally { await browser.close(); }
