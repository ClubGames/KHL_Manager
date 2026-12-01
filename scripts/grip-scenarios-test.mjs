// Real-rig acceptance for the same ten inputs shown in the visual scene.
import assert from 'node:assert/strict';
import { Group, Vector3, Quaternion } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { GRIP_SCENARIOS, gripScenario } = await fixture.load('/scripts/fixtures/gripScenarios.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  let frames = 0; const worst = {};
  const record = (key, value, label) => { if (value > (worst[key]?.value ?? -Infinity)) worst[key] = { value, label }; };
  for (const hand of ['R', 'L']) for (const fps of [30, 60, 120]) for (const [mode] of GRIP_SCENARIOS) {
    const f = fixture.make(hand), parent = new Group();
    parent.position.set(3, 0, -2); parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.add(f.root);
    const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveModel[sd].contact.getWorldPosition(new Vector3()));
    const previous = {};
    for (let i = 0; i <= fps * 3.4; i++) {
      const t = i / fps, label = `${mode}/${hand}/${fps}/${t.toFixed(3)}`;
      parent.updateMatrixWorld(true); f.skate(...gripScenario(mode, hand, t, true)); f.root.updateMatrixWorld(true);
      const [a, b] = [-.5, .5].map(y => f.root.worldToLocal(new Vector3(0, y, 0).applyMatrix4(f.shaft.matrixWorld)));
      const axis = b.clone().sub(a).normalize();
      for (const sd of ['L', 'R']) {
        const contact = palm(sd), w = P('Hand' + sd), elbow = P('LowerArm' + sd), q = f.bones['Hand' + sd].getWorldQuaternion(new Quaternion());
        const free = mode === 'oneHanded' && sd === hand;
        if (!free) {
          record('wristBend', contact.clone().sub(w).angleTo(w.clone().sub(elbow)), label + '/' + sd);
          record('palmGap', segmentGap(contact, contact, a, b).distance, label + '/' + sd);
          const channel = new Vector3(0, 0, 1).transformDirection(f.gloveModel[sd].contact.matrixWorld);
          record(mode === 'oneHanded' ? 'oneHandChannel' : 'channel', Math.acos(Math.min(1, Math.abs(channel.dot(new Vector3(0, 1, 0).transformDirection(f.shaft.matrixWorld))))), label + '/' + sd);
        } else if (t > .5) assert.equal(f.gripContacts[sd].state, 'free', label);
        for (const [c, d, r] of [[P('Hips'), P('Chest'), .17], [P('Chest'), P('Neck'), .15]]) {
          record('forearm', r + .045 - segmentGap(elbow, w, c, d).distance, label);
          record('upperArm', r + .045 - segmentGap(P('UpperArm' + sd).lerp(elbow, .55), elbow, c, d).distance, label);
          record('shaft', r + .016 - segmentGap(a, b, c, d).distance, label);
        }
        if (previous[sd]) {
          record('handSpeed', previous[sd].w.distanceTo(w) * fps, label);
          record('elbowSpeed', previous[sd].elbow.distanceTo(elbow) * fps, label);
          record('gloveSpeed', previous[sd].q.angleTo(q) * fps, label);
        }
        previous[sd] = { w, elbow, q };
      }
      if (previous.axis) record('shaftSpeed', previous.axis.angleTo(axis) * fps, label);
      previous.axis = axis; frames++;
    }
    // Pause and seek must be stable, including newly added reception/protection.
    const frozen = P('HandL'); f.skate(...gripScenario(mode, hand, 3.4, false));
    assert.ok(P('HandL').distanceTo(frozen) < 1e-9, `${mode}/${hand}: pause mutated pose`);
    f.resetMotion(); f.skate(...gripScenario(mode, hand, 1.66));
    const snapshot = P('HandL');
    f.resetMotion(); f.skate(...gripScenario(mode, hand, .4));
    f.resetMotion(); f.skate(...gripScenario(mode, hand, 1.66));
    assert.ok(P('HandL').distanceTo(snapshot) < 1e-8, `${mode}/${hand}: seek inherited history`);
    f.dispose();
  }
  console.log(JSON.stringify({ frames, worst }, null, 2));
  for (const [key, limit] of Object.entries({ wristBend: 1.5, palmGap: .001, channel: .001, oneHandChannel: .005, forearm: .04, upperArm: .06, shaft: .025, handSpeed: 4.6, elbowSpeed: 4.6, gloveSpeed: 16.01, shaftSpeed: 10.01 })) assert.ok((worst[key]?.value ?? 0) < limit, `${key}: ${JSON.stringify(worst[key])}`);
  console.log('✓ ten real-rig action profiles, both hands, transformed parent, 30/60/120 FPS, pause and seek');
} finally { await fixture.close(); }
