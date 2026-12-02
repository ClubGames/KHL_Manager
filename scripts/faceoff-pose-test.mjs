// Run: node scripts/faceoff-pose-test.mjs. The real rig: a draw needs its own
// planted stance, not the ordinary skating pose with a lowered stick target.
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const worst = {};
  const record = (k, value, label) => { if (value > (worst[k]?.value ?? 0)) worst[k] = { value, label }; };
  let frames = 0, minimumReadyGap = Infinity;
  for (const hand of ['L', 'R']) for (const fps of [30, 60, 120]) {
    const f = fixture.make(hand), parent = new Group();
    parent.position.set(3, 0, -2); parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.add(f.root);
    const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveGrp[sd].children[0].getWorldPosition(new Vector3()));
    const topSd = hand === 'R' ? 'L' : 'R', previous = {};
    let normalHip, normalWidth;
    for (let i = 0; i <= fps * 5; i++) {
      const time = i / fps, ready = time >= 1 && time < 3.5;
      const draw = time >= 2.7 && time < 3.5;
      const reach = draw ? new Vector3(Math.sin(time * 29) * .12, 0, .95 + Math.sin(time * 23) * .06) : null;
      parent.updateMatrixWorld(true);
      f.skate(time * 6, 0, undefined, 0, { now: time, faceoff: ready ? 1 : 0, reach, reachWeight: draw ? 1 : 0 });
      f.root.updateMatrixWorld(true);
      const a = f.root.worldToLocal(new Vector3(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld));
      const b = f.root.worldToLocal(new Vector3(0, .5, 0).applyMatrix4(f.shaft.matrixWorld));
      const label = `${hand} ${fps} FPS ${time.toFixed(3)} s`;
      assert.ok([...a.toArray(), ...b.toArray()].every(Number.isFinite), label);
      if (i === 0) { normalHip = P('Hips').y; normalWidth = Math.abs(P('FootL').x - P('FootR').x); }
      for (const [c, d, radius] of [[P('Hips'), P('Chest'), .17], [P('Chest'), P('Neck'), .15]]) {
        record('shaft', radius + .016 - segmentGap(a, b, c, d).distance, label);
        for (const sd of ['L', 'R']) {
          record('arm', radius + .045 - segmentGap(P('UpperArm' + sd).lerp(P('LowerArm' + sd), .55), P('LowerArm' + sd), c, d).distance, label);
          record('forearm', radius + .045 - segmentGap(P('LowerArm' + sd), P('Hand' + sd), c, d).distance, label);
        }
      }
      record('topGrip', segmentGap(palm(topSd), palm(topSd), a, b).distance, label);
      for (const sd of ['L', 'R']) {
        const knee = P('LowerLeg' + sd);
        record('legs', Math.max(.111 - segmentGap(a, b, P('UpperLeg' + sd), knee).distance, .086 - segmentGap(a, b, knee, P('Foot' + sd)).distance), label);
        const p = P('Hand' + sd);
        if (previous[sd]) record('handJump', p.distanceTo(previous[sd]) * fps / 30, label);
        previous[sd] = p;
      }
      const direction = b.clone().sub(a).normalize(), torso = f.bones.Chest.getWorldQuaternion(new Quaternion()).normalize();
      if (previous.direction) record('shaftTurn', direction.angleTo(previous.direction) * fps / 30, label);
      if (previous.torso) record('torsoSpeed', torso.angleTo(previous.torso) * fps, label);
      previous.direction = direction; previous.torso = torso;
      if (time >= 1.7 && time < 2.7) {
        record('readyBladeHeight', Math.abs(a.y), label);
        record('readyLowerGrip', segmentGap(palm(hand), palm(hand), a, b).distance, label);
        minimumReadyGap = Math.min(minimumReadyGap, palm(topSd).distanceTo(palm(hand)));
        // Neutral ready now already bends the knees by 7 cm. Keep an absolute
        // draw-height guard as well: lowering the comparison alone could hide a regression.
        assert.ok(normalHip - P('Hips').y > .10 && P('Hips').y < .70, `${label}: did not sit down for the draw`);
        assert.ok(Math.abs(P('FootL').x - P('FootR').x) - normalWidth > .2, `${label}: skates not planted wide`);
        // Palm height changes with shaft roll; test the anatomical wrist as
        // well, rather than treating the palm landmark as the wrist joint.
        assert.ok(P('Hand' + topSd).y < P('UpperArm' + topSd).y - .175
          && palm(topSd).y < P('UpperArm' + topSd).y - .12, `${label}: glove held at the shoulder`);
      }
      if (i === fps * 2) {
        const before = P('Chest').clone(), glove = palm(topSd).clone();
        f.skate(99, 1, undefined, 0, { now: time, faceoff: 0 });
        f.root.updateMatrixWorld(true);
        assert.ok(P('Chest').distanceTo(before) < 1e-9 && palm(topSd).distanceTo(glove) < 1e-9, `${label}: pause changed the pose`);
      }
      frames++;
    }
    f.dispose();
  }
  console.log(JSON.stringify({ frames, worst, minimumReadyGap }, null, 2));
  for (const [k, limit] of Object.entries({ shaft: .025, arm: .06, forearm: .04, legs: .025, topGrip: .01, handJump: .18, shaftTurn: .36, torsoSpeed: 5, readyBladeHeight: .04, readyLowerGrip: .08 })) {
    assert.ok((worst[k]?.value ?? 0) < limit, `${k}: ${JSON.stringify(worst[k])}`);
  }
  assert.ok(minimumReadyGap > .28, `draw grip is bunched: ${minimumReadyGap}`);
  console.log('✓ low/wide faceoff stance, blade on ice, two-handed grip, approach/draw/recovery at 30/60/120 FPS');
} finally { await fixture.close(); }
