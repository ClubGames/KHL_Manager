// First acceptance gate: a motionless, real skinned rig, not two IK target points.
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const result = [];
  for (const hand of ['R', 'L']) for (const settled of [false, true]) {
    const f = fixture.make(hand), parent = new Group();
    parent.position.set(3, .1, -2); parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.add(f.root);
    parent.updateMatrixWorld(true);
    f.skate(0, 0);
    if (settled) for (let i = 0; i <= 105; i++) f.skate(0, 0, undefined, 0, { now: i / 30 });
    f.root.updateMatrixWorld(true);
    const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveModel[sd].contact.getWorldPosition(new Vector3()));
    const [a, b] = [-.5, .5].map(y => f.root.worldToLocal(new Vector3(0, y, 0).applyMatrix4(f.shaft.matrixWorld)));
    const axis = b.clone().sub(a).normalize(), top = hand === 'R' ? 'L' : 'R';
    const gap = palm(top).clone().sub(palm(hand)).dot(axis);
    assert.ok(gap > .26 && gap < .38, `${hand}: wrong hand order or collapsed static grip: ${gap}`);
    const choke = b.clone().sub(palm(top)).dot(axis);
    assert.ok(choke > 0 && choke < .16, `${hand}: upper hand not near the knob: ${choke}`);
    for (const sd of ['L', 'R']) {
      const model = f.gloveModel[sd], contact = palm(sd);
      assert.ok(segmentGap(contact, contact, a, b).distance < .001, `${hand}/${sd}: palm landmark off shaft`);
      const channel = new Vector3(0, 0, 1).transformDirection(model.contact.matrixWorld);
      assert.ok(Math.acos(Math.min(1, Math.abs(channel.dot(new Vector3(0, 1, 0).transformDirection(f.shaft.matrixWorld))))) < .001, `${hand}/${sd}: channel crosses the shaft`);
      const s = P('UpperArm' + sd), e = P('LowerArm' + sd), w = P('Hand' + sd);
      const bend = Math.PI - s.clone().sub(e).angleTo(w.clone().sub(e));
      assert.ok(bend > .45 && bend < 2.65, `${hand}/${sd}: straight/broken elbow ${bend}`);
      const wristBend = contact.clone().sub(w).angleTo(w.clone().sub(e));
      assert.ok(wristBend < 1.15, `${hand}/${sd}: wrist compensating for a bad stance: ${wristBend}`);
      assert.ok(w.y < s.y - .12, `${hand}/${sd}: shoulder raised up to the glove`);
      assert.ok(w.z > P('Chest').z + .12, `${hand}/${sd}: wrist glued to torso`);
      for (const [c, d, r] of [[P('Hips'), P('Chest'), .17], [P('Chest'), P('Neck'), .15]]) {
        assert.ok(r + .045 - segmentGap(e, w, c, d).distance < .04, `${hand}/${sd}: forearm in torso`);
      }
      const touching = model.digits.map(chain => chain.digits.filter(d => d.touching).length);
      assert.ok(touching[0] >= 2 && touching[1] === 1, `${hand}/${sd}: fingers AND opposed thumb must meet real surface: ${touching}`);
      result.push({ hand, settled, sd, gap, choke, bend, wristBend, touching });
    }
    f.dispose();
  }
  console.log(result);
  console.log('✓ static two-hand acceptance: palm channel, actual fingers/thumb, hand order, knob, bent elbows and forward hands for both shot sides');
} finally { await fixture.close(); }
