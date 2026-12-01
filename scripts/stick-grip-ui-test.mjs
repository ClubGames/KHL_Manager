// Start Vite; CHROMIUM_PATH=/path/to/chromium node scripts/stick-grip-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox','--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(new URL('/scripts/fixtures/stick-grip-preview.html', process.env.BASE_URL ?? 'http://localhost:5173').href);
  await page.waitForFunction(() => !!window.stickGripPreview);
  await page.evaluate(() => window.stickGripPreview.manual(true));
  assert.equal(await page.locator('main article').count(), 6);
  for (const hand of ['R','L']) {
    await page.selectOption('#hand',hand);
    const values = await page.evaluate(() => {
      const p=window.stickGripPreview;
      for(let i=0;i<=210;i++)p.stepTo(i/60);
      p.poseAt(3.5);
      return p.cards.map(c=>({ mode:c.mode, text:c.measure.textContent, gap:c.figure.fitGap, state:c.figure.gripContacts[c.figure.lowSd]?.state, finite:c.figure.root.position.toArray().every(Number.isFinite) }));
    });
    assert.ok(values.every(v=>v.finite && !/NaN|Infinity/.test(v.text)), JSON.stringify(values));
    assert.equal(values.find(v=>v.mode==='oneHanded').state,'free',`${hand}: intentional release state`);
    const free=values.find(v=>v.mode==='oneHanded').text.match(/зазор верх\/низ ([\d.]+)\/([\d.]+)/);
    assert.ok(Number(free[1])<1 && Number(free[2])>15, `${hand}: free hand not fully released: ${free}`);
    for(const view of ['front','side','top','gloves'])await page.selectOption('#view',view);
    await page.check('#axes'); await page.uncheck('#axes');
    await page.locator('#time').fill('1.48'); await page.locator('#time').dispatchEvent('input');
  }
  assert.deepEqual(errors,[]);
  console.log('✓ six simultaneous grip poses, both hands, full release/recovery, front/side/top/glove close-up, release state, axes and scrubbing without browser errors');
} finally { await browser.close(); }
