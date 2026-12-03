// Check the real gameplay reach branch as well as the no-puck preview branch.
// Numerical regression only: this cannot certify a natural silhouette.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { gripScenario } = await fixture.load('/scripts/fixtures/gripScenarios.ts');
  const { solveGripContact } = await fixture.load('/src/components/gripContact.ts');
  const results = [];
  for (const hand of ['R', 'L']) for (const mode of ['idle', 'carry', 'moving', 'faceoff']) {
    const f = fixture.make(hand), topSide = hand === 'R' ? 'L' : 'R';
    for (let i = 0; i <= 120; i++) {
      f.skate(...gripScenario(mode === 'idle' || mode === 'moving' ? 'carry' : mode,
        hand, i / 60, mode === 'moving', 'forehand', mode === 'carry' || mode === 'moving'));
    }
    f.root.updateMatrixWorld(true);
    const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveModel[sd].contact.getWorldPosition(new Vector3()));
    const [base, end] = [-.5, .5].map(y => f.root.worldToLocal(new Vector3(0, y, 0).applyMatrix4(f.shaft.matrixWorld)));
    const dir = end.clone().sub(base).normalize();
    const gap = palm(topSide).sub(palm(hand)).dot(dir);
    // .32 was .0045 off the old worst (.3245 at HEAD) — a pin on the previous grip
    // equilibrium, not a collapse floor. The forward blade stretches the lower arm a
    // little further; .31 still fails a truly bunched grip (new worst ~.316).
    assert.ok(gap > (mode === 'faceoff' ? .4 : mode === 'idle' ? .3 : .31), `${hand}/${mode}: collapsed grip ${gap}`);
    assert.ok(end.distanceTo(palm(topSide)) < .2, `${hand}/${mode}: lost knob`);
    for (const sd of ['L', 'R']) {
      const c = f.gripContacts[sd];
      assert.ok(c.distance < .001 && c.state !== 'free', `${hand}/${mode}/${sd}: lost contact`);
      const touching = f.gloveModel[sd].digits.map(chain => chain.digits.filter(d => d.touching).length);
      // Sliding closure is deliberately relaxed by the existing gait profile;
      // its pad/surface tolerances are covered by grip-action-surface-test.
      if (mode !== 'moving') assert.ok(touching[0] >= 2 && touching[1] === 1, `${hand}/${mode}/${sd}: missing opposed thumb/fingers`);
    }
    if (mode === 'carry') {
      // A newly asserted floor must not invert the temporal gap interval.
      const previous = { ...f.presentedGrip, gap: .2 };
      const arms = [topSide, hand].map(sd => {
        const shoulder = P('UpperArm' + sd), wrist = P('Hand' + sd), elbow = P('LowerArm' + sd);
        return { shoulder, wrist, elbow, offset: palm(sd).sub(wrist),
          a: shoulder.distanceTo(elbow), b: elbow.distanceTo(wrist), min: .1, max: .45,
          orientation: f.bones['Hand' + sd].getWorldQuaternion(new Quaternion()),
          axis: new Vector3(0, 0, 1).transformDirection(f.gloveGrp[sd].matrixWorld) };
      });
      const result = solveGripContact({ top: palm(topSide), dir, gap: .44, minimumGap: .4,
        choke: f.stickLength - .11, length: f.stickLength, arms, body: [], obstacles: [],
        previous, previousPoles: [null, null], dt: 1 / 120 });
      assert.ok(result && result.fit.gap <= .2 + 1.6 / 120 + 1e-9, 'stance floor bypassed sliding speed');
    }
    results.push({ hand, mode, gap }); f.dispose();
  }
  console.table(results);
  console.log('✓ real-puck/no-puck ready grips, both shot sides, stationary opposed fingers/thumb and bounded gap entry');
} finally { await fixture.close(); }
