// The goalie's plays on the playable rink (playRink.ts) and the trapezoid behind the net (KHL since 2019/20):
// out of his net for a puck behind it (inside the trapezoid only) — stopped on his stick, then left for a defenceman,
// passed up the side or rimmed out, and back to the crease; never for a puck outside the trapezoid; a minor for delay
// of game if he plays it there (served by a skater: the goalie stays in his net); the jump out at a loose puck
// (lying on it in his crease, knocking it away outside it); the freezes — caught in the glove, covered (the glove
// reaching out), pressed to his chest, lying on it — and the moves the 3D figure acts them out by.
// Run: npx tsx scripts/goalie-play-test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRosterText } from '../src/game/roster';
import { NO_PAD, PlayRink } from '../src/game/playRink';
import { RINK, inTrapezoid } from '../src/game/rinkGeometry';
import type { Team } from '../src/types';

const r = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const P = r.players, teams = r.teams;
let pass = 0;
const test = (name: string, fn: () => void) => { const t = Date.now(); fn(); pass++; console.log('✓', name, `(${((Date.now() - t) / 1000).toFixed(1)} s)`); };
/* eslint-disable @typescript-eslint/no-explicit-any */
const pair = (g: number): [Team, Team] => { const H = teams[g % teams.length]; let A = teams[(g * 5 + 3) % teams.length]; if (A.id === H.id) A = teams[(g + 1) % teams.length]; return [H, A]; };
const make = (g: number) => { const [H, A] = pair(g); return new PlayRink({ home: H, away: A, players: P, lineups: [H.lineup, A.lineup], userSide: null, kind: 'reg', periodMinutes: 20, seed: 4000 + g }) as any; };
function toPlay(k: any) { for (let i = 0; i < 600 && k.mode !== 'play'; i++) k.advance(1 / 60); for (let i = 0; i < 20; i++) k.advance(1 / 60); }
/** Everybody but the goalies parked far up the ice, standing still (the AI skates them back from there). */
function park(k: any, x0: [number, number] = [40, 48]) {
  for (const a of k.onIce()) if (!a.goalie) { a.x = x0[a.side] + (a.id.length % 5); a.y = 4 + (a.id.charCodeAt(a.id.length - 1) % 22); a.vx = 0; a.vy = 0; a.act = null; a.stun = 0; }
}
const GL = RINK.goalLine, MID = RINK.width / 2;
/** A loose puck put down (the rink's own frame: the home goal line at x = 4). */
function puckAt(k: any, x: number, y: number, vx = 0, vy = 0) {
  const p = k.puck; p.carrier = null; p.shot = null; p.dead = false; p.passTo = null; p.passBy = null; p.icing = null; p.inNet = null;
  p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.h = 0; p.vh = 0; p.noTouch = null; p.leg++;
}
const home = (k: any) => k.goalieOf(0);
const moves = (k: any, id: string) => new Set(k.frames.slice(-400).map((f: any) => f.sk.find((s: any) => s.id === id)?.mv).filter(Boolean));

test('the trapezoid: 2.44 m outside each post on the goal line, 3.35 m at the end boards — and it is on the ice', () => {
  const T = RINK.trapezoid;
  assert.ok(Math.abs(T.atGoalLine * 2 - 6.71) < 0.01 && Math.abs(T.atBoards * 2 - 8.53) < 0.01, `widths ${T.atGoalLine * 2} / ${T.atBoards * 2}`);
  assert.ok(inTrapezoid(0.1, 3.3) && !inTrapezoid(0.1, 3.45), 'at the goal line');
  assert.ok(inTrapezoid(GL - 0.1, 4.2) && !inTrapezoid(GL - 0.1, 4.4), 'at the end boards');
  assert.ok(inTrapezoid(-3, 12), 'in front of the goal line anywhere');
  // drawn on both the 2D rink and the 3D ice
  assert.match(readFileSync('src/components/RinkView.tsx', 'utf8'), /data-rink-trapezoid/);
  assert.match(readFileSync('src/components/replayArena.ts', 'utf8'), /RINK\.trapezoid/);
});

