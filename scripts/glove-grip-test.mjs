// node scripts/glove-grip-test.mjs — real geometry and displayed (post-IK) gloves.
import assert from 'node:assert/strict';
import { DoubleSide, Group, MeshBasicMaterial, Quaternion, Raycaster, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { buildSkaterGlove, gripPalmRoll } = await fixture.load('/src/components/gloveModel.ts');
  const owned = [], material = new MeshBasicMaterial({ side: DoubleSide });
  const build = sd => buildSkaterGlove(sd, material, material, g => { owned.push(g); return g; });
  const left = build('L'), right = build('R');
  const vertices = (model, mirror = false) => {
    model.root.updateMatrixWorld(true); const result = [];
    model.root.traverse(mesh => {
      if (!mesh.isMesh) return;
      const a = mesh.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) {
        const p = new Vector3().fromBufferAttribute(a, i).applyMatrix4(mesh.matrixWorld);
        if (mirror) p.x = -p.x;
        result.push(p.toArray().map(n => n.toFixed(6)).join(','));
      }
    });
    return result.sort();
  };
  for (const closure of [0, .5, 1]) {
    left.setClosure(closure); right.setClosure(closure);
    assert.deepEqual(vertices(left), vertices(right, true), 'left glove must be a geometric mirror, including thumb');
    assert.deepEqual(left.contact.position.toArray(), [.1, 0, .01]);
    assert.equal(left.root.children[0], left.contact, 'preserve the grip landmark');
  }
  for (const model of [left, right]) {
    model.setClosure(1); model.root.updateMatrixWorld(true);
    for (const x of [-.015, 0, .015]) for (const y of [-.0105, 0, .0105]) {
      const ray = new Raycaster(model.contact.position.clone().add(new Vector3(x, y, -.2)), new Vector3(0, 0, 1), 0, .4);
      assert.equal(ray.intersectObject(model.root, true).length, 0, 'closed glove must leave the shaft channel empty');
    }
    const ray = new Raycaster(model.contact.position.clone().add(new Vector3(0, .04, -.2)), new Vector3(0, 0, 1), 0, .4);
    assert.ok(ray.intersectObject(model.root, true).length > 0, 'back padding must be solid');
  }
  const axis = new Vector3(0, 0, 1), fingers = new Vector3(1, 0, 0);
  assert.ok(gripPalmRoll(axis, fingers, new Vector3(1, .5, 0)) > 0);
  assert.ok(gripPalmRoll(axis, fingers, new Vector3(1, -.5, 0)) < 0);
  assert.ok(gripPalmRoll(axis, fingers, fingers, .035) > 0, 'action bias must affect the second palm cue');
  const originalRoll = gripPalmRoll(axis, fingers, new Vector3(1, .2, 0), .035);
  const mirroredRoll = gripPalmRoll(axis, fingers.clone().negate(), new Vector3(-1, .2, 0), -.035);
  assert.ok(Math.abs(originalRoll + mirroredRoll) < 1e-10, 'palm action bias must mirror, not swap the hands');
  assert.equal(gripPalmRoll(axis, fingers, axis), 0, 'parallel approach has no reliable roll');
  assert.equal(gripPalmRoll(axis, fingers, fingers.clone().negate()), 0, 'never resolve antipodal palms with a half-turn');
  let previous = 0;
  for (let i = 0; i <= 3600; i++) {
    const t = i * Math.PI / 1800, approach = new Vector3(Math.cos(t), Math.sin(t), 0);
    const roll = gripPalmRoll(axis, fingers, approach);
    assert.ok(Math.abs(roll) <= .080001 && Math.abs(roll - previous) < .003, 'cue must fade continuously near singularities');
    const q = new Quaternion().setFromAxisAngle(axis, roll);
    assert.ok(axis.clone().applyQuaternion(q).distanceTo(axis) < 1e-9, 'roll must not spoil shaft alignment');
    previous = roll;
  }
  owned.forEach(g => g.dispose()); material.dispose();

  const { WINDUP, FOLLOW, releaseAt } = await fixture.load('/src/components/replayMotion.ts');
  let frames = 0, maxTurn = 0, maxFingerStep = 0;
  for (const hand of ['L', 'R']) for (const fps of [30, 60, 120]) for (const kind of ['wrist', 'slap', 'backhand']) {
    const f = fixture.make(hand), parent = new Group();
    parent.position.set(2, 0, -3); parent.rotation.y = .65; parent.scale.setScalar(1.1); parent.add(f.root);
    const plan = { releases: [{ id: 'p', t: 1.3 / 4, kind, windup: WINDUP[kind], follow: FOLLOW[kind] }], touches: [], saves: new Map() };
    const previous = {};
    for (let i = 0; i <= fps * 4; i++) {
      const time = i / fps, r = releaseAt(plan, 'p', time / 4, 4);
      const shot = r && r.s >= -1 && r.s <= 1.9 ? r.s : undefined;
      f.skate(time * 6, .4, shot, 0, { now: time, kind, reach: new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: 1 });
      f.root.updateMatrixWorld(true);
      for (const sd of ['L', 'R']) {
        const model = f.gloveModel[sd], q = model.root.getWorldQuaternion(new Quaternion());
        const finger = model.fingers.rotation.z;
        assert.ok(q.toArray().every(Number.isFinite) && Number.isFinite(finger));
        if (previous[sd]) {
          maxTurn = Math.max(maxTurn, q.angleTo(previous[sd].q) * fps / 30);
          maxFingerStep = Math.max(maxFingerStep, Math.abs(finger - previous[sd].finger) * fps / 30);
        }
        previous[sd] = { q, finger };
      }
      frames++;
    }
    // A released stick opens both gloves smoothly; cosmetic geometry must not
    // displace the contact landmark or change bones after final presentation.
    let last = f.gloveModel[hand].fingers.rotation.z;
    for (let i = 1; i <= fps; i++) {
      f.skate(0, 0, undefined, 0, { now: 4 + i / fps, noStick: true });
      const value = f.gloveModel[hand].fingers.rotation.z;
      maxFingerStep = Math.max(maxFingerStep, Math.abs(value - last) * fps / 30); last = value;
    }
    assert.ok(Math.abs(last) > .64, 'glove stays clenched after dropping the stick');
    const saved = ['L', 'R'].map(sd => f.gloveModel[sd].fingers.rotation.z);
    f.skate(99, 1, undefined, 0, { now: 5 });
    assert.deepEqual(['L', 'R'].map(sd => f.gloveModel[sd].fingers.rotation.z), saved, 'pause must freeze closure');
    f.resetMotion(); f.skate(0, 0, undefined, 0, { now: 0, noStick: true });
    assert.ok(Math.abs(f.gloveModel[hand].fingers.rotation.z) > .649, 'rewind/reset retains no stale closure');
    f.dispose();
  }
  console.log({ frames, maxTurn, maxFingerStep });
  assert.ok(maxTurn < .65, `displayed glove snapped: ${maxTurn} rad per 30 Hz`);
  assert.ok(maxFingerStep < .09, `finger closure snapped: ${maxFingerStep}`);
  console.log('✓ mirrored thumbs/fingers, empty shaft channel, bounded palm cue, final glove rotation and release/pause/reset at 30/60/120 FPS');
} finally { await fixture.close(); }
