// New support actions must enter/leave through the existing temporal/contact solver.
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { NO_GAIT } = await fixture.load('/src/components/skateGait.ts');
  const { receptionEnvelope } = await fixture.load('/src/components/stickReception.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
  let frames = 0, maxHand = 0, maxElbow = 0, maxRotation = 0, freeDistance = 0, caught = 0, worstElbow;
  for (const hand of ['R', 'L']) for (const fps of [30, 60, 120]) {
    const f = fixture.make(hand), parent = new Group(), sign = hand === 'R' ? 1 : -1;
    parent.position.set(2, 0, -3); parent.rotation.y = .8; parent.scale.setScalar(1.15); parent.add(f.root);
    const P = name => f.root.worldToLocal(f.bones[name].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveModel[sd].contact.getWorldPosition(new Vector3()));
    const previous = {};
    for (let i = 0; i <= fps * 9; i++) {
      const t = i / fps, protect = smooth((t - .5) / .5) * (1 - smooth((t - 2) / .5)),
        release = smooth((t - 4) / .4) * (1 - smooth((t - 5.1) / .4));
      parent.updateMatrixWorld(true);
      f.skate(t * 6, .3, undefined, 0, { now: t, stance: protect > 0 ? 'protect' : undefined, stanceT: protect,
        threat: new Vector3(1.3 * sign, 0, .4), receive: receptionEnvelope(t - 3), gait: { ...NO_GAIT, oneHand: release } });
      f.root.updateMatrixWorld(true);
      const [a, b] = [-.5, .5].map(y => f.root.worldToLocal(new Vector3(0, y, 0).applyMatrix4(f.shaft.matrixWorld)));
      for (const sd of ['L', 'R']) {
        const wrist = P('Hand' + sd), elbow = P('LowerArm' + sd), q = f.bones['Hand' + sd].getWorldQuaternion(new Quaternion());
        if (previous[sd]) {
          maxHand = Math.max(maxHand, wrist.distanceTo(previous[sd].wrist) * fps);
          if (elbow.distanceTo(previous[sd].elbow) * fps > maxElbow) { maxElbow = elbow.distanceTo(previous[sd].elbow) * fps; worstElbow = {hand,fps,t,sd,state:f.gripContacts[sd].state}; }
          maxRotation = Math.max(maxRotation, q.angleTo(previous[sd].q) * fps);
        }
        const p = palm(sd), distance = segmentGap(p, p, a, b).distance;
        if (sd !== hand) assert.ok(distance < .001, `${hand}/${fps}/${t}: top contact lost`);
        if (sd === hand && t > 4.7 && t < 5) { assert.equal(f.gripContacts[sd].state, 'free'); freeDistance = Math.max(freeDistance, distance); }
        if (sd === hand && t > 8) { assert.ok(distance < .001, `${hand}/${fps}/${t}: didn't regrip`); caught++; }
        if (release === 0 && t < 4) assert.ok(distance < .001, `${hand}/${fps}/${t}: support action lost two-hand contact`);
        previous[sd] = { wrist, elbow, q };
      }
      frames++;
    }
    f.dispose();
  }
  console.log({ frames, maxHand, maxElbow, maxRotation, freeDistance, caught, worstElbow });
  assert.ok(maxHand < 4.6 && maxElbow < 4.6 && maxRotation < 16.01, 'support/release transitions snapped');
  assert.ok(freeDistance > .2 && caught > 100, 'free hand must actually leave and return');
  console.log('✓ carry → protection → receiving → one hand → regrip: contact, bounded joints, real release and recovery');
} finally { await fixture.close(); }