test('a puck behind his net, the forecheckers far: out to stop it inside the trapezoid, plays it on, back to his crease', () => {
  let done = 0;
  for (const [x, y, vx, vy] of [[2.4, 16.8, -1.5, 0.4], [1.6, 13, 0, -0.8], [3.2, 18.5, -2.5, 0], [2.0, 14.2, -0.5, 0.3]] as const) {
    const k = make(1 + done); toPlay(k); k.mode = 'play'; park(k);
    const g = home(k); g.x = GL + 0.5; g.y = MID; g.vx = 0; g.vy = 0;
    puckAt(k, x, y, vx, vy);
    const seen = new Set<string>(); let stopAt: { x: number; y: number } | null = null, playedAt = -1;
    for (let i = 0; i < 60 * 7; i++) {
      k.advance(1 / 60);
      if (g.gk) seen.add(g.gk.k);
      if (g.gk?.k === 'have' && !stopAt) stopAt = { x: k.puck.x, y: k.puck.y };
      if (stopAt && !g.gk && playedAt < 0) playedAt = k.tau;
    }
    assert.ok(seen.has("fetch") && seen.has("have"), `case ${done}: out to it and stopped it (${[...seen]}) g ${g.x.toFixed(1)},${g.y.toFixed(1)} p ${k.puck.x.toFixed(1)},${k.puck.y.toFixed(1)} ${k.puck.carrier?.id}`);
    assert.ok(stopAt && stopAt.x < GL && inTrapezoid(GL - stopAt.x, stopAt.y - MID), `stopped behind the goal line in the trapezoid (${stopAt?.x.toFixed(1)}, ${stopAt?.y.toFixed(1)})`);
    assert.ok(playedAt > 0, 'and played it on');
    const text = k.plays.map((p: any) => p.text).join(' | ');
    assert.match(text, /выходит из ворот за шайбой/); assert.match(text, /останавливает шайбу за воротами/);
    assert.match(text, /оставляет шайбу|отдаёт шайбу|выбрасывает шайбу/);
    assert.ok(Math.hypot(g.x - (GL + 0.6), g.y - MID) < 1.6, `back in his crease (${g.x.toFixed(1)}, ${g.y.toFixed(1)})`);
    assert.equal(k.pending.length, 0, 'no penalty');
    assert.ok(moves(k, g.id).has('gplay'), 'the 3D figure: the stick on the puck');
    done++;
  }
});

test('a puck behind the net outside the trapezoid, or a forechecker close to it: he stays in his net', () => {
  for (const [x, y] of [[1.4, 21.5], [2.2, 7.8], [0.8, 23]] as const) {
    const k = make(9); toPlay(k); k.mode = 'play'; park(k);
    const g = home(k); g.x = GL + 0.5; g.y = MID;
    puckAt(k, x, y);
    for (let i = 0; i < 60 * 3; i++) { k.advance(1 / 60); assert.ok(g.gk?.k !== 'fetch' && g.gk?.k !== 'have', `stays for a puck at (${x}, ${y})`); }
  }
  // an opponent a stride from it: no race he can win
  const k = make(10); toPlay(k); k.mode = 'play'; park(k);
  const g = home(k), o = k.skaters(1, false)[0]; g.x = GL + 0.5; g.y = MID;
  puckAt(k, 2.4, 16.5); o.x = 3.6; o.y = 18.5;
  for (let i = 0; i < 30; i++) { k.advance(1 / 60); assert.ok(g.gk?.k !== 'fetch', 'not into a forechecker'); }
});

