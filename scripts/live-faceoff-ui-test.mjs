// Actual LiveScene3D, 10 skaters + 2 goalies, all world-space bones after render.
// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/path/to/chromium node scripts/live-faceoff-ui-test.mjs
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
await mkdir('.cache/faceoff-fps', { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route('**/img.khl.ru/**', route => route.abort());
  const errors = []; page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.goto(new URL('/scripts/fixtures/live-faceoff-preview.html', process.env.BASE_URL ?? 'http://localhost:5173').href);
  await page.waitForFunction(() => window.liveFaceoffPreview && !window.liveFaceoffPreview.ticker.wait
    && window.liveFaceoffPreview.snapshot().length === 12, null, { timeout: 90000 }).catch(async e=>{console.log(await page.evaluate(()=>({state:window.liveFaceoffPreview?.snapshot().map(({bones,...p})=>p),ticker:window.liveFaceoffPreview?.ticker,html:document.body.innerText})));throw e;});
  const step = async t => {
    await page.evaluate(t => window.liveFaceoffPreview.step(t), t);
    await page.waitForFunction(t => window.liveFaceoffPreview.presented() >= t, t);
    return page.evaluate(() => window.liveFaceoffPreview.snapshot());
  };
  for (let i = 1; i <= 30; i++) await step(i / 10);
  const before = await step(3.1);
  let maxWorldChange = 0, maxWorldHandDrift = 0;
  for (let i = 32; i <= 44; i++) {
    const next = await step(i / 10);
    assert.equal(next.length, 12);
    for (const p of next) {
      const b = before.find(b => b.id === p.id);
      assert.ok(b && p.bones.length === b.bones.length);
      for (let j = 0; j < p.bones.length; j++) maxWorldChange = Math.max(maxWorldChange, Math.abs(p.bones[j] - b.bones[j]));
      for (let j = 0; j < p.points.length; j += 3) maxWorldHandDrift = Math.max(maxWorldHandDrift,
        Math.hypot(...p.points.slice(j, j + 3).map((v, k) => v - b.points[j + k])));
      assert.equal(p.solved, b.solved, 'settled player reran the pose/IK search');
      assert.ok(p.held > b.held, 'a player was not held, including goalies');
    }
  }
  assert.ok(maxWorldChange < 1e-9, `whole-line stopped jitter: ${maxWorldChange}`);
  await page.screenshot({ path: '.cache/faceoff-fps/live-waiting.jpg', fullPage: true });
  await page.evaluate(() => window.liveFaceoffPreview.drop());
  const released = await step(4.5);
  let maxReleaseSpeed = 0;
  for (const p of released) {
    const b = before.find(b => b.id === p.id);
    assert.ok(p.solved > b.solved, 'drop left a player frozen');
    for (let i = 0; i < p.points.length; i += 3) maxReleaseSpeed = Math.max(maxReleaseSpeed,
      Math.hypot(...p.points.slice(i, i + 3).map((v, j) => v - b.points[i + j])) / .1);
  }
  assert.ok(maxReleaseSpeed < 5.4, `drop snapped a held wrist: ${maxReleaseSpeed} m/s`);
  for (let i = 46; i <= 50; i++) await step(i / 10);
  await page.screenshot({ path: '.cache/faceoff-fps/live-dropped.jpg', fullPage: true });
  // A backwards seek must discard the hold and resolve the new pose.
  await page.evaluate(() => { window.liveFaceoffPreview.drop(false); window.liveFaceoffPreview.step(.2); });
  await page.waitForFunction(() => window.liveFaceoffPreview.presented() === .2);
  const sought = await page.evaluate(() => window.liveFaceoffPreview.snapshot());
  for (const p of sought) assert.ok(p.solved > released.find(b => b.id === p.id).solved);
  assert.deepEqual(errors, []);
  const result = { players: before.length, goalies: before.filter(p => p.goalie).length, maxWorldChange, maxWorldHandDrift, maxReleaseSpeed, errors };
  await writeFile('.cache/faceoff-fps/live-ui.json', JSON.stringify(result, null, 2));
  console.log('PASS live rendered faceoff: all players, world-space bones, no repeated pose search, drop and seek', result);
} finally { await browser.close(); }
