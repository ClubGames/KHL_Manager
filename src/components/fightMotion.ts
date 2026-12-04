// A fight in the 3D match, the way they go in a hockey league: the stick dropped and the gloves shaken off, the fists up,
// circling; then the left hand grabs the jersey and the right throws — hooks over the top, uppercuts in close — a
// punch that lands snaps the other man's head away; often one helmet comes off (pulled off by the other man); the
// winner's last punch puts the loser down (the rink knocks him over at FIGHT_KO) and the linesmen step in.
//
// Pure (no three.js): what each of the two does at a moment of the fight, from who they are, who wins and how long
// the fight has gone — the same on both screens of an online match (the frames carry the fight's progress and the
// winner, nothing else). Seconds from the gloves dropped; character space for the hands (x his left, y up, z ahead).

import { FIGHT_DUR } from '../game/rinkPlayback';
export { FIGHT_DUR };
/** The loser goes down (the rink knocks him over then). */
export const FIGHT_KO = FIGHT_DUR - 1.1;
/** A punch: drawn back, thrown (the fist gets there at the punch's `t`), brought back to the guard (s). */
export const PUNCH = { wind: .17, strike: .1, back: .26 } as const;
const CYCLE = PUNCH.wind + PUNCH.strike + PUNCH.back + .02;

export type PunchKind = 'hook' | 'upper' | 'jab';
export type Punch = { t: number; kind: PunchKind; land: boolean };
export type FightPlan = {
  /** throws with his right (most do); a lefty throws with his left and holds on with his right */
  righty: boolean;
  /** the stick let go of; the gloves shaken off (the holding hand's first) */
  stick: number; gloves: [number, number];
  /** the fists up; the jersey grabbed */
  guard: number; grab: number;
  punches: Punch[];
  /** he pulls the other man's helmet off at (null: not in this fight) */
  pull: number | null;
};

/** FNV-1a over the strings: a number 0…1 per (key, salt), the same on every device. */
function h01(key: string, salt: number): number {
  let h = 2166136261 ^ Math.imul(salt + 1, 2654435761);
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** One fighter's fight (me against foe; win: he wins it). */
export function fightPlan(me: string, foe: string, win: boolean): FightPlan {
  const k = `${me}|${foe}`, pair = me < foe ? `${me}|${foe}` : `${foe}|${me}`, r = (i: number) => h01(k, i);
  const righty = r(1) < .82;
  const stick = .1 + .1 * r(2), g0 = .28 + .1 * r(3), gloves: [number, number] = [g0, g0 + .1 + .08 * r(4)];
  const guard = gloves[1] + .1, grab = 1.35 + .3 * r(5);
  // a helmet comes off in most fights: the winner pulls the loser's off, now and then the other way round
  const helmet = h01(pair, 7) < .68, loserPulls = h01(pair, 8) < .18;
  const pull = helmet && win !== loserPulls ? 2.25 + .55 * h01(pair, 9) : null;
  const punches: Punch[] = [];
  // the winner throws more and lands more; his last one, just before the KO, lands
  // (one punch back at the guard before the next is drawn back: never closer than a whole punch apart)
  const gap = win ? [CYCLE, CYCLE + .2] : [CYCLE + .06, CYCLE + .32], lands = win ? .72 : .34, last = win ? FIGHT_KO - .1 : FIGHT_KO - .45;
  let t = grab + .3 + (win ? 0 : .22) + .15 * r(10);
  // (the loser's last swing well before the winner's last punch lands — a miss as often as not, then he is done)
  const end = win ? last - .15 : last + .15;
  for (let i = 0; t < end; i++) {
    // (not while his hand is up on the helmet: the next one after the yank)
    if (pull !== null && t > pull - .55 && t < pull + .3) t = pull + .3 + .1 * r(80 + i);
    if (t >= end) break;
    punches.push({ t, kind: r(20 + i) < .62 ? 'hook' : 'upper', land: r(40 + i) < lands });
    t += gap[0] + (gap[1] - gap[0]) * r(60 + i);
  }
  if (win) {
    while (punches.length && last - punches[punches.length - 1].t < CYCLE) punches.pop();
    punches.push({ t: last, kind: r(90) < .5 ? 'hook' : 'upper', land: true });
  }
  // a jab or two while they size each other up (well short)
  const jab = .85 + .25 * r(11);
  if (jab + PUNCH.back < grab - .1 && (!punches.length || punches[0].t - jab >= CYCLE)) punches.unshift({ t: jab, kind: 'jab', land: false });
  return { righty, stick, gloves, guard, grab, punches, pull };
}

export type FightPose = {
  /** the gloves being shaken off: the arms flicked down and out 0…1 */
  drop: number;
  /** the fists up 0…1; the holding hand on his jersey 0…1 */
  guard: number; grab: number;
  /** the holding hand up to the other man's helmet 0…1, and the yank 0…1 */
  pull: number; yank: number;
  /** the punch under way: drawn back 0…1, out 0…1 (at the target at 1) */
  punch: { kind: PunchKind; cock: number; ext: number } | null;
  /** a punch of the other man's landing on him: the snap 0…1 and which kind */
  hit: number; hitKind: PunchKind;
  /** the side of his head it comes at (+1 his left: the other man throws with his right) */
  hitSide: 1 | -1;
  /** the winner after the KO: standing tall over him, the arms down 0…1 */
  over: number;
  /** what is off by now */
  stickOff: boolean; gloveOff: [boolean, boolean]; helmetOff: boolean;
};

const sm = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };

