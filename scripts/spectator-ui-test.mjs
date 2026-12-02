import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { serveTestMod } from './testMod.mjs';
const browser = serveTestMod(await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] }));
const errors = [];
try {
  for (const width of [1280, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 500, isMobile: width < 500 });
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { sessionStorage.setItem('khl.start', 'menu'); localStorage.setItem('khl.settings', JSON.stringify({ autoReplay: 'off', matchView: '2d', playPeriod: 3, playTouch: 'on', sound: false })); });
    await p.goto(process.env.BASE_URL ?? 'http://localhost:5173');
    await p.locator('[data-menu-item="play"]').click(); await p.locator('[data-menu-item="friendly"]').click();
    await p.locator('[data-quick-spectator="true"]').click();
    assert.equal(await p.locator('[data-quick-spectator="true"]').getAttribute('aria-pressed'), 'true');
    await p.locator('[data-online-team]').first().waitFor(); await p.locator('[data-online-team]').nth(2).click();
    await p.locator('[data-quick-picker="theirs"]').waitFor(); await p.locator('[data-online-team]').nth(5).click();
    await p.screenshot({ path: `.cache/spectator-setup-${width}.png` });
    await p.locator('[data-quick-start]').click(); await p.locator('[data-spectator-intro]').waitFor();
    assert.equal(await p.locator('[data-play-controls]').count(), 0);
    await p.locator('[data-play-start]').click(); await p.locator('[data-spectator-badge]').waitFor();
    await p.waitForFunction(() => window.__playRink?.()?.tau > .5);
    assert.equal(await p.evaluate(() => window.__playRink().opts.userSide), null);
    assert.equal(await p.evaluate(() => window.__playRink().hud().ctl), null);
    assert.equal(await p.locator('[data-play-touch], [data-play-change], [data-play-pull], [data-play-timeout]').count(), 0);
    await p.keyboard.down('KeyW'); await p.keyboard.press('Space'); await p.waitForTimeout(400); await p.keyboard.up('KeyW');
    assert.equal(await p.evaluate(() => window.__playRink().frameAt(window.__playRink().tau).skaters.some(s => s.ctrl)), false);
    await p.locator('[data-play-pause]').click();
    await p.locator('[data-play-resume]').waitFor();
    const tau = await p.evaluate(() => window.__playRink().tau); await p.waitForTimeout(250);
    assert.equal(await p.evaluate(() => window.__playRink().tau), tau);
    await p.locator('[data-play-resume]').click();
    await p.evaluate(() => window.__playRink().runToEnd());
    await p.locator('[data-play-next]').waitFor();
    await p.locator('[data-play-next]').click();
    await p.waitForFunction(() => window.__playRink?.()?.tau > .1);
    assert.equal(await p.evaluate(() => window.__playRink().opts.userSide), null, 'new period acquired a human seat');
    await p.locator('[data-play-pause]').click(); await p.locator('[data-play-simrest]').click();
    await p.locator('[data-play-final]').waitFor({ timeout: 30000 });
    await p.locator('[data-play-again]').click(); await p.locator('[data-spectator-intro]').waitFor();
    await p.locator('[data-play-quit]').click(); await p.locator('[data-quick-control]').waitFor();
    await p.locator('[data-quick-spectator="false"]').click(); await p.locator('[data-quick-start]').click();
    await p.locator('[data-play-controls]').waitFor();
    assert.equal(await p.locator('[data-spectator-intro]').count(), 0);
    await p.close();
    console.log(`✓ ${width}: exhibition setup, two AI seats, no player/bench/touch input, pause/resume, next period, finish/rematch and return to human mode`);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
