// Run with: npx tsx scripts/calendar-events-test.ts
// League dates from the mod calendar: schedule.json `events` (pauses, All-Star, trade deadline, moratorium, custom)
// drive the generated calendar, the trade windows, the All-Star day and the news; careers without events keep the
// built-in formulas.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  buildSchedule,
  eventBreaks,
  parseCalendarEvents,
  parseScheduleFile,
  scheduleDateToDay,
  scheduleToFile,
  seasonEvents,
} from '../src/game/schedule';
import { DEFAULT_MOD_ID, listMods, loadMod } from '../src/game/mods';
import { createGameState, simulateDay, store } from '../src/game/state';
import { novemberTradeFreeze, tradeDeadline, tradeWindow } from '../src/game/ai';
import { allStarDay, allStarTargetDay } from '../src/game/medical';
import { parseRosterText } from '../src/game/roster';
import type { GameState } from '../src/types';

let passed = 0;
const ok = (name: string, fn: () => void | Promise<void>) =>
  Promise.resolve(fn()).then(() => {
    passed++;
    console.log('PASS', name);
  });

// fetch from public/ (what the static server does); `override` swaps the calendar file
let override: unknown;
(globalThis as any).fetch = async (url: string) => {
  const rel = String(url).replace(/^\.\//, '').split('?')[0];
  if (override !== undefined && rel.endsWith('schedule.json')) return { ok: true, status: 200, text: async () => JSON.stringify(override) };
  if (rel === 'mods/index.json') return { ok: true, status: 200, text: async () => JSON.stringify({ mods: [DEFAULT_MOD_ID] }) };
  const file = `public/${decodeURIComponent(rel)}`;
  if (!existsSync(file)) return { ok: false, status: 404, text: async () => 'Not found' };
  return { ok: true, status: 200, text: async () => readFileSync(file, 'utf8') };
};
const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const S = '2026/27';
const day = (iso: string, season = S) => scheduleDateToDay(iso, season);
const hlMod = async () => (await listMods()).find((m) => m.id === DEFAULT_MOD_ID)!;
const gamesOn = (s: Pick<GameState, 'schedule'>, a: number, b: number) => s.schedule.slice(a, b + 1).reduce((n, d) => n + d.length, 0);

async function main() {
  await ok('parse: types, defaults, the All-Star pause around its day, broken entries become warnings', () => {
    const { events, warnings } = parseCalendarEvents(
      {
        season: S,
        events: [
          { type: 'break', from: '2026-12-07', to: '2026-12-14', title: 'Кубок Первого канала' },
          { type: 'allstar', date: '2027-02-07' },
          { type: 'Дедлайн', date: '2027-01-25' },
          { type: 'freeze', from: '2026-11-02', to: '2026-11-08', note: 'окно сборных' },
          { type: 'custom', date: '2026-10-01', title: 'Открытие арены' },
          { type: 'party', date: '2026-10-01' },
          { type: 'break', from: '2026-12-10', to: '2026-12-01' },
          { type: 'break', from: '1 декабря' },
          { type: 'custom', date: '2026-08-01' },
          { type: 'custom' },
        ],
      },
      S
    );
    assert.equal(events!.length, 5);
    assert.deepEqual(events![0], { type: 'break', title: 'Кубок Первого канала', from: '2026-12-07', to: '2026-12-14', date: '2026-12-07' });
    assert.deepEqual(events![1], { type: 'allstar', title: 'Матч звёзд', from: '2027-02-06', to: '2027-02-08', date: '2027-02-07' });
    assert.equal(events![2].type, 'deadline');
    assert.equal(events![2].title, 'Дедлайн обменов');
    assert.equal(events![3].note, 'окно сборных');
    assert.equal(warnings.length, 5, warnings.join('\n'));
    assert.match(warnings.join('\n'), /неизвестный тип «party»/);
    assert.match(warnings.join('\n'), /раньше начала/);
    assert.match(warnings.join('\n'), /ГГГГ-ММ-ДД/);
    assert.match(warnings.join('\n'), /вне сезона/);
    assert.match(warnings.join('\n'), /нет даты/);
    // no `events` → the game's own dates; another season → dropped with a warning; an empty list → a season without events
    assert.equal(parseCalendarEvents({ games: [] }, S).events, undefined);
    assert.equal(parseCalendarEvents([], S).events, undefined);
    const other = parseCalendarEvents({ season: '2025/26', events: [{ type: 'allstar', date: '2026-02-07' }] }, S);
    assert.equal(other.events, undefined);
    assert.match(other.warnings[0], /2025\/26/);
    assert.deepEqual(parseCalendarEvents({ events: [] }, S).events, []);
  });

  await ok('«ХЛ» ships the KHL 2026/27 dates: no warnings, games generated around the pauses', async () => {
    override = undefined;
    const r = await loadMod(await hlMod());
    assert.deepEqual(r.warnings, []);
    assert.equal(r.schedule, undefined, 'only events in the file: the games are generated');
    assert.deepEqual(r.calendarEvents!.events.map((e) => e.type), ['break', 'break', 'deadline', 'allstar']);
    const s = createGameState(r, r.teams[0].id);
    assert.equal(s.calendarEventsSeason, S);
    assert.equal(gamesOn(s, day('2026-12-07'), day('2026-12-14')), 0, 'December pause');
    assert.equal(gamesOn(s, day('2026-12-31'), day('2027-01-02')), 0, 'New Year');
    assert.equal(gamesOn(s, day('2027-02-05'), day('2027-02-08')), 0, 'All-Star week');
    assert.ok(gamesOn(s, day('2026-11-02'), day('2026-11-08')) > 0, 'no November pause any more');
    for (const t of r.teams) assert.equal(s.schedule.flat().filter((g) => g.home === t.id || g.away === t.id).length, r.gamesPerTeam, t.id);
    assert.equal(tradeDeadline(s), day('2027-01-26'), 'trades close after 25 January');
    assert.equal(novemberTradeFreeze(s), null, 'a calendar with events but no moratorium has none');
    assert.equal(allStarDay(s, s.schedule.length), day('2027-02-07'));
    s.day = day('2027-01-25');
    assert.equal(tradeWindow(s).open, true);
    s.day = day('2027-01-26');
    assert.equal(tradeWindow(s).open, false);
    // the same events, on the same dates, in the next seasons
    const next = { ...s, league: { ...s.league, season: '2027/28' } };
    const ev = seasonEvents(next)!;
    assert.equal(ev[0].from, day('2027-12-07', '2027/28'));
    assert.equal(ev[3].day, day('2028-02-07', '2027/28'));
    const sch = buildSchedule(s.teamOrder.map((id) => s.teams[id]), 68, 1, '2027/28', eventBreaks(ev));
    assert.equal(gamesOn({ schedule: sch.days }, day('2027-12-07', '2027/28'), day('2027-12-14', '2027/28')), 0);
    assert.equal(gamesOn({ schedule: sch.days }, day('2028-02-05', '2027/28'), day('2028-02-08', '2027/28')), 0);
  });

  await ok('careers without events keep the built-in dates', () => {
    const plain = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
    const s = createGameState(plain, plain.teams[0].id);
    assert.equal(s.calendarEvents, undefined);
    assert.equal(seasonEvents(s), null);
    const reg = s.schedule.length;
    assert.equal(tradeDeadline(s), Math.floor(reg * 0.66));
    assert.ok(novemberTradeFreeze(s));
    assert.equal(allStarDay(s, reg), allStarTargetDay(reg));
  });

  await ok('29 February moves to 28 February in a common year', () => {
    const s = { calendarEvents: [{ type: 'custom' as const, title: 'X', from: '2028-02-29', to: '2028-02-29', date: '2028-02-29' }], calendarEventsSeason: '2027/28', league: { season: '2028/29' } } as GameState;
    assert.equal(seasonEvents(s)![0].day, day('2029-02-28', '2028/29'));
  });

  await ok('a full calendar with events: the games are the file, a game in a pause is a warning; moratorium and windows', async () => {
    const plain = parseRosterText(readFileSync('public/mods/HL_2627/roster.json', 'utf8'));
    const gen = buildSchedule(plain.teams, plain.gamesPerTeam, 1, S);
    const file = scheduleToFile(gen.days, S);
    const busy = file.games[200].date;
    override = {
      ...file,
      events: [
        { type: 'break', from: busy, to: busy, title: 'Лишняя пауза' },
        { type: 'freeze', from: '2026-11-02', to: '2026-11-08', title: 'Окно сборных', note: 'Обмены заморожены.' },
        { type: 'deadline', date: '2027-01-25' },
        { type: 'custom', date: '2026-10-01', title: 'День открытых дверей' },
      ],
    };
    try {
      const r = await loadMod(await hlMod());
      assert.ok(r.schedule, 'games from the file');
      assert.deepEqual(r.schedule!.days, parseScheduleFile(override, plain.teams.map((t) => t.id), S, 1).days);
      assert.match(r.warnings.join('\n'), /на паузу «Лишняя пауза».*назначено матчей/);
      const s = createGameState(r, r.teams[0].id);
      assert.deepEqual(novemberTradeFreeze(s), [day('2026-11-02'), day('2026-11-09')]);
      s.day = day('2026-11-05');
      const w = tradeWindow(s);
      assert.equal(w.open, false);
      assert.equal(w.windowTitle, 'Окно сборных');
      s.day = day('2026-11-09');
      assert.equal(tradeWindow(s).windowId, 'winter');
    } finally {
      override = undefined;
    }
  });

  await ok('news on the first day of a pause / event; the All-Star weekend is played on the event day', async () => {
    override = {
      season: S,
      events: [
        { type: 'custom', date: '2026-09-20', title: 'День открытых дверей', note: 'Клубы встречают болельщиков.' },
        { type: 'break', from: '2026-10-12', to: '2026-10-15', title: 'Октябрьская пауза' },
        { type: 'allstar', date: '2026-11-15' },
      ],
    };
    try {
      const r = await loadMod(await hlMod());
      const s = createGameState(r, r.teams[0].id);
      assert.equal(gamesOn(s, day('2026-10-12'), day('2026-10-15')), 0);
      store.set(s);
      const until = day('2026-11-15');
      while (store.get()!.day < until) {
        for (const g of store.get()!.schedule[store.get()!.day] ?? []) g.played = true; // skip the games: dates are tested here
        simulateDay(true);
      }
      const st = store.get()!;
      const news = st.news.map((n) => n.text).join('\n');
      assert.match(news, /Календарь ХЛ: День открытых дверей\. Клубы встречают болельщиков\./);
      assert.match(news, /Пауза в чемпионате ХЛ: Октябрьская пауза \(до 15 октября\)\./);
      assert.equal(news.match(/Октябрьская пауза/g)!.length, 1, 'announced once');
      assert.ok(st.allStar, 'All-Star weekend on the event day');
    } finally {
      override = undefined;
      store.set(null);
    }
  });

  console.log(`\n${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
