// Run: node scripts/stick-motion-test.mjs. Exercises the real GLB's procedural rig without a renderer.
import assert from 'node:assert/strict';
import { Vector3, Group } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';

const fixture = await playerFigures();
const { segmentGap, armBend } = await fixture.load('/src/components/limbClearance.ts');
let frames = 0;
const worst = { arm: { depth: 0 }, shaft: { depth: 0 }, grip: { depth: 0 }, forearm: { depth: 0 }, jump: { depth: 0 } };
try {
  // Exact segment geometry, including the degenerate capsules used for wrist clearance.
  const v = (x, y, z = 0) => new Vector3(x, y, z);
  for (const [a, b, c, d, expected] of [
    [v(0, 0), v(1, 0), v(.5, -1), v(.5, 1), 0],
    [v(0, 0), v(1, 0), v(0, 2), v(1, 2), 2],
    [v(0, 0), v(0, 0), v(1, 0), v(1, 0), 1],
    [v(0, 0), v(0, 0), v(-1, 1), v(1, 1), 1],
  ]) {
    assert.ok(Math.abs(segmentGap(a, b, c, d).distance - expected) < 1e-9);
    assert.ok(Math.abs(segmentGap(c, d, a, b).distance - expected) < 1e-9);
  }
  const bend = armBend(v(0, 0), v(0, -.4), .25, .25, v(0, -1), []);
  assert.ok(bend.pole.toArray().every(Number.isFinite), 'a singular elbow pole must stay finite');
  const sequences = [];
  const add = (name, pose, n = 25) => sequences.push({ name, pose, n });
  add('skating / carry / cross-body handling', u => ({ phase: u * 18, amp: .9, reach: new Vector3(Math.sin(u * Math.PI * 4) * .8, 0, .8 + .4 * Math.cos(u * Math.PI * 2)), reachWeight: 1 }), 100);
  for (const kind of ['wrist', 'snap', 'slap', 'backhand', 'pass', 'saucer', 'tip']) add(kind, u => ({ shot: -1 + u * 2.9, kind, reach: new Vector3(-.4, 0, 1), reachWeight: 1 }), 50);
  for (const move of ['side', 'toe', 'between', 'spin', 'fake', 'shoulder', 'hip', 'pin', 'lift', 'reach', 'push', 'kick', 'fHead', 'fElbow', 'fKnee', 'fSlash', 'fHigh', 'fTrip', 'fHook', 'fHold', 'fCross', 'fBoard', 'fRough', 'cel1', 'cel2', 'cel3', 'cel4', 'celStick', 'celKnee', 'celPump', 'celStickPump', 'celKneePump']) add(move, u => ({ move, moveT: u, reach: new Vector3(-.3, 0, 1.2) }));
  for (const stance of ['block', 'oneTimer', 'call', 'vision', 'hustle', 'protect', 'board', 'sweep']) add(stance, u => ({ stance, stanceT: Math.sin(u * Math.PI), handle: Math.sin(u * Math.PI * 2) }));
  add('legacy deke', u => ({ deke: Math.sin(u * Math.PI * 2) }), 60);
  add('carry / shot / recover', u => ({ shot: u > .25 && u < .75 ? -1 + (u - .25) * 5.8 : undefined, kind: 'wrist', reach: new Vector3(-.4, 0, 1), reachWeight: 1 }), 120);
  for (const hand of ['L', 'R']) for (const { name, pose, n } of sequences) {
    const f = fixture.make(hand), parent = new Group();
    parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.position.set(3, 0, -2); parent.add(f.root);
    const previous = {};
    const P = key => f.root.worldToLocal(f.bones[key].getWorldPosition(new Vector3()));
    for (let i = 0; i <= n; i++) {
      const { phase = 0, amp = .5, shot, ...opts } = pose(i / n);
      parent.updateMatrixWorld(true);
      f.skate(phase, amp, shot, 0, { ...opts, now: i / 30 });
      f.root.updateMatrixWorld(true);
      const chest = P('Chest'), caps = [[P('Hips'), chest, .17], [chest, P('Neck'), .15]];
      const a = f.root.worldToLocal(new Vector3(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld));
      const b = f.root.worldToLocal(new Vector3(0, .5, 0).applyMatrix4(f.shaft.matrixWorld));
      const label = `${hand} ${name} frame ${i}`;
      const record = (key, depth) => { if (depth > worst[key].depth) worst[key] = { depth, label }; };
      for (const [c, d, r] of caps) {
        record('shaft', r + .016 - segmentGap(a, b, c, d).distance);
        for (const sd of ['L', 'R']) {
          const s = P('UpperArm' + sd), e = P('LowerArm' + sd), h = P('Hand' + sd);
          const upperDepth = r + .045 - segmentGap(s.clone().lerp(e, .55), e, c, d).distance, lowerDepth = r + .045 - segmentGap(e, h, c, d).distance;
          record('forearm', lowerDepth);
          if (Math.max(upperDepth, lowerDepth) > worst.arm.depth) worst.arm = { depth: Math.max(upperDepth, lowerDepth), label, side: sd, upperDepth, lowerDepth };
          assert.ok([...s.toArray(), ...e.toArray(), ...h.toArray()].every(Number.isFinite), `${label}: invalid arm`);
        }
      }
      if (!/^(cel|f[A-Z])/.test(name)) {
        const sd = hand === 'L' ? 'R' : 'L', palm = f.root.worldToLocal(f.gloveGrp[sd].children[0].getWorldPosition(new Vector3()));
        record('grip', segmentGap(palm, palm, a, b).distance);
      }
      for (const sd of ['L', 'R']) {
        const p = P('Hand' + sd);
        if (previous[sd]) record('jump', p.distanceTo(previous[sd]));
        previous[sd] = p;
      }
      frames++;
    }
    f.dispose();
  }
  console.log(JSON.stringify({ frames, worst }, null, 2));
  assert.ok(worst.shaft.depth < .025, `shaft in torso: ${JSON.stringify(worst.shaft)}`);
  // Capsules conservatively enclose the padded jersey. Proximal sleeves merge into the
  // shoulder pad; forearms have a tighter bound. A full cross-body cut is ~0.2 m.
  assert.ok(worst.arm.depth < .06, `arm in torso: ${JSON.stringify(worst.arm)}`);
  assert.ok(worst.forearm.depth < .04, `forearm in torso: ${JSON.stringify(worst.forearm)}`);
  assert.ok(worst.grip.depth < .17, `top hand off shaft: ${JSON.stringify(worst.grip)}`);
  assert.ok(worst.jump.depth < .5, `hand teleport: ${JSON.stringify(worst.jump)}`);
  console.log('✓ continuous stick / arm clearance for both handednesses, including transformed figures');
} finally { await fixture.close(); }
