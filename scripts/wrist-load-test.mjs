// Run: node scripts/wrist-load-test.mjs. A desired 40 cm gap is not proof of
// a usable wrist-shot pose: inspect the gloves AFTER presentation corrections.
import assert from 'node:assert/strict';
import { Group, Vector3, Quaternion } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { WINDUP, FOLLOW, releaseAt } = await fixture.load('/src/components/replayMotion.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  let frames = 0, minLoadedGap = Infinity, maxLoadedSeparation = 0, maxLoadedAxisAngle = 0;
  for (const hand of ['L', 'R']) for (const fps of [30, 60, 120]) {
    const f = fixture.make(hand), parent = new Group();
    parent.position.set(3, 0, -2); parent.rotation.y = .65; parent.scale.setScalar(1.15); parent.add(f.root);
    const plan = { releases: [{ id: 'p', t: 1.6 / 4, kind: 'wrist', windup: WINDUP.wrist, follow: FOLLOW.wrist }], touches: [], saves: new Map() };
    const topSd = hand === 'R' ? 'L' : 'R';
    const P = name => f.root.worldToLocal(f.bones[name].getWorldPosition(new Vector3()));
    const palm = sd => f.root.worldToLocal(f.gloveGrp[sd].children[0].getWorldPosition(new Vector3()));
    for (let i = 0; i <= fps * 3; i++) {
      const time = i / fps, r = releaseAt(plan, 'p', time / 4, 4);
      const shot = r && r.s >= -1 && r.s <= 1.9 ? r.s : undefined;
      parent.updateMatrixWorld(true);
      f.skate(time * 6, .4, shot, 0, { now: time, kind: 'wrist', reach: new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: 1 });
      f.root.updateMatrixWorld(true);
      // Peak load immediately before the forward sweep (same interval at all FPS).
      if (time >= 1.44 && time <= 1.5) {
        const [a, b] = [-.5, .5].map(y => f.root.worldToLocal(new Vector3(0, y, 0).applyMatrix4(f.shaft.matrixWorld)));
        const dir = b.clone().sub(a).normalize(), top = palm(topSd), low = palm(hand);
        minLoadedGap = Math.min(minLoadedGap, Math.abs(top.clone().sub(low).dot(dir)));
        maxLoadedSeparation = Math.max(maxLoadedSeparation, segmentGap(low, low, a, b).distance);
        for (const sd of [topSd, hand]) {
          const q = f.root.getWorldQuaternion(new Quaternion()).invert().multiply(f.gloveGrp[sd].getWorldQuaternion(new Quaternion()));
          const axis = new Vector3(0, 0, 1).applyQuaternion(q);
          const angle = Math.acos(Math.min(1, Math.abs(axis.dot(dir))));
          maxLoadedAxisAngle = Math.max(maxLoadedAxisAngle, angle);
        }
        assert.ok(top.z - P('Chest').z > .16 && low.z - P('Chest').z > .12, `${hand} ${fps}: working hands tucked into torso`);
      }
      frames++;
    }
    f.dispose();
  }
  console.log({ frames, minLoadedGap, maxLoadedSeparation, maxLoadedAxisAngle });
  assert.ok(minLoadedGap > .21, `loaded grip collapsed: ${minLoadedGap}`);
  assert.ok(maxLoadedSeparation < .001, `lower glove misses loaded shaft: ${maxLoadedSeparation}`);
  // Shaft alignment is necessary, but does NOT validate palm roll/thumb anatomy.
  assert.ok(maxLoadedAxisAngle < .001, `displayed glove axis turned across shaft: ${maxLoadedAxisAngle}`);
  console.log('✓ wrist load keeps both hands in front, separated and oriented along the displayed shaft, both hands at 30/60/120 FPS');
} finally { await fixture.close(); }
