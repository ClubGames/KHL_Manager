// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/tmp/chromium node scripts/uniforms-ui-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { serveTestMod } from './testMod.mjs';
const browser = serveTestMod(await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] }));
const raw = JSON.parse(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
for (const team of raw.teams) team.uniforms = { home: { jersey: '#123456' }, away: { jersey: '#eeeeee' }, alternates: [{ id: 'retro', name: 'Ретро', jersey: '#aa1177', trim: '#00ff11' }, { id: 'night', name: 'Ночная', jersey: '#101010' }] };
const uniformsFile = { teams: Object.fromEntries(raw.teams.map(team => [team.id, team.uniforms])) };
for (const team of raw.teams) delete team.uniforms;
const errors = [];
const start = page => page.getByRole('button', { name: 'Играть матч', exact: true });
const state = page => page.evaluate(async () => { const { store } = await import('/src/game/state.ts'); const s = store.get(); return { day: s.day, games: s.schedule[s.day].map(g => ({ id: g.id, played: g.played, result: g.result })), records: Object.values(s.teams).map(t => t.record) }; });
try {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport });
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/mods/KHL_2627/roster.json*', route => route.fulfill({ json: raw }));
    await page.route('**/mods/KHL_2627/uniforms.json*', route => route.fulfill({ json: uniformsFile }));
    await page.addInitScript(() => localStorage.setItem('khl.settings', JSON.stringify({ autoReplay: 'off', matchView: '2d', replay3d: false, simConfirm: false })));
    await page.goto(process.env.BASE_URL ?? 'http://localhost:5173');
    await page.getByRole('button', { name: /^СКА/ }).click();
    await page.getByRole('button', { name: 'Начать карьеру', exact: true }).click();
    const toMatch = page.getByRole('button', { name: 'Симулировать до матча', exact: true });
    for (let k = 0; k < 8 && await toMatch.count(); k++) { await toMatch.click(); await page.waitForTimeout(150); }
    await start(page).waitFor();
    const before = await state(page);
    for (const method of ['button', 'escape', 'android']) {
      await start(page).click(); await page.locator('[data-match-modes]').waitFor();
      if (method === 'button') await page.locator('[data-match-cancel]').click();
      else if (method === 'escape') await page.keyboard.press('Escape');
      else await page.evaluate(() => window.dispatchEvent(new Event('khl-back', { cancelable: true })));
      await page.locator('[data-match-modes]').waitFor({ state: 'detached' });
      assert.deepEqual(await state(page), before, `cancel ${method} changed career`);
    }
    await start(page).click();
    await page.locator('[data-uniform-side="0"]').selectOption('retro');
    await page.locator('[data-uniform-side="1"]').selectOption('night');
    await page.locator('[data-match-mode="play"]').click();
    await page.locator('[data-play-start]').waitFor();
    await page.locator('[data-match-back]').click();
    await page.locator('[data-match-modes]').waitFor();
    assert.equal(await page.locator('[data-uniform-side="0"]').inputValue(), 'retro');
    await page.locator('[data-match-mode="play"]').click();
    await page.locator('[data-play-start]').click();
    await page.locator('[data-rink-svg]').waitFor();
    assert.ok(await page.locator('[data-rink-player] circle[fill="#aa1177"], [data-rink-player] rect[fill="#aa1177"]').count(), 'home alternate not drawn');
    assert.ok(await page.locator('[data-rink-player] circle[fill="#101010"], [data-rink-player] rect[fill="#101010"]').count(), 'away alternate not drawn');
    await page.keyboard.press('Escape');
    await page.locator('[data-match-exit]').click();
    await page.locator('[data-match-stay]').click();
    assert.deepEqual(await state(page), before);
    await page.locator('[data-match-exit]').click();
    await page.locator('[data-match-exit-confirm]').click();
    await start(page).waitFor(); assert.deepEqual(await state(page), before);
    // Watch preparation also has a way back; watch in progress can be abandoned.
    await start(page).click(); await page.locator('[data-match-mode="watch"]').click();
    await page.locator('[data-match-back]').click();
    await page.locator('[data-match-mode="watch"]').click();
    await page.getByRole('button', { name: 'Начать матч', exact: true }).click();
    await page.waitForTimeout(400);
    await page.locator('[data-match-exit]').click();
    await page.locator('[data-match-exit-confirm]').click();
    await start(page).waitFor(); assert.deepEqual(await state(page), before);
    // Quick result stores the same selected uniforms for later goal replays.
    await start(page).click(); await page.locator('[data-uniform-side="0"]').selectOption('retro');
    await page.locator('[data-match-mode="quick"]').click();
    const saved = await page.evaluate(async day => { const s = (await import('/src/game/state.ts')).store.get(); const g = s.schedule[day].find(g => g.home === s.userTeamId || g.away === s.userTeamId); return { played: g.played, kit: g.uniforms?.home.jersey, day: s.day }; }, before.day);
    assert.deepEqual(saved, { played: true, kit: '#aa1177', day: before.day + 1 });
    await page.close();
    console.log(`✓ mode cancellation, back, play/watch abandonment, uniform selection, 2D colours and persisted quick result: ${viewport.width}px`);
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/mods/KHL_2627/roster.json*', route => route.fulfill({ json: raw }));
    await page.route('**/mods/KHL_2627/uniforms.json*', route => route.fulfill({ json: uniformsFile }));
  await page.addInitScript(() => {
    sessionStorage.setItem('khl.start', 'menu');
    localStorage.setItem('khl.settings', JSON.stringify({ matchView: '2d', autoReplay: 'off' }));
  });
  await page.goto(process.env.BASE_URL ?? 'http://localhost:5173');
  await page.locator('[data-menu-item="play"]').click();
  await page.locator('[data-menu-item="friendly"]').click();
  await page.locator('[data-online-team]').nth(2).click();
  await page.locator('[data-quick-picker="theirs"]').waitFor();
  await page.locator('[data-online-team]').nth(5).click();
  await page.locator('[data-uniform-side="0"]').selectOption('retro');
  await page.locator('[data-uniform-side="1"]').selectOption('night');
  await page.locator('[data-quick-start]').click();
  await page.locator('[data-play-quit]').click();
  assert.equal(await page.locator('[data-uniform-side="0"]').inputValue(), 'retro', 'friendly return lost selection');
  assert.equal(await page.locator('[data-uniform-side="1"]').inputValue(), 'night');
  await page.locator('[data-quick-side="1"]').click();
  assert.equal(await page.locator('[data-uniform-side="0"]').inputValue(), 'home', 'side change did not reset uniforms');
  await page.locator('[data-uniform-side="0"]').selectOption('retro');
  await page.locator('[data-quick-start]').click();
  await page.locator('[data-play-start]').click();
  await page.locator('[data-rink-svg]').waitFor();
  assert.ok(await page.locator('[data-rink-player] circle[fill="#aa1177"], [data-rink-player] rect[fill="#aa1177"]').count(), 'friendly alternate not drawn');
  await page.close();
  console.log('✓ friendly kits travel through club packs, survive setup return and reset on side change');
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
