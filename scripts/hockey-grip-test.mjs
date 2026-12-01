// Run: node scripts/hockey-grip-test.mjs. The real GLB driven by the actual
// carried-puck geometry, not just hand-picked still poses. No renderer required.
import assert from 'node:assert/strict';
import { Group, Quaternion, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { carryOffset } = await fixture.load('/src/game/stickHandling.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const { styleOf } = await fixture.load('/src/components/skateGait.ts');
  const worst = Object.fromEntries(['rise', 'overhang', 'grip', 'bladeError', 'arm', 'forearm'].map(k => [k, { value: 0, label: '' }]));
  let minimumGap = Infinity, frames = 0;
  const record = (key, value, label) => { if (value > worst[key].value) worst[key] = { value, label }; };
  const cases = [];
  for (const fps of [30, 60, 120]) for (const speed of [0, 7]) cases.push({ fps, speed, style: undefined, name: `${fps} FPS / ${speed} m/s` });
  for (const id of ['speed', 'power', 'dangler', 'sniper', 'stayHome', 'offD', 'twoWay']) {
    // Stress the extreme style parameters in addition to the ordinary skating cases.
    const style = styleOf(id);
    const traits = {
      speed: { low: .9, swing: .9, lean: .8, wide: -.3 },
      power: { low: -.6, wide: .9, swing: .4, blade: .6, carry: -.4 },
      dangler: { carry: .9, low: .4, blade: -.5, wide: .2 },
      sniper: { carry: .3, lean: .3, low: .2 },
      stayHome: { carry: .6, wide: .6, low: .3, swing: -.4 },
      offD: { swing: .5, low: .3, lean: .3 }, twoWay: {},
    };
    Object.assign(style, traits[id], { arch: id, star: 1 });
    cases.push({ fps: 60, speed: 6, style, name: `style ${id}` });
  }
  for (const hand of ['L', 'R']) for (const c of cases) {
    const f = fixture.make(hand), topSd = hand === 'R' ? 'L' : 'R', lowSd = topSd === 'L' ? 'R' : 'L';
    const parent = new Group(); parent.position.set(3, 0, -2); parent.rotation.y = .7; parent.scale.setScalar(1.15); parent.add(f.root);
    const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
    for (let i = 0; i <= 2 * c.fps; i++) {
      const time = i / c.fps, o = carryOffset(hand === 'R' ? 1 : -1, time, c.speed);
      const reach = new Vector3(-o.lateral, 0, o.forward), label = `${hand} ${c.name} / ${time.toFixed(3)} s`;
      parent.updateMatrixWorld(true);
      f.skate(time * 6, c.speed / 9, undefined, 0, { now: time, reach, reachWeight: 1, style: c.style });
      f.root.updateMatrixWorld(true);
      const a = f.root.worldToLocal(new Vector3(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld));
      const b = f.root.worldToLocal(new Vector3(0, .5, 0).applyMatrix4(f.shaft.matrixWorld));
      const palm = sd => f.root.worldToLocal(f.gloveGrp[sd].children[0].getWorldPosition(new Vector3()));
      const top = palm(topSd), low = palm(lowSd);
      assert.ok([...a.toArray(), ...b.toArray(), ...top.toArray(), ...low.toArray()].every(Number.isFinite), label);
      for (const sd of ['L', 'R']) for (const [a, b, r] of [[P('Hips'), P('Chest'), .17], [P('Chest'), P('Neck'), .15]]) {
        record('arm', r + .045 - segmentGap(P('UpperArm' + sd).lerp(P('LowerArm' + sd), .55), P('LowerArm' + sd), a, b).distance, label);
        record('forearm', r + .045 - segmentGap(P('LowerArm' + sd), P('Hand' + sd), a, b).distance, label);
      }
      // Allow the initial acquisition half a second. Clearance above is checked
      // from the very first frame; a prettier grip must never cut through the ribs.
      if (time >= .5) {
        record('rise', b.clone().sub(a).normalize().y, label);
        record('overhang', top.distanceTo(b), label);
        record('grip', segmentGap(low, low, a, b).distance, label);
        record('bladeError', Math.hypot(a.x - (reach.x - (hand === 'R' ? .04 : -.04)), a.z - (reach.z - .1)), label);
        minimumGap = Math.min(minimumGap, top.distanceTo(low));
      }
      frames++;
    }
    f.dispose();
  }
  let bodyJump = 0;
  for (const hand of ['L', 'R']) {
    const f = fixture.make(hand), previous = new Map();
    for (let i = 0; i <= 300; i++) {
      const time = i / 60, o = carryOffset(hand === 'R' ? 1 : -1, time, 4.5);
      const shot = time >= 1 && time < 3.4 ? -1 + (time - 1) / 2.4 * 2.9 : undefined;
      f.skate(time * 7, .5, shot, 0, { now: time, reach: new Vector3(-o.lateral, 0, o.forward), reachWeight: 1, kind: 'wrist' });
      f.root.updateMatrixWorld(true);
      for (const key of ['Abdomen', 'Torso', 'Chest']) {
        const q = f.bones[key].getWorldQuaternion(new Quaternion());
        if (previous.has(key)) bodyJump = Math.max(bodyJump, previous.get(key).angleTo(q));
        previous.set(key, q);
      }
      frames++;
    }
    f.dispose();
  }
  assert.ok(bodyJump < .08, `carry / shot / recovery snaps the torso: ${bodyJump} rad/frame at 60 FPS`);
  console.log(JSON.stringify({ frames, worst, minimumGap, bodyJump }, null, 2));
  const bound = (key, limit, message) => assert.ok(worst[key].value < limit, `${message}: ${JSON.stringify(worst[key])}`);
  bound('rise', .88, 'ordinary forehand carry must not stand the shaft upright');
  bound('overhang', .2, 'top glove must not choke halfway down the stick');
  bound('grip', .06, 'lower glove must follow the handle');
  bound('bladeError', .16, 'do not satisfy the grip by moving the blade away from the puck');
  bound('arm', .06, 'upper arm through torso');
  bound('forearm', .04, 'forearm through torso');
  assert.ok(minimumGap > .22, `gloves bunched together: ${minimumGap}`);
  console.log('✓ hockey carry grip at 30/60/120 FPS, both hands, transformed figures and skating styles');
} finally { await fixture.close(); }
