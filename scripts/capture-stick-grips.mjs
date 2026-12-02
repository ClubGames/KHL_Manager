// Vite + Playwright required (same optional setup as stick-grip-ui-test).
// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/path/to/chromium \
//   node scripts/capture-stick-grips.mjs .cache/grip-captures [--phases]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
const output = process.argv[2] ?? '.cache/grip-captures';
const phases = process.argv.includes('--phases');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1570 } });
  const errors = [], captures = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(new URL('/scripts/fixtures/stick-grip-preview.html', process.env.BASE_URL ?? 'http://localhost:5173').href);
  await page.waitForFunction(() => window.stickGripPreview?.cards.every(c => !!c.figure));
  await page.evaluate(() => window.stickGripPreview.manual(true));
  await page.check('#puck');
  for (const moving of phases ? [false] : [false, true]) {
    await page.locator('#moving').setChecked(moving);
    for (const hand of ['R', 'L']) {
      await page.selectOption('#hand', hand);
      for (const time of phases ? [1.5, 1.6, 1.82, 2.7] : [1.1]) {
        for (const view of phases ? ['front', 'side', 'top', 'threeQuarter', 'gloves'] : ['front', 'side', 'top', 'threeQuarter']) {
          await page.evaluate(({ time, view }) => {
            window.stickGripPreview.seek(time);
            window.stickGripPreview.setView(view);
          }, { time, view });
          const file = `${hand}-${phases ? time : moving ? 'moving' : 'still'}-${view}.jpg`;
          await page.screenshot({ path: join(output, file), fullPage: true, quality: 85 });
          captures.push({ file, hand, moving, time, view });
        }
      }
    }
  }
  assert.deepEqual(errors, [], 'rendering raised browser errors');
  await writeFile(join(output, 'manifest.json'), JSON.stringify({ viewport: { width: 1500, height: 1570 }, puckReach: true, faceoffTechnique: 'forehand', captures, errors }, null, 2));
  console.log(`${captures.length} actual WebGL captures saved in ${output}`);
} finally { await browser.close(); }
