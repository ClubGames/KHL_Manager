// Run: node scripts/stickhandling-motion-test.mjs. Real model, actual manual
// forehand/backhand input, and unchanged collision/temporal safety thresholds.
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { handledOffset, CARRY_REACH } = await fixture.load('/src/game/stickHandling.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const worst = {};
  let frames = 0;
  const record = (key, value, label) => { if (value > (worst[key]?.value ?? 0)) worst[key] = { value, label }; };
  for (const hand of ['L', 'R']) for (const fps of [30, 60, 120]) for (const wide of [false, true]) {
    const f = fixture.make(hand), m = hand === 'R' ? 1 : -1;
    const parent = new Group(); parent.position.set(3, 0, -2); parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.add(f.root);
    const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveGrp[sd].children[0].getWorldPosition(new Vector3()));
    const previous = {};
    for (let i = 0; i <= fps * 6; i++) {
      const time = i / fps, handle = Math.sin(time * 2.1), lateral = handledOffset(m, handle, wide);
      parent.updateMatrixWorld(true);
      f.skate(time * 7, .5, undefined, 0, { now: time, reach: new Vector3(-lateral, 0, CARRY_REACH), reachWeight: 1, handle });
      f.root.updateMatrixWorld(true);
      const a = f.root.worldToLocal(new Vector3(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld));
      const b = f.root.worldToLocal(new Vector3(0, .5, 0).applyMatrix4(f.shaft.matrixWorld));
      const label = `${hand} ${fps} FPS ${wide ? 'wide' : 'normal'} ${time.toFixed(3)} s`;
      assert.ok([...a.toArray(), ...b.toArray()].every(Number.isFinite), label);
      for (const [c, d, radius] of [[P('Hips'), P('Chest'), .17], [P('Chest'), P('Neck'), .15]]) {
        record('shaft', radius + .016 - segmentGap(a, b, c, d).distance, label);
        for (const sd of ['L', 'R']) {
          record('arm', radius + .045 - segmentGap(P('UpperArm' + sd).lerp(P('LowerArm' + sd), .55), P('LowerArm' + sd), c, d).distance, label);
          record('forearm', radius + .045 - segmentGap(P('LowerArm' + sd), P('Hand' + sd), c, d).distance, label);
        }
      }
      record('topGrip', segmentGap(palm(hand === 'R' ? 'L' : 'R'), palm(hand === 'R' ? 'L' : 'R'), a, b).distance, label);
      record('lowerGrip', segmentGap(palm(hand), palm(hand), a, b).distance, label);
      for (const sd of ['L', 'R']) {
        const knee = P('LowerLeg' + sd);
        record('legs', Math.max(.111 - segmentGap(a, b, P('UpperLeg' + sd), knee).distance, .086 - segmentGap(a, b, knee, P('Foot' + sd)).distance), label);
        const wrist = P('Hand' + sd);
        if (previous[sd]) record('handJump', wrist.distanceTo(previous[sd]) * fps / 30, label);
        previous[sd] = wrist;
      }
      if (time >= .5) record('bladeError', Math.hypot(a.x - (-lateral - m * .04), a.z - (CARRY_REACH - .1)), label);
      if (previous.direction) record('shaftTurn', b.clone().sub(a).normalize().angleTo(previous.direction) * fps / 30, label);
      previous.direction = b.clone().sub(a).normalize();
      frames++;
    }
    f.dispose();
  }
  console.log(JSON.stringify({ frames, worst }, null, 2));
  // bladeError was .22, drawn within .03 of the old worst case (.1915 at HEAD), i.e. it
  // pinned where the arms could deliver the blade, not a quality floor. The carry now holds
  // the researched forward blade (~16 cm), so the sweep extremes lag the puck target by
  // roughly that much more; .36 keeps the same ~.01 of slack over the new worst (.348).
  for (const [key, limit] of Object.entries({ shaft: .025, arm: .06, forearm: .04, topGrip: .01, lowerGrip: .08, legs: .025, handJump: .18, shaftTurn: .36, bladeError: .36 })) {
    assert.ok((worst[key]?.value ?? 0) < limit, `${key}: ${JSON.stringify(worst[key])}`);
  }
  console.log('✓ manual stickhandling tracks both sides at 30/60/120 FPS without losing grip or clipping the body');
} finally { await fixture.close(); }
