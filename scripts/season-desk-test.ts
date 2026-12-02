// npx tsx scripts/season-desk-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRosterText } from '../src/game/roster';
import { createGameState, migrateState, simulateDay, store } from '../src/game/state';
import { changeTeamFocus, coachingEffects, ensureCoachingState, stepTeamManagement } from '../src/game/coaching';
import { calcForwardChemistry, practiceLineup, unitChemKey, unitUnderstanding } from '../src/game/chemistry';
import { checkpointDecision, decisionReview, opponentBrief, prepareForOpponent } from '../src/game/seasonAssistant';
import { setTrainingWeek, TRAINING_WEEKS } from '../src/game/weeklyTraining';
import { trainingReadiness } from '../src/game/hockeyIQ';
import { PlayRink } from '../src/game/playRink';
import { buildSimTeam } from '../src/game/simTeam';
import { GameSim } from '../src/game/engine';
import type { Game, GameEvent, GameResult } from '../src/types';
const fresh = () => { const r = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8')); return createGameState(r, r.teams[0].id); };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
{
  const s = fresh(), t = s.teams[s.userTeamId], ids = t.lineup.F[0], key = unitChemKey(ids)!;
  const before = calcForwardChemistry(ids, s.players, t.chemGP).score;
  for (let i = 0; i < 20; i++) practiceLineup(t, s.players);
  assert.equal(t.chemPractice?.[key], 12); assert.equal(t.chemGP?.[key] ?? 0, 0);
  const chem = calcForwardChemistry(ids, s.players, t.chemGP, t.chemPractice);
  assert.ok(chem.score >= before && chem.score <= 5); assert.equal(chem.gamesTogether, 0); assert.match(chem.summary, /тренировок/);
  assert.equal(unitUnderstanding(ids as string[], {}, t.chemPractice), .5);
  assert.equal(unitUnderstanding(ids as string[], { [key]: 12 }, {}), 1);
  assert.equal(unitUnderstanding([ids[0]!, ids[0]!], { [key]: 99 }), 0);
  const changed = [t.lineup.F[1][0]!, ids[1]!, ids[2]!];
  assert.equal(unitUnderstanding(changed, t.chemGP, t.chemPractice), 0, 'old unit must not grant new partners familiarity');
  const rink = new PlayRink({ home: t, away: s.teams[s.teamOrder[1]], players: s.players, lineups: [t.lineup, s.teams[s.teamOrder[1]].lineup], userSide: null, kind: 'reg', seed: 71 });
  t.management!.load = 100;
  const tiredRink = new PlayRink({ home: t, away: s.teams[s.teamOrder[1]], players: s.players, lineups: [t.lineup, s.teams[s.teamOrder[1]].lineup], userSide: null, kind: 'reg', seed: 71 }) as any;
  assert.equal(tiredRink.skaters(0, false)[0].energy, .88);
  assert.equal(trainingReadiness(20), 1); assert.equal(trainingReadiness(NaN), 1);
  for (let i = 0; i < 10; i++) tiredRink.advance(1 / 60);
  assert.ok(tiredRink.skaters(0, false).every((p: any) => p.energy <= .88));
  t.management!.load = 20;
  const k = rink as any, [a, b] = k.skaters(0, false).filter((p: any) => !p.kindD);
  Object.assign(a, { x: 20, y: 15, fa: 0, manual: false, energy: 1 }); Object.assign(b, { x: 30, y: 15, vx: 0, vy: 0 }); k.gauss = () => 1;
  const launch = () => { Object.assign(k.puck, { carrier: a, x: 20, y: 15, dead: false }); k.passTo(a, b, false); return Math.abs(Math.atan2(k.puck.vy, k.puck.vx)); };
  t.chemPractice = {}; t.chemGP = {}; const cold = launch();
  const deployed = k.skaters(0, false).filter((p: any) => !p.kindD).map((p: any) => p.id);
  t.chemGP[unitChemKey(deployed)!] = 12; const familiar = launch();
  assert.ok(familiar < cold && familiar >= cold * .89, 'actual pass receives a bounded communication benefit');
  practiceLineup(t, s.players);
  const simTeam = buildSimTeam(s, t.id, t.lineup); assert.deepEqual(simTeam.chemPractice, t.chemPractice);
  const sim = new GameSim(simTeam, buildSimTeam(s, s.teamOrder[1], s.teams[s.teamOrder[1]].lineup), s.players) as any;
  const bonus = sim.lineChemBonus(0, 0); t.chemGP = {}; simTeam.chemGP = {}; simTeam.chemPractice = {};
  assert.ok(bonus >= sim.lineChemBonus(0, 0));
  console.log('✓ chemistry: separate practice, bounds, new-partner reset, actual pass and engine integration');
}
{
  const s = fresh(), t = s.teams[s.userTeamId]; t.management!.load = 70;
  const young = s.players[t.players.find(id => s.players[id].position !== 'G')!]; young.age = 20; delete young.injury;
  const adult = s.players[t.players.find(id => s.players[id].age > 23 && id !== young.id)!]; adult.age = 29;
  const xp = young.trainingXp ?? 0, adultXp = adult.trainingXp ?? 0, budget = t.budget;
  assert.equal(setTrainingWeek(s, TRAINING_WEEKS[3].days), null);
  assert.equal(young.trainingXp ?? 0, xp); assert.equal(t.budget, budget, 'selecting a plan has no immediate reward or cost');
  const batch = clone(s);
  stepTeamManagement(s, 0); assert.equal(t.management!.load, 70);
  for (let i = 0; i < 7; i++) stepTeamManagement(s, 1);
  stepTeamManagement(batch, 7);
  assert.equal(young.trainingXp, xp + 6); assert.equal(adult.trainingXp ?? 0, adultXp);
  assert.equal(t.management!.load, 48); assert.equal(t.weeklyTraining!.cursor, 0);
  assert.equal(t.management!.focusDays, batch.teams[t.id].management!.focusDays);
  assert.equal(t.management!.load, batch.teams[t.id].management!.load);
  assert.equal(young.trainingXp, batch.players[young.id].trainingXp);
  assert.ok(t.budget < budget, 'existing staff salary still charged');
  const prior = JSON.stringify(t.weeklyTraining);
  assert.ok(setTrainingWeek(s, ['skills'])); assert.equal(JSON.stringify(t.weeklyTraining), prior);
  assert.equal(changeTeamFocus(s, 'special'), null); assert.equal(t.weeklyTraining, undefined);
  stepTeamManagement(s, 3); assert.equal(t.management!.focusDays, 3); assert.ok(coachingEffects(t, s.players).special > 0);
  const rest = clone(s), hard = clone(s); rest.teams[t.id].management!.load = hard.teams[t.id].management!.load = 90;
  changeTeamFocus(rest, 'recovery'); changeTeamFocus(hard, 'chemistry');
  stepTeamManagement(rest, 3); stepTeamManagement(hard, 3);
  assert.equal(hard.teams[t.id].management!.load - rest.teams[t.id].management!.load, 27);
  assert.ok(coachingEffects(rest.teams[t.id], rest.players).defense > coachingEffects(hard.teams[t.id], hard.players).defense, 'overload has a real match-rating cost');
  const saved = migrateState(clone(s))!; assert.ok(saved); assert.equal(saved.teams[t.id].management!.focus, 'special');
  (saved.teams[t.id] as any).weeklyTraining = { days: ['bad'], cursor: 99 }; saved.teams[t.id].chemPractice = { bad: NaN, ok: 999 };
  ensureCoachingState(saved); assert.equal(saved.teams[t.id].weeklyTraining, undefined); assert.deepEqual(saved.teams[t.id].chemPractice, { ok: 12 });
  console.log('✓ calendar: seven-day repeat, batched days, no click farming, U23 only, recovery tradeoff, manual override and migration');
}
{
  const s = fresh(), t = s.teams[s.userTeamId], opponent = s.teamOrder[1]; s.schedule = []; s.day = 0;
  const ice: NonNullable<GameEvent['ice']> = [[...t.lineup.F[0], ...t.lineup.D[0]], [...s.teams[opponent].lineup.F[0], ...s.teams[opponent].lineup.D[0]]];
  const add = (id: number, played: boolean, against: boolean, xg: number) => {
    const home = id % 2 ? opponent : t.id, away = id % 2 ? t.id : opponent;
    const events = Array.from({ length: 12 }, (_, n): GameEvent => ({ type: n === 0 ? 'miss' : 'shot', strength: 'EV', period: 1, sec: n, time: '01:00', text: 'shot', team: against ? opponent : t.id, player: against ? s.teams[opponent].lineup.F[0][0]! : t.lineup.F[0][0]!, xg, zone: 'slot', ice: home === t.id ? ice : [ice[1], ice[0]], systems: [{ forecheck: 'aggressive', style: 'shoot' }, { forecheck: 'aggressive', style: 'shoot' }] }));
    const game: Game = { id, day: id, kind: 'regular', seriesId: null, home, away, played, result: played ? { home, away, events } as GameResult : null }; s.schedule.push([game]); return game;
  };
  for (let i = 1; i <= 3; i++) add(i, true, true, .1);
  const upcoming = add(4, false, false, .1), money = t.budget;
  const brief = opponentBrief(s, opponent); assert.equal(brief.games, 3); assert.equal(brief.plan, 'safe'); assert.equal(brief.slot, 36); assert.equal(brief.threats.length, 1);
  assert.equal(prepareForOpponent(s, upcoming.id, 'safe'), null); assert.equal(t.tactics!.forecheck, 'trap'); assert.equal(t.budget, money);
  assert.ok(prepareForOpponent(s, 1, 'pressure')); assert.ok(prepareForOpponent(s, 123456, 'pressure'));
  checkpointDecision(s, 'Тест смены состава'); const decision = t.decisionLog!.at(-1)!; const storedId = decision.units[0][0];
  t.lineup.F[0] = [...t.lineup.F[0]].reverse(); assert.equal(decision.units[0][0], storedId);
  assert.equal(decisionReview(s)!.ready, false);
  for (let i = 5; i <= 7; i++) add(i, true, false, .2);
  const review = decisionReview(s)!; assert.equal(review.ready, true); assert.equal(review.before.games, 3); assert.equal(review.after.games, 3); assert.ok(review.delta! > 0);
  assert.equal(review.before.xf, 0); assert.ok(Math.abs(review.before.xa - 3.6) < 1e-8); assert.ok(Math.abs(review.after.xf - 7.2) < 1e-8);
  const before = JSON.stringify(s); decisionReview(s); opponentBrief(s, opponent); assert.equal(JSON.stringify(s), before);
  assert.ok(review.units[0].after.samples > 0, 'away/home on-ice mapping preserved');
  for (const g of s.schedule.flat()) if (g.result) g.result.events = g.result.events.map(e => ({ ...e, xg: undefined, systems: undefined, ice: undefined, zone: undefined }));
  assert.equal(opponentBrief(s, opponent).plan, 'balance'); assert.equal(decisionReview(s)!.ready, false);
  s.league.season = '2099/00'; assert.equal(decisionReview(s), null, 'old-season checkpoints do not leak into next season');
  console.log('✓ evidence: home/away, real plans, snapshot isolation, before/after coverage, no mutation, missing data and season boundaries');
}

{
  const s = fresh(), t = s.teams[s.userTeamId];
  setTrainingWeek(s, Array(7).fill('chemistry'));
  store.set(s);
  try {
    simulateDay(true);
    assert.equal(store.get()!.day, 1);
    assert.equal(t.weeklyTraining!.cursor, 1);
    assert.equal(t.trainingReport!.chemistrySessions, 1);
    assert.ok(Object.values(t.chemPractice ?? {}).every(n => n === 1));
  } finally { store.set(null); }
  console.log('✓ real calendar integration: simulateDay advances the cycle and practice exactly once');
}
