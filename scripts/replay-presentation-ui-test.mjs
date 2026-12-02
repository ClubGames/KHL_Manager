// CHROMIUM_PATH=/tmp/chromium node scripts/replay-presentation-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const errors = [];
const slider = p => p.getByRole('slider', { name: 'Позиция повтора' });
const pageFor = async (viewport = { width: 1280, height: 900 }) => {
  const p = await browser.newPage({ viewport }); p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(() => localStorage.setItem('khl.settings', JSON.stringify({ replay3d: true, replayCamera: 'auto', replaySpeed: 1, replayQuality: 'standard', sound: false })));
  return p;
};
try {
  const p = await pageFor(); let releaseModel;
  // This test deliberately withholds the GLB; don't let the driver's separate
  // timeout turn it into the fallback test while software shaders compile.
  await p.addInitScript(() => { const timer = window.setTimeout; window.setTimeout = (fn, ms, ...args) => timer(fn, ms === 30000 ? 120000 : ms, ...args); });
  const modelGate = new Promise(resolve => { releaseModel = resolve; });
  await p.route('**/src/assets/hockey-player.glb', async route => { await modelGate; await route.continue(); });
  await p.goto(base + '/scripts/fixtures/replay-preview.html');
  await p.locator('[data-replay-preparing]').waitFor();
  await p.waitForTimeout(800);
  assert.equal(await slider(p).inputValue(), '0', 'cold model loading consumed the start of the clip');
  releaseModel();
  await p.locator('[data-replay-models="rigged"]').waitFor({ timeout: 60000 });
  await p.locator('[data-replay-preparing]').waitFor({ state: 'detached', timeout: 60000 });
  await p.getByRole('button', { name: 'Пауза повтора', exact: true }).click();
  const clip = await p.evaluate(() => window.replayPreview.clip);
  await p.locator('[data-replay-impact]').click();
  assert.ok(Number(await slider(p).inputValue()) >= clip.release * 1000);
  const shot = p.locator('[data-replay-renderer]');
  await p.waitForTimeout(200);
  await shot.screenshot({ path: ".cache/replay-impact.png" });
  const first = await p.evaluate(() => window.replayPreview.poses());
  await slider(p).fill('200'); await slider(p).fill('600');
  await p.locator('[data-replay-impact]').click(); await p.waitForTimeout(200);
  const second = await p.evaluate(() => window.replayPreview.poses());
  assert.ok(first.length > 100 && first.length === second.length && first.every((v, i) => Math.abs(v - second[i]) < 1e-7), 'seeking to the same impact inherited a different animation history');
  await p.locator('[data-replay-shot]').click();
  await p.waitForTimeout(400);
  assert.ok(Number(await slider(p).inputValue()) > (clip.release - .5 / clip.duration) * 1000, 'shot replay did not start');
  await p.getByRole('button', { name: 'Закрыть повтор', exact: true }).click();
  await p.locator('[data-goal-replay]').waitFor({ state: 'detached' });
  await p.evaluate(() => window.replayPreview.mount());
  await p.locator('[data-replay-models="rigged"]').waitFor();
  await p.locator('[data-replay-preparing]').waitFor({ state: 'detached' });
  // Software WebGL can spend more than one frame budget preparing shaders.
  await expect.poll(async () => Number(await slider(p).inputValue()), { timeout: 10000, message: 'cached replay failed to start' }).toBeGreaterThan(0);
  console.log('✓ cold loading waits, rigged start, deterministic impact seek, shot shortcut and cached reopen');
  await p.close();
  // No WebGL is a playable fallback, not an infinite preparing overlay.
  const fallback = await pageFor({ width: 390, height: 844 });
  await fallback.addInitScript(() => { const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...args) { return /webgl/i.test(type) ? null : original.call(this, type, ...args); }; });
  await fallback.goto(base + '/scripts/fixtures/replay-preview.html');
  await fallback.locator('[data-replay-renderer="svg"]').waitFor();
  await fallback.locator('[data-replay-preparing]').waitFor({ state: 'detached' });
  await fallback.waitForTimeout(500);
  assert.ok(Number(await slider(fallback).inputValue()) > 0, 'fallback timeline is frozen');
  await fallback.locator('[data-replay-impact]').click();
  assert.equal(await fallback.locator('[data-replay-renderer="svg"]').count(), 1);
  assert.ok(await fallback.locator('[data-rink-svg]').isVisible());
  await fallback.close();
  console.log('✓ phone WebGL failure falls back to a running, seekable 2D replay');
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