/** What he does s seconds into the fight. */
export function fightPose(me: FightPlan, foe: FightPlan, s: number, win: boolean): FightPose {
  const drop = s < me.stick ? 0 : s < me.guard ? Math.sin(Math.PI * Math.min(1, (s - me.stick) / (me.guard - me.stick))) : 0;
  const over = win ? sm((s - FIGHT_KO - .15) / .5) : 0;
  const guard = sm((s - me.guard) / .3) * (1 - over);
  let grab = sm((s - me.grab) / .22) * (1 - over);
  let pull = 0, yank = 0;
  if (me.pull !== null) {
    const u = s - me.pull;
    // up to the helmet (.35 s), the yank (.2 s), back to the jersey
    pull = u < -.35 ? 0 : u < 0 ? sm((u + .35) / .3) : u < .25 ? 1 : 1 - sm((u - .25) / .3);
    yank = u < -.05 ? 0 : u < .15 ? sm((u + .05) / .2) : 1 - sm((u - .15) / .4);
    grab *= 1 - pull;
  }
  let punch: FightPose['punch'] = null;
  for (const p of me.punches) {
    const a = p.t - PUNCH.strike - PUNCH.wind, b = p.t + PUNCH.back;
    if (s < a || s >= b) continue;
    if (s < p.t - PUNCH.strike) punch = { kind: p.kind, cock: sm((s - a) / PUNCH.wind), ext: 0 };
    else if (s < p.t) { const u = (s - (p.t - PUNCH.strike)) / PUNCH.strike; punch = { kind: p.kind, cock: 1 - u, ext: Math.pow(u, .7) }; }
    else punch = { kind: p.kind, cock: 0, ext: 1 - sm((s - p.t) / PUNCH.back) };
    break;
  }
  if (over > 0 && punch) { punch.cock *= 1 - over; punch.ext *= 1 - over; }
  let hit = 0, hitKind: PunchKind = 'hook';
  for (const p of foe.punches) {
    if (!p.land) continue;
    const e = s - p.t;
    if (e < 0 || e > .7) continue;
    const v = e < .05 ? e / .05 : Math.exp(-(e - .05) * 6);
    if (v > hit) { hit = v; hitKind = p.kind; }
  }
  return {
    drop, guard, grab, pull, yank, punch, hit, hitKind, hitSide: foe.righty ? 1 : -1, over,
    stickOff: s >= me.stick, gloveOff: [s >= me.gloves[0], s >= me.gloves[1]], helmetOff: foe.pull !== null && s >= foe.pull + .05,
  };
}
