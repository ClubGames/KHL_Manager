// node scripts/two-hand-contact-test.mjs — uninterrupted mixed actions with
// jittered clocks. Both palms must meet the FINAL rod, not merely an IK goal.
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { WINDUP, FOLLOW, releaseAt } = await fixture.load('/src/components/replayMotion.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const kinds = ['wrist', 'slap', 'backhand', 'snap', 'pass', 'saucer', 'tip'];
  const times = [1.1, 2.6, 4.2, 5.6, 6.7, 7.6, 8.6], duration = 9.6;
  const plan = { releases: kinds.map((kind, i) => ({ id: 'p', t: times[i] / duration, kind, windup: WINDUP[kind], follow: FOLLOW[kind] })), touches: [], saves: new Map() };
  let frames = 0, maxSeparation = 0, maxHandSpeed = 0, maxElbowSpeed = 0, maxShaftSpeed = 0, maxChannelAngle = 0;
  for (const hand of ['L', 'R']) for (const fps of [45, 90]) {
    const f = fixture.make(hand), parent = new Group();
    parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.position.set(3, 0, -2); parent.add(f.root);
    let previous, at = 0, i = 0;
    while (at <= duration) {
      const r = releaseAt(plan, 'p', at / duration, duration);
      const shot = r && r.s >= -1 && r.s <= 1.9 ? r.s : undefined;
      const reach = new Vector3((hand === 'R' ? -1 : 1) * (.4 + .15 * Math.sin(at * .7)), 0, .95 + .1 * Math.cos(at));
      parent.updateMatrixWorld(true);
      f.skate(at * 6, .35, shot, 0, { now: at, kind: r?.kind ?? 'wrist', reach, reachWeight: 1 });
      f.root.updateMatrixWorld(true);
      const P = name => f.root.worldToLocal(f.bones[name].getWorldPosition(new Vector3()));
      const [a, b] = [-.5, .5].map(y => f.root.worldToLocal(new Vector3(0, y, 0).applyMatrix4(f.shaft.matrixWorld)));
      const wrists = ['L', 'R'].map(sd => P('Hand' + sd)), elbows = ['L', 'R'].map(sd => P('LowerArm' + sd));
      const direction = b.clone().sub(a).normalize(), label = `${hand} ${fps} ${r?.kind ?? 'carry'} ${at}`;
      for (const sd of ['L', 'R']) {
        const palm = f.root.worldToLocal(f.gloveGrp[sd].children[0].getWorldPosition(new Vector3()));
        const channel = new Vector3(0, 0, 1).transformDirection(f.gloveGrp[sd].matrixWorld);
        const shaftAxis = new Vector3(0, 1, 0).transformDirection(f.shaft.matrixWorld);
        const angle = Math.acos(Math.min(1, Math.abs(channel.dot(shaftAxis))));
        maxChannelAngle = Math.max(maxChannelAngle, angle);
        assert.ok(angle < .001, `${label}: channel turned across rod: ${angle}`);
        const gap = segmentGap(palm, palm, a, b).distance;
        maxSeparation = Math.max(maxSeparation, gap);
        assert.ok(gap < .001, `${label}: displayed ${sd} contact lost: ${gap}`);
        assert.notEqual(f.gripContacts[sd].state, 'free', `${label}: no release was requested`);
      }
      const chest = P('Chest');
      for (const [c, d, radius] of [[P('Hips'), chest, .17], [chest, P('Neck'), .15]]) {
        assert.ok(radius + .016 - segmentGap(a, b, c, d).distance < .025, `${label}: shaft in body`);
        for (const sd of ['L', 'R']) assert.ok(radius + .045 - segmentGap(P('LowerArm' + sd), P('Hand' + sd), c, d).distance < .04, `${label}: forearm in body`);
      }
      if (previous) {
        const dt = at - previous.at;
        for (let j = 0; j < 2; j++) {
          maxHandSpeed = Math.max(maxHandSpeed, wrists[j].distanceTo(previous.wrists[j]) / dt);
          maxElbowSpeed = Math.max(maxElbowSpeed, elbows[j].distanceTo(previous.elbows[j]) / dt);
        }
        maxShaftSpeed = Math.max(maxShaftSpeed, direction.angleTo(previous.direction) / dt);
      }
      previous = { at, wrists, elbows, direction }; frames++;
      // Pause with unrelated inputs must freeze the constrained output as well.
      if (i % 100 === 0) {
        f.skate(99, 1, undefined, 0, { now: at });
        wrists.forEach((p, j) => assert.ok(p.distanceTo(P('Hand' + ['L', 'R'][j])) < 1e-9, `${label}: pause drift`));
      }
      at += (1 + .3 * Math.sin(i++ * 1.7)) / fps;
    }
    // Cold seek into a loaded pose must not inherit the last release's contact.
    f.resetMotion();
    const atLoad = 2.6 - WINDUP.slap * .35, r = releaseAt(plan, 'p', atLoad / duration, duration);
    f.skate(0, .35, r.s, 0, { now: atLoad, kind: 'slap', reach: new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: 1 });
    assert.ok(f.gripContacts[hand].distance < .001, 'seek into load lost the lower glove');
    if (fps === 45) for (const kind of kinds) for (const shot of [-.8, -.4, -.1, 0, .5, 1.2, 1.9]) {
      f.skate(0, .35, shot, 0, { kind, reach: new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: 1 });
      for (const sd of ['L', 'R']) assert.ok(f.gripContacts[sd].distance < .001, `${hand} ${kind} ${shot}: clockless pose lost ${sd}`);
    }
    f.dispose();
  }
  const { NO_GAIT } = await fixture.load('/src/components/skateGait.ts');
  let releaseFrames = 0, maxRegripHandSpeed = 0, maxRegripGloveSpeed = 0;
  for (const hand of ['L', 'R']) for (const fps of [30, 60, 120]) {
    const f = fixture.make(hand); let previous, maxFreeDistance = 0, sawRecovery = false;
    for (let i = 0; i <= fps * 4; i++) {
      const t = i / fps, free = t >= 1 && t < 1.7;
      f.skate(t * 6, .4, undefined, 0, { now: t, gait: { ...NO_GAIT, oneHand: free ? 1 : 0 },
        reach: free ? null : new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: free ? 0 : 1 });
      const wrists = ['L', 'R'].map(sd => f.bones['Hand' + sd].getWorldPosition(new Vector3()));
      const rotations = ['L', 'R'].map(sd => f.gloveGrp[sd].getWorldQuaternion(new Quaternion()));
      if (previous) for (let j = 0; j < 2; j++) {
        maxRegripHandSpeed = Math.max(maxRegripHandSpeed, wrists[j].distanceTo(previous.wrists[j]) * fps);
        maxRegripGloveSpeed = Math.max(maxRegripGloveSpeed, rotations[j].angleTo(previous.rotations[j]) * fps);
      }
      const state = f.gripContacts[hand];
      if (free) { assert.equal(state.state, 'free'); maxFreeDistance = Math.max(maxFreeDistance, state.distance); }
      if (t >= 1.7 && state.distance > .06) { assert.equal(state.state, 'recovering'); sawRecovery = true; }
      if (t >= 2.5) assert.ok(state.distance < .001, 'intentional release never regained its rigid contact');
      previous = { wrists, rotations }; releaseFrames++;
    }
    assert.ok(maxFreeDistance > .2 && sawRecovery, 'test must exercise a genuinely free hand and its return');
    f.dispose();
  }
  assert.ok(maxRegripHandSpeed < 4.5 && maxRegripGloveSpeed < 16.01, 'regrip teleported/turned an arm');
  console.log({ releaseFrames, maxRegripHandSpeed, maxRegripGloveSpeed });
  console.log({ frames, maxSeparation, maxHandSpeed, maxElbowSpeed, maxShaftSpeed, maxChannelAngle });
  assert.ok(maxHandSpeed < 4.5 && maxElbowSpeed < 4.5 && maxShaftSpeed < 10.8, 'mixed action transition exceeded existing motion bounds');
  console.log('✓ continuous two-hand contact through mixed game-timed shots, jittered 45/90 FPS, moving puck, mirrored/transformed rigs, pause, cold seek and intentional release/regrip');
} finally { await fixture.close(); }