test('playing it outside the trapezoid: a delayed minor for delay of game — served by a skater, the goalie stays in', () => {
  const k = make(12); toPlay(k); k.mode = 'play'; park(k);
  const g = home(k); g.x = 2; g.y = 22.5;
  puckAt(k, 2.2, 23.1);
  k.goalieGather(g);
  const pen = k.pending.find((q: any) => q.player === g);
  assert.ok(pen && /задержка игры/.test(pen.reason), `the call (${pen?.reason})`);
  assert.match(k.plays.map((p: any) => p.text).join(' | '), /Отложенный штраф: .* задержка игры/);
  k.assess(pen);
  const out = k.drain().find((o: any) => o.type === 'penalty');
  assert.equal(out?.player, g.id, 'the penalty is the goalie\'s');
  assert.equal(g.on, 'ice', 'the goalie stays on the ice');
  const sits = [...k.agents.values()].filter((a: any) => a.on === 'box' || a.boxGo);
  assert.equal(sits.length, 1); assert.ok(!sits[0].goalie && sits[0].side === 0, 'a skater of his team serves it');
  assert.match(k.plays.map((p: any) => p.text).join(' | '), new RegExp(`Удаление: ${g.name} .*отбывает`));
  // inside it: nothing
  const k2 = make(12); toPlay(k2); k2.mode = 'play'; park(k2);
  const g2 = home(k2); g2.x = 2.2; g2.y = 16; puckAt(k2, 2.0, 16.8); k2.goalieGather(g2);
  assert.equal(k2.pending.length, 0, 'inside the trapezoid: no call');
});

test('a legal stop at the trapezoid edge stays legal when put on the stick', () => {
  const k = make(12); toPlay(k); k.mode = 'play'; park(k);
  const g = home(k); g.x = 2; g.y = 18.4;
  puckAt(k, 2, 18.8);
  k.goalieGather(g);
  assert.ok(inTrapezoid(GL - k.puck.x, k.puck.y - MID), 'cosmetic stop moved the puck outside the legal area');
  k.goaliePlays(g, 99);
  assert.equal(k.pending.length, 0, 'AI turned a legal stop into its own delay penalty');
});

test('a loose puck out of his crease, an attacker coming: he jumps out — lies on it in the crease, knocks it away out of it', () => {
  const outcomes: string[] = [];
  for (const [px, att] of [[5.6, 8.6], [5.8, 9.0], [7.0, 10.2], [7.2, 10.5], [6.2, 9.4], [6.9, 9.9]] as const) {
    const k = make(20 + outcomes.length); toPlay(k); k.mode = 'play'; park(k);
    const g = home(k); g.x = GL + 0.6; g.y = MID; g.vx = 0; g.vy = 0;
    const o = k.skaters(1, false)[0]; o.x = att; o.y = MID + 0.4; o.vx = -2; o.vy = 0;
    puckAt(k, px, MID + 0.2);
    let jumped = false, max = 0, outcome = 'none';
    for (let i = 0; i < 60 * 3.5; i++) {
      k.advance(1 / 60);
      if (g.gk?.k === 'jump') jumped = true;
      max = Math.max(max, Math.hypot(g.x - GL, g.y - MID));
      if (k.held?.g === g && k.held.kind === 'lie') outcome = 'lie';
      if (outcome === 'none' && /в прыжке выбивает/.test(k.plays.map((p: any) => p.text).join(' '))) outcome = 'clear';
      if (k.mode !== 'play') break;
    }
    if (!jumped) { outcomes.push('no jump'); continue; }
    outcomes.push(outcome);
    const mv = moves(k, g.id);
    assert.ok(mv.has('gjump'), 'the 3D figure: the jump');
    if (outcome === 'clear') { assert.ok(mv.has('gdown'), 'down after it'); assert.ok(px > 6.5, 'knocked away only out of his crease'); }
    if (outcome === 'lie') assert.ok(px < 6.5, 'lies on it only in his crease');
  }
  console.log(`   ${outcomes.join(', ')}`);
  assert.ok(outcomes.filter(x => x === 'lie').length >= 2 && outcomes.filter(x => x === 'clear').length >= 2, 'both kinds');
});

