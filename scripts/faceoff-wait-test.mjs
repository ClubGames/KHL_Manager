import assert from 'node:assert/strict';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { FaceoffWait } = await fixture.load('/src/components/faceoffWait.ts');
  for (const fps of [30, 60, 120]) for (const role of ['centre', 'wing', 'goalie']) {
    const wait = new FaceoffWait();
    let pose;
    for (let i = 0; i <= fps * 3; i++) {
      const t = i / fps;
      const held = wait.sample(t, true, role, .001 * Math.sin(t * 11), .001 * Math.cos(t * 13), .5, .03);
      if (t > 1) { assert.ok(held, `${role}/${fps}: did not settle`); pose ??= { x: held.x, z: held.z, heading: held.heading }; assert.deepEqual({ x: held.x, z: held.z, heading: held.heading }, pose); }
    }
    assert.equal(wait.sample(3, false, role, 0, 0, 0, 0), null, 'drop must release even at zero delta');
    for (let i = 0; i <= fps; i++) wait.sample(4 + i / fps, true, role, 0, 0, .5, 0);
    assert.equal(wait.sample(5.01, true, role, 0, 0, .5, .19), null, 'skater moving to position was frozen');
    for (let i = 0; i <= fps; i++) wait.sample(6 + i / fps, true, role, 0, 0, .5, 0);
    assert.equal(wait.sample(7.01, true, role, .03, 0, .5, 0), null, 'position correction must invalidate hold');
    assert.equal(wait.sample(.2, true, role, 0, 0, .5, 0), null, 'rewind inherited held pose');
    assert.equal(wait.sample(8, true, role, 0, 0, .5, 0), null, 'time jump inherited held pose');
    for (let i = 1; i <= fps; i++) wait.sample(8 + i / fps, true, role, 0, 0, .5, 0);
    assert.equal(wait.sample(9.01, true, role + '-changed', 0, 0, .5, 0), null, 'role/dot change inherited hold');
  }
  console.log('PASS whole-line wait: centres/wings/goalies, 30/60/120 FPS, arrival, position correction, drop, role change, pause and seek');
} finally { await fixture.close(); }
