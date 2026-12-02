import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRosterText } from '../src/game/roster';
import { PlayRink, NO_PAD, type CelebKind } from '../src/game/playRink';
import { replayCelebration } from '../src/components/replayCelebration';
import { buildReplayClip } from '../src/game/rinkPlayback';
import { autoCamera } from '../src/components/replayCameras';
import { saveGameClips, loadGameClips } from '../src/game/clipStore';
const r = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const [home, away] = r.teams;
// Force only the goal-stop setup, not replay serialization or the rendering
// pose. This isolates all nine gestures without depending on shot randomness.
for (const kind of ['cel1', 'cel2', 'cel3', 'cel4', 'celStick', 'celKnee', 'celPump', 'celStickPump', 'celKneePump'] as CelebKind[]) {
  const k = new PlayRink({ home, away, players: r.players, lineups: [home.lineup, away.lineup], userSide: null, kind: 'reg', seed: 21 });
  const rig = k as any;
  for (let i = 0; i < 600; i++) k.advance(1 / 60);
  const scorer = [...rig.agents.values()].find((a: any) => a.side === 0 && !a.goalie && a.on === 'ice') as any;
  assert.ok(scorer);
  const goalTau = k.tau;
  rig.clips.push({ e: { tau: goalTau, scorer: scorer.id, side: 0, kind: 'wrist', release: goalTau - .4, strength: 'EV' } });
  rig.startStop('goal', { x: 30, y: 15 }, 8);
  const early = k.goalClip(goalTau)!;
  assert.equal(early.celebrations?.length, 0);
  // Select the gesture late enough to have been lost by the old cached clip.
  for (let i = 0; i < 150; i++) k.advance(1 / 60, NO_PAD);
  rig.celeb = { id: scorer.id, kind: kind === 'celStickPump' ? 'celStick' : kind === 'celKneePump' ? 'celKnee' : kind, t0: k.tau };
  for (let i = 0; i < 190; i++) {
    if (i === 60) rig.celeb.kind = kind; // combo keeps the original action start
    k.advance(1 / 60, NO_PAD);
  }
  const clip = k.goalClip(goalTau)!;
  assert.ok(clip.celebrations?.some(c => c.kind === kind));
  const gesture = clip.celebrations!.find(c => c.kind === kind)!;
  const at = gesture.start + 1.4 / clip.duration;
  const pose = replayCelebration(clip, scorer.id, 0, at);
  assert.equal(pose.move, kind); assert.ok(Math.abs(pose.moveT! - .5) < .03);
  assert.equal(pose.pump, 0); assert.equal(pose.kneel, 0);
  assert.equal(autoCamera(clip, at), 'celebrate');
  assert.deepEqual(pose, replayCelebration(JSON.parse(JSON.stringify(clip)), scorer.id, 0, at), 'serialized/seek pose differs');
  assert.equal(replayCelebration(clip, scorer.id, 0, clip.goal - .01).move, undefined);
  assert.equal(replayCelebration(clip, 'opponent', 1, at).cheer, 0);
  await saveGameClips(kind, { goal: clip });
  assert.deepEqual((await loadGameClips(kind))!.goal.celebrations, clip.celebrations);
  for (let i = 0; i < 1300; i++) k.advance(1 / 60);
  assert.ok(k.goalClip(goalTau)?.celebrations?.some(c => c.kind === kind), 'pruning lost the gesture');
}
const event: any = { type: 'goal', team: home.id, player: home.lineup.F[0][0], period: 1, sec: 20, shotType: 'slap' };
const legacy = buildReplayClip(event, home, away, r.players)!;
assert.ok((1 - legacy.goal) * legacy.duration >= 3.39);
const auto = replayCelebration(legacy, legacy.scorer, 0, legacy.goal + 1.5 / legacy.duration);
assert.ok(auto.cheer > .9 && auto.pump > .9 && !auto.move);
console.log('✓ nine recorded celebrations, late selection after early preview, original phase, serialized/storage/pruned clips, deterministic seek, opponent and legacy automatic celebration');