test('the freezes: the glove, covered, pressed to his chest, lying on it — each with its pose for the 3D figure', () => {
  const kinds: Record<string, number> = {};
  for (let t = 0; t < 120; t++) {
    const k = make(40 + t); toPlay(k); k.mode = 'play'; park(k);
    const g = home(k); g.x = GL + 0.7; g.y = MID; g.fa = 0;
    const c = k.skaters(1, false)[0]; c.x = 12; c.y = MID; c.fa = Math.PI;
    k.puck.carrier = c; k.puck.x = 11.3; k.puck.y = MID; k.puck.dead = false; k.puck.shot = null;
    k.shoot(c, 0.7, 0, { x: -1, y: 0 }, 'wrist');
    const shot = k.puck.shot; if (!shot) continue;
    shot.outcome = 'save';
    k.puck.x = g.x + 0.3; k.puck.y = g.y + ((t % 7) - 3) * 0.12; k.puck.h = (t % 9) * 0.16;
    k.save(g, shot);
    if (k.held) kinds[k.held.kind] = (kinds[k.held.kind] ?? 0) + 1;
  }
  // a loose puck into his pads in a scramble: smothered — a little out in front of him, he falls on it
  for (let t = 0; t < 30; t++) {
    const k = make(200 + t); toPlay(k); k.mode = 'play'; park(k);
    const g = home(k); g.x = GL + 0.7; g.y = MID; g.fa = 0;
    const o = k.skaters(1, false)[0]; o.x = g.x + 2; o.y = MID;
    puckAt(k, g.x + 0.2 + (t % 6) * 0.12, MID);
    k.goalieStop(g, 2);
    if (k.held) kinds[`stop-${k.held.kind}`] = (kinds[`stop-${k.held.kind}`] ?? 0) + 1;
    if (t === 29) for (let i = 0; i < 30; i++) k.advance(1 / 60);
  }
  console.log('   ', JSON.stringify(kinds));
  for (const kk of ['glove', 'cover', 'clutch', 'stop-cover', 'stop-lie']) assert.ok((kinds[kk] ?? 0) > 0, `${kk} happens`);
  // the 3D figure has the poses
  const model = readFileSync('src/components/playerModel.ts', 'utf8'), scene = readFileSync('src/components/LiveScene3D.tsx', 'utf8');
  assert.match(model, /hold\?: .*'clutch'.*'lie'/, 'GoaliePose.hold: clutch, lie');
  for (const k of ['reach', 'dive']) assert.match(model, new RegExp(`  ${k}\\?: `), `GoaliePose.${k}`);
  for (const mv of ['gjump', 'gdown', 'gplay', 'clutch', 'lie']) assert.match(scene, new RegExp(`'${mv}'`), `the scene acts out ${mv}`);
  assert.match(scene, /iceClearance\(\)/, 'nothing of him under the ice');
});

test('whole periods: the goalies go out for pucks behind the net, jump out, stay out of the box', () => {
  let fetch = 0, jumps = 0, gpens = 0, maxOut = 0, periods = 0;
  // (three periods, and more — up to eighteen — until he has gone behind the net for one: a rare play, about one period in
  // five or six; role/decision changes alter the seeded stream. Keep the direct
  // controlled fetch tests above and sample more periods without relaxing any invariant.)
  for (let g = 0; g < 3 || (fetch === 0 && g < 18); g++) {
    periods++;
    const [H, A] = pair(60 + g);
    const k = new PlayRink({ home: H, away: A, players: P, lineups: [H.lineup, A.lineup], userSide: null, kind: 'reg', periodMinutes: 20, seed: 777 + g }) as any;
    let outFor = 0;
    for (let i = 0; i < 60 * 60 * 30 && !k.ended; i++) {
      k.advance(1 / 60, NO_PAD);
      const gs = k.onIce().filter((a: any) => a.goalie);
      if (gs.some((a: any) => a.gk)) outFor += 1 / 60; else { maxOut = Math.max(maxOut, outFor); outFor = 0; }
      for (const o of k.drain()) if (o.type === 'penalty' && k.agents.get(o.player)?.goalie) gpens++;
      for (const a of k.agents.values()) if (a.goalie) assert.ok(a.on !== 'box' && !a.boxGo, 'no goalie in the box');
    }
    fetch += k.plays.filter((p: any) => /останавливает шайбу за воротами/.test(p.text)).length;
    jumps += k.plays.filter((p: any) => /выпрыгивает/.test(p.text)).length;
  }
  console.log(`   ${periods} periods: stopped behind the net ${fetch}, jumped out ${jumps}, the longest out of the crease ${maxOut.toFixed(1)} s, goalie penalties ${gpens}`);
  assert.ok(fetch >= 1, 'out behind the net now and then');
  assert.ok(maxOut < 6, 'never long out of his net');
  assert.equal(gpens, 0, 'the AI never breaks the trapezoid rule');
});

console.log(`\n${pass} goalie play tests passed`);
