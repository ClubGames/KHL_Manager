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
      // Include cuff and fixed back/knuckle padding, not just articulated tips.
      const meshes = []; model.root.traverse(o => { if (o.isMesh) meshes.push(o); });
      for (const mesh of meshes) {
        const positions = mesh.geometry.attributes.position;
        for (let i = 0; i < positions.count; i++) {
          const p = mesh.localToWorld(new Vector3().fromBufferAttribute(positions, i));
          const toward = a.clone().addScaledVector(axis, p.clone().sub(a).dot(axis)).sub(p).normalize();
          const hit = new Raycaster(p, toward).intersectObject(f.shaft, false)[0];
          if (hit) nearest = Math.min(nearest, hit.distance);
          const hits = new Raycaster(p, new Vector3(.823, .317, .471).normalize()).intersectObject(f.shaft, false);
          const unique = hits.filter((h, j) => !j || h.distance - hits[j - 1].distance > 1e-7);
          if (unique.length % 2) inside++;
          vertices++;
        }
      }
      // Reciprocal rays find face-interior contact, not just glove vertices
      // (a rolled rectangular section can meet the middle of a broad pad).
      const grip = model.contact.getWorldPosition(new Vector3());
      const radial = new Vector3(1, 0, 0).addScaledVector(axis, -axis.x).normalize();
      for (let along = -.06; along <= .0601; along += .015) for (let turn = 0; turn < 24; turn++) {
        const centre = a.clone().addScaledVector(axis, grip.clone().sub(a).dot(axis) + along);
        const outward = radial.clone().applyAxisAngle(axis, turn * Math.PI / 12);
        const surface = new Raycaster(centre.clone().addScaledVector(outward, .12), outward.clone().negate(), 0, .12).intersectObject(f.shaft, false)[0];
        if (!surface) continue;
        const hit = new Raycaster(surface.point, outward, 1e-6, .006).intersectObjects(meshes, false)[0];
        if (hit) nearest = Math.min(nearest, hit.distance);
      }
      contacts += model.digits.reduce((sum, c) => sum + c.digits.filter(d => d.touching).length, 0);
      if (inside || nearest > .006) failures.push({ hand, mode, at, sd, inside, nearest });
    }
    poses++; f.dispose();
  }
  console.log({ vertices, poses, contacts, failures });
  assert.deepEqual(failures, [], 'glove surfaces must wrap the actual shaft surface without visible air or penetration');
  console.log('✓ actual displayed full-glove surfaces across ten actions, preparation/release/follow-through and both shot sides');
} finally { await fixture.close(); }
