// Vite + CHROMIUM_PATH=/path/to/chromium BASE_URL=http://localhost:5173 node scripts/season-desk-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto((process.env.BASE_URL ?? 'http://localhost:5173') + '/scripts/fixtures/season-desk-preview.html');
    const openPreparation = async () => { await page.getByRole('tab', { name: 'Подготовка и раздевалка' }).click(); await page.locator('[data-training-week]').waitFor(); };
    await openPreparation();
    const read = () => page.evaluate(() => { const s = window.seasonDesk.state(), t = s.teams[s.userTeamId]; return { t, players: s.players }; });
    const before = await read();
    const prep = page.locator('[data-opponent-preparation]');
    assert.match(await prep.innerText(), /протокол не фиксирует/);
    await prep.getByRole('button', { name: /^Высокий прессинг/ }).click();
    assert.equal((await read()).t.tactics.forecheck, 'aggressive');
    const week = page.locator('[data-training-week]');
    await week.getByRole('button', { name: 'Сыграть сочетания', exact: true }).click();
    await week.getByRole('button', { name: 'Сохранить неделю', exact: true }).click();
    let snapshot = await read(); assert.equal(snapshot.t.weeklyTraining.days[0], 'chemistry'); assert.equal(snapshot.t.weeklyTraining.cursor, 0);
    assert.equal(snapshot.t.budget, before.t.budget, 'choosing a plan must not spend or reward money');
    assert.equal(Object.keys(snapshot.t.chemPractice ?? {}).length, 0, 'choosing a plan must not award practice');
    await page.evaluate(() => window.seasonDesk.advance(3));
    snapshot = await read(); assert.equal(snapshot.t.weeklyTraining.cursor, 3); assert.ok(Object.values(snapshot.t.chemPractice).some(n => n === 3));
    assert.match(await week.locator('[data-training-outcome]').innerText(), /занятий сыгранности 3/);
    const chemistry = page.locator('[data-chemistry-workshop]'); assert.match(await chemistry.innerText(), /тренировок вместе: 3/);
    const assistant = page.locator('[data-decision-review]');
    await assistant.getByRole('button', { name: 'Отметить решение сейчас', exact: true }).click();
    assert.match(await assistant.locator('[data-decision-verdict]').innerText(), /Недостаточно данных/);
    assert.ok((await read()).t.decisionLog.length >= 3);
    assert.equal(await page.evaluate(() => window.seasonDesk.save()), true);
    await page.reload(); await openPreparation();
    snapshot = await read(); assert.equal(snapshot.t.weeklyTraining.cursor, 3); assert.equal(snapshot.t.tactics.forecheck, 'aggressive');
    assert.ok(Object.values(snapshot.t.chemPractice).some(n => n === 3));
    assert.ok(snapshot.t.decisionLog.length >= 3);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `overflow at ${width}`);
    await page.screenshot({ path: `.cache/season-desk-${width}.png`, fullPage: true });
    await page.locator('[data-training-week]').getByRole('button', { name: 'Ручной режим', exact: true }).click();
    assert.equal((await read()).t.weeklyTraining, undefined);
    assert.deepEqual(errors, []);
    console.log(`✓ ${width}px: real management actions, opponent tactics, calendar practice, decision coverage, save/reload, manual override and geometry`);
    await page.close();
  }
} finally { await browser.close(); }
