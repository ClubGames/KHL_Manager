// A held draw must settle, not keep twitching the gloves/shaft while waiting for the drop.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  let maxHandSpeed = 0, maxShaftSpeed = 0, maxPalmGap = 0, maxBladeHeight = 0, maxReleaseSpeed = 0;
  for (const hand of ['L', 'R']) for (const technique of ['forehand', 'backhand']) for (const fps of [30, 60, 120]) {
    const f = fixture.make(hand), prev = {}, tip = new Vector3();
    for (let i = 0; i <= fps * 4; i++) {
      const time = i / fps;
      f.skate(time * 6, 0, undefined, 0, { now: time, faceoff: 1, faceoffTechnique: technique });
      f.root.updateMatrixWorld(true);
      const points = { L: f.bones.HandL.getWorldPosition(new Vector3()), R: f.bones.HandR.getWorldPosition(new Vector3()), blade: f.bladeWorld(tip).clone() };
      if (time > 2) {
        const a = f.root.worldToLocal(new Vector3(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld));
        const b = f.root.worldToLocal(new Vector3(0, .5, 0).applyMatrix4(f.shaft.matrixWorld));
        for (const sd of ['L', 'R']) {
          const palm = f.root.worldToLocal((f.gloveModel[sd]?.contact ?? f.gloveGrp[sd].children[0]).getWorldPosition(new Vector3()));
          maxPalmGap = Math.max(maxPalmGap, segmentGap(palm, palm, a, b).distance);
        }
        maxBladeHeight = Math.max(maxBladeHeight, Math.abs(a.y));
      }
      if (time > 2) for (const key of Object.keys(points)) {
        const speed = points[key].distanceTo(prev[key]) * fps;
        if (key === 'blade') maxShaftSpeed = Math.max(maxShaftSpeed, speed); else maxHandSpeed = Math.max(maxHandSpeed, speed);
      }
      Object.assign(prev, points);
    }
    for (let i = 1; i <= fps; i++) {
      f.skate(0, 0, undefined, 0, { now: 4 + i / fps, faceoff: 0 });
      f.root.updateMatrixWorld(true);
      for (const sd of ['L', 'R']) {
        const hand = f.bones['Hand' + sd].getWorldPosition(new Vector3());
        maxReleaseSpeed = Math.max(maxReleaseSpeed, hand.distanceTo(prev[sd]) * fps);
        prev[sd] = hand;
      }
    }
    f.dispose();
  }
  assert.ok(maxHandSpeed < .01, `held-draw hands move ${maxHandSpeed} m/s`);
  assert.ok(maxShaftSpeed < .01, `held-draw blade moves ${maxShaftSpeed} m/s`);
  assert.ok(maxReleaseSpeed < 5.4, `release hand speed ${maxReleaseSpeed} m/s`);
  assert.ok(maxPalmGap < .08, `held draw palm off shaft: ${maxPalmGap}`);
  assert.ok(maxBladeHeight < .05, `held draw blade off ice: ${maxBladeHeight}`);
  console.log('PASS settled faceoff: both handedness, fore/backhand, 30/60/120 FPS', { maxHandSpeed, maxShaftSpeed, maxPalmGap, maxBladeHeight, maxReleaseSpeed });
} finally { await fixture.close(); }
