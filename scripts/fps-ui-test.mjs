import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { serveTestMod } from './testMod.mjs';
const browser = serveTestMod(await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }));
const errors = [], base = process.env.BASE_URL ?? 'http://localhost:5173';
try {
  for (const width of [1280, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 844 } });
    // Remote team logos are not part of this renderer/settings test.
    await p.route('https://img.khl.ru/**', route => route.abort());
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(base);
    await p.locator('[data-startup-settings]').click();
    await p.locator('[data-settings-tab-btn="match"]').click();
    assert.equal(await p.locator('[data-fps-overlay]').count(), 0);
    await p.locator('[data-setting="showFps"]').click();
    await p.waitForFunction(() => /\d+ FPS · интерфейс/.test(document.querySelector('[data-fps-overlay]')?.textContent ?? ''));
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('khl.settings')).showFps), true);
    await p.reload(); await p.locator('[data-fps-overlay]').waitFor();
    await p.locator('[data-startup-settings]').click(); await p.locator('[data-settings-tab-btn="match"]').click();
    assert.equal(await p.locator('[data-setting="showFps"]').getAttribute('aria-checked'), 'true');
    await p.locator('[data-setting-row="showFps"] [data-setting-default]').click();
    assert.equal(await p.locator('[data-fps-overlay]').count(), 0);
    await p.locator('[data-setting="showFps"]').click();
    await p.evaluate(async () => { const { setSettings } = await import('/src/game/settings.ts'); setSettings({ replayQuality: 'standard', sound: false }); });
    await p.goto(base + '/scripts/fixtures/replay-preview.html?celebration=celKnee');
    await p.locator('[data-replay-models="rigged"]').waitFor({ timeout: 60000 });
    await p.locator('[data-replay-preparing]').waitFor({ state: 'detached', timeout: 60000 });
    await p.waitForFunction(() => /\d+ FPS · 3D/.test(document.querySelector('[data-fps-overlay]')?.textContent ?? ''));
    await p.waitForFunction(() => window.replayPreview.tracks()?.count > 0, { timeout: 15000 });
    const tracks = await p.evaluate(() => window.replayPreview.tracks());
    assert.equal(tracks.size, 12000); assert.ok(tracks.count <= 12000);
    await p.getByRole('button', { name: 'Пауза повтора', exact: true }).click();
    await p.waitForFunction(() => /^0 FPS · 3D$/.test(document.querySelector('[data-fps-overlay]')?.textContent ?? ''));
    await p.screenshot({ path: `.cache/game-feel-tests/tracks-${width}.png` });
    assert.match(await p.locator('[data-fps-overlay]').innerText(), /^0 FPS · 3D$/, 'actual drawn frames, not RAF refresh, on paused 3D');
    if (await p.evaluate(() => document.fullscreenEnabled)) {
      await p.getByRole('button', { name: 'Повтор во весь экран', exact: true }).click();
      await p.waitForFunction(() => document.fullscreenElement?.contains(document.querySelector('[data-fps-overlay]')));
      await p.evaluate(() => document.exitFullscreen());
      await p.waitForFunction(() => !document.fullscreenElement && document.body.contains(document.querySelector('[data-fps-overlay]')));
    }
    await p.evaluate(() => window.replayPreview.setSettings({ showFps: false }));
    await p.locator('[data-fps-overlay]').waitFor({ state: 'detached' });
    const counters = await p.evaluate(() => window.replayPreview.disabledStats());
    assert.deepEqual(counters, { frames: 0, source: 0, is3d: false }, 'disabled has no sampling');
    await p.close(); console.log(`PASS ${width}: FPS toggle/persistence/reset, UI vs actual 3D frames, pause, disabled overhead; real WebGL skate trails bounded`);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
