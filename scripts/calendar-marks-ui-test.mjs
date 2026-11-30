// The league's calendar (the mod's schedule.json `events`) marked on the season grid: every date on each of its days —
// the pauses, the All-Star week, the trade deadline — alongside the game's own trade milestones (the mod's deadline in
// place of the built-in one, not both), the whole title readable (wrapped, not cut to «НЕДЕЛЯ …»), the grey caption not
// repeating a mark; on a phone (no room for the marks) a dot for each under the date.
// Start Vite first. Optional deps: npm install --no-save --package-lock=false @playwright/test
// BASE_URL=http://localhost:5173 CHROMIUM_PATH=/path/to/chromium node scripts/calendar-marks-ui-test.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { START_IN_CAREER } from './testMod.mjs';

const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
let pass = 0;
const test = async (name, fn) => { await fn(); pass++; console.log('✓', name); };

/** A new career in the default mod, on the calendar page. */
async function open(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(START_IN_CAREER);
  await page.goto(process.env.BASE_URL ?? 'http://localhost:5173');
  const team = page.locator('[data-team-card]').first();
  await team.waitFor({ timeout: 60000 });
  await team.click();
  await page.getByRole('button', { name: 'Начать карьеру', exact: true }).click();
  await page.locator('[data-nav-view]').first().waitFor({ state: 'attached', timeout: 30000 });
  if (width < 640) {
    await page.getByRole('button', { name: 'Ещё' }).last().click();
    await page.getByRole('button', { name: 'Календарь', exact: true }).last().click();
  } else await page.locator('[data-nav-view="schedule"]:visible').first().click();
  await page.locator('[data-calendar-event]').first().waitFor({ timeout: 30000 });
  return { page, errors };
}
/** The month of the n-th league date shown in the grid; the marks in it per day: [day of the month, title, type, clipped]. */
async function month(page, n) {
  await page.locator('[data-calendar-event]').nth(n).click();
  await page.waitForTimeout(300);
  return page.locator('[data-calendar-day]').evaluateAll((cells) => cells.map((c) => ({
    dom: parseInt(c.innerText, 10),
    marks: [...c.querySelectorAll('[data-calendar-mark]')].filter((m) => m.getClientRects().length).map((m) => ({ title: m.textContent, type: m.dataset.calendarMark, clipped: m.scrollHeight > m.clientHeight + 1 || m.scrollWidth > m.clientWidth + 1 })),
    dots: c.querySelectorAll('[data-calendar-dots] span').length,
    text: c.innerText,
  })));
}

try {
  const { page, errors } = await open(1280, 900);
  const evs = await page.locator('[data-calendar-event]').allInnerTexts();
  assert.ok(evs.length >= 4, `the league's dates listed: ${evs.join(' | ')}`);
  const dec = await month(page, 0), jan = await month(page, 2), feb = await month(page, 3);
  const on = (cells, title) => cells.filter((c) => c.marks.some((m) => m.title === title)).map((c) => c.dom);

  await test('every league date is marked on each of its days: the December pause, the New Year one, the All-Star week', () => {
    assert.deepEqual(on(dec, 'Турнир сборных'), [7, 8, 9, 10, 11, 12, 13, 14]);
    assert.deepEqual(on(dec, 'Новогодняя пауза'), [31]);
    assert.deepEqual(on(jan, 'Новогодняя пауза'), [1, 2]);
    assert.deepEqual(on(feb, 'Неделя звёзд'), [5, 6, 7, 8]);
  });
  await test('the trade deadline: the league\'s own mark on its day, not the built-in one beside it', () => {
    assert.deepEqual(on(jan, 'Дедлайн обменов'), [25]);
    const d25 = jan.find((c) => c.dom === 25);
    assert.ok(!/ДЕДЛАЙН (ХЛ|КХЛ)/i.test(d25.text.replace(/Дедлайн обменов/i, '')), `one deadline mark: ${d25.text}`);
  });
  await test('the whole title readable (wrapped, not cut off), and no grey caption repeating it', () => {
    for (const c of [...dec, ...jan, ...feb]) for (const m of c.marks) {
      assert.ok(!m.clipped, `${c.dom}: «${m.title}» cut off`);
      assert.equal(c.text.toLowerCase().split(m.title.toLowerCase()).length - 1, 1, `${c.dom}: «${m.title}» written twice`);
    }
  });
  await test('no page errors', () => assert.deepEqual(errors, []));
  await page.close();

  const phone = await open(390, 844);
  const pDec = await month(phone.page, 0), pFeb = await month(phone.page, 3);
  await test('on a phone: a dot for each league date under the day\'s number (the marks themselves hidden)', () => {
    assert.deepEqual(pDec.filter((c) => c.dots > 0).map((c) => c.dom), [7, 8, 9, 10, 11, 12, 13, 14, 31]);
    assert.deepEqual(pFeb.filter((c) => c.dots > 0).map((c) => c.dom), [5, 6, 7, 8]);
    assert.ok([...pDec, ...pFeb].every((c) => c.marks.length === 0), 'marks hidden on a phone');
  });
  await test('no page errors on a phone', () => assert.deepEqual(phone.errors, []));
} finally {
  await browser.close();
}
console.log(`\n${pass} calendar mark tests passed`);
