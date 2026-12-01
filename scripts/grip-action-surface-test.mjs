// Acceptance is the displayed glove surface, not merely a zero-distance IK target.
import assert from 'node:assert/strict';
import { Raycaster, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { GRIP_SCENARIOS, gripScenario } = await fixture.load('/scripts/fixtures/gripScenarios.ts');
  const { replayPoseSteps } = await fixture.load('/src/components/replayPlayback.ts');
  let vertices = 0, poses = 0, contacts = 0;
  const failures = [];
  for (const hand of ['R', 'L']) for (const [mode] of GRIP_SCENARIOS) for (const technique of mode === 'faceoff' ? ['forehand', 'backhand'] : ['forehand']) for (const at of [0, 1.43, 1.66, 1.95]) {
    const f = fixture.make(hand);
    for (const t of replayPoseSteps(null, at / 4, 4).times) f.skate(...gripScenario(mode, hand, t * 4, false, technique));
    f.root.updateMatrixWorld(true);
    const a = new Vector3(0, -.5, 0).applyMatrix4(f.shaft.matrixWorld), axis = new Vector3(0, 1, 0).transformDirection(f.shaft.matrixWorld);
    for (const sd of ['L', 'R']) {
      if (mode === 'oneHanded' && sd === hand) continue;
      const model = f.gloveModel[sd];
      let inside = 0, nearest = Infinity;
      for (const chain of model.digits) {
        const positions = chain.mesh.geometry.attributes.position;
        for (let i = 0; i < positions.count; i++) {
          const p = chain.mesh.localToWorld(new Vector3().fromBufferAttribute(positions, i));
          const toward = a.clone().addScaledVector(axis, p.clone().sub(a).dot(axis)).sub(p).normalize();
          const hit = new Raycaster(p, toward).intersectObject(f.shaft, false)[0];
          if (hit) nearest = Math.min(nearest, hit.distance);
          const hits = new Raycaster(p, new Vector3(.823, .317, .471).normalize()).intersectObject(f.shaft, false);
          const unique = hits.filter((h, j) => !j || h.distance - hits[j - 1].distance > 1e-7);
          if (unique.length % 2) inside++;
          vertices++;
        }
        contacts += chain.digits.filter(d => d.touching).length;
      }
      if (inside || nearest > .006) failures.push({ hand, mode, at, sd, inside, nearest });
    }
    poses++; f.dispose();
  }
  console.log({ vertices, poses, contacts, failures });
  assert.deepEqual(failures, [], 'finger pads must wrap the actual shaft surface without visible air or penetration');
  console.log('✓ actual displayed finger/thumb surfaces across ten actions, preparation/release/follow-through and both shot sides');
} finally { await fixture.close(); }
