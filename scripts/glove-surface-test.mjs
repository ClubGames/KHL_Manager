// node scripts/glove-surface-test.mjs — actual modelled shaft, not just its axis.
import assert from 'node:assert/strict';
import { DoubleSide, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { buildSkaterGlove } = await fixture.load('/src/components/gloveModel.ts');
  const { shaftGeometry } = await fixture.load('/src/components/stickModel.ts');
  const material = new MeshBasicMaterial({ side: DoubleSide }), geometries = [];
  let contacts = 0, minSurfaceGap = Infinity, maxSurfaceGap = 0, maxTipSpeed = 0, minPadGap = Infinity, maxNearestPadGap = 0;
  for (const fps of [30, 60, 120]) for (const side of ['L', 'R']) for (const tilt of [-.04, 0, .04]) for (const offset of [-.004, 0, .004]) {
    const model = buildSkaterGlove(side, material, material, g => { geometries.push(g); return g; });
    const group = new Group(); group.add(model.root);
    const shaft = new Mesh(shaftGeometry(1.48), material); geometries.push(shaft.geometry); shaft.scale.y = 1.48;
    shaft.rotation.x = Math.PI / 2 + tilt; shaft.position.copy(model.contact.position).add(new Vector3(offset, 0, 0)); group.add(shaft);
    group.rotation.y = .65; group.position.set(2, 0, -3); group.scale.setScalar(1.15); group.updateMatrixWorld(true);
    const previous = new Map();
    const last = Math.round(fps * 2 / 3);
    for (let frame = 0; frame <= last; frame++) {
      shaft.position.x = model.contact.position.x + offset + .0015 * Math.sin(frame / fps * 5);
      group.updateMatrixWorld(true);
      const originBefore = model.contact.getWorldPosition(new Vector3());
      model.setClosure(1, shaft, frame ? 1 / fps : -1); group.updateMatrixWorld(true);
      assert.ok(model.contact.getWorldPosition(new Vector3()).distanceTo(originBefore) < 1e-10, 'finger IK moved the grip landmark');
      for (const chain of model.digits) for (const digit of chain.digits) {
        const container = chain.mesh.parent, tip = container.localToWorld(digit.tip.clone());
        const l1 = digit.base.distanceTo(digit.elbow), l2 = digit.elbow.distanceTo(digit.tip);
        assert.ok(Math.abs(l1 - digit.base.distanceTo(digit.restElbow)) < 1e-7 && Math.abs(l2 - digit.restElbow.distanceTo(digit.restTip)) < 1e-7, 'finger stretched');
        if (previous.has(digit)) maxTipSpeed = Math.max(maxTipSpeed, tip.distanceTo(previous.get(digit)) * fps / 1.15);
        previous.set(digit, tip);
        if (frame !== last || !digit.touching) continue;
        const a = new Vector3(0, -.5, 0).applyMatrix4(shaft.matrixWorld), axis = new Vector3(0, 1, 0).transformDirection(shaft.matrixWorld);
        const centre = a.clone().addScaledVector(axis, tip.clone().sub(a).dot(axis));
        const hits = new Raycaster(tip, centre.sub(tip).normalize()).intersectObject(shaft, false);
        assert.ok(hits.length, 'reported contact has no shaft surface');
        const gap = hits[0].distance / 1.15;
        minSurfaceGap = Math.min(minSurfaceGap, gap); maxSurfaceGap = Math.max(maxSurfaceGap, gap); contacts++;
      }
    }
    // Check the displayed link vertices against the real closed shaft mesh.
    // Odd/even ray crossings identify an interior point, independent of axis alignment.
    let penetrations = 0, nearestPadGap = Infinity;
    for (const chain of model.digits) {
      const positions = chain.mesh.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        const p = chain.mesh.localToWorld(new Vector3().fromBufferAttribute(positions, i));
        const shaftOrigin = new Vector3(0, -.5, 0).applyMatrix4(shaft.matrixWorld);
        const shaftAxis = new Vector3(0, 1, 0).transformDirection(shaft.matrixWorld);
        const towards = shaftOrigin.addScaledVector(shaftAxis, p.clone().sub(shaftOrigin).dot(shaftAxis)).sub(p).normalize();
        const surface = new Raycaster(p, towards).intersectObject(shaft, false)[0];
        if (surface) nearestPadGap = Math.min(nearestPadGap, surface.distance / 1.15);
        const hits = new Raycaster(p, new Vector3(.823, .317, .471).normalize()).intersectObject(shaft, false);
        const unique = hits.filter((h, j) => !j || h.distance - hits[j - 1].distance > 1e-7);
        if (unique.length % 2) penetrations++;
      }
    }
    minPadGap = Math.min(minPadGap, nearestPadGap); maxNearestPadGap = Math.max(maxNearestPadGap, nearestPadGap);
    assert.equal(penetrations, 0, `${side} tilt ${tilt} offset ${offset}: finger padding enters shaft`);
    for (let frame = 0; frame < 30; frame++) {
      shaft.position.x = model.contact.position.x + (frame < 15 ? .2 : offset);
      group.updateMatrixWorld(true); model.setClosure(1, shaft, 1 / fps);
      for (const chain of model.digits) for (const digit of chain.digits) {
        const tip = chain.mesh.parent.localToWorld(digit.tip.clone());
        maxTipSpeed = Math.max(maxTipSpeed, tip.distanceTo(previous.get(digit)) * fps / 1.15);
        previous.set(digit, tip);
        if (frame < 15) assert.equal(digit.touching, false, 'out-of-reach shaft cannot be labelled as finger contact');
      }
    }
    const frozen = model.digits.flatMap(c => c.digits.map(d => d.tip.toArray()));
    shaft.position.x += .1; group.updateMatrixWorld(true); model.setClosure(1, shaft, 0);
    assert.deepEqual(model.digits.flatMap(c => c.digits.map(d => d.tip.toArray())), frozen, 'paused finger IK changed');
  }
  assert.ok(contacts >= 180, `too few fingers reached the real surface: ${contacts}`);
  assert.ok(minSurfaceGap > .005 && maxSurfaceGap < .012, `unexpected fingertip centre clearance ${minSurfaceGap}/${maxSurfaceGap}`);
  assert.ok(minPadGap > .0008 && maxNearestPadGap < .004, `padding must meet the shaft surface without entering: ${minPadGap}/${maxNearestPadGap}`);
  assert.ok(maxTipSpeed < .451, `local finger IK snapped: ${maxTipSpeed}`);
  geometries.forEach(g => g.dispose()); material.dispose();

  // A dropped glove is a frozen snapshot, not a shared deforming geometry.
  for (const hand of ['L', 'R']) {
    const f = fixture.make(hand);
    for (let i = 0; i <= 120; i++) f.skate(0, .4, undefined, 0, { now: i / 60, reach: new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: 1 });
    for (const sd of ['L', 'R']) {
      const touching = f.gloveModel[sd].digits.flatMap(g => g.digits).filter(d => d.touching).length;
      assert.ok(touching >= 3, `${hand}/${sd}: displayed carry has only ${touching} fitted digits`);
    }
    const skin = f.handSkin[0], indexBuffer = skin.mesh.geometry.index, covered = skin.mesh.geometry.drawRange.count;
    const other = fixture.make(hand), untouched = Array.from(other.handSkin[0].mesh.geometry.index.array);
    f.setBare({ gloves: [true, false] });
    const oneBare = skin.mesh.geometry.drawRange.count;
    assert.ok(oneBare > covered && !f.gloveGrp.L.visible && f.gloveGrp.R.visible);
    f.setBare({ gloves: [true, true] });
    assert.ok(skin.mesh.geometry.drawRange.count > oneBare, 'bare-hand skin not restored');
    f.setBare(null); assert.equal(skin.mesh.geometry.drawRange.count, covered);
    assert.equal(skin.mesh.geometry.index, indexBuffer, 'equipment toggles must reuse the GPU index buffer');
    assert.deepEqual(Array.from(other.handSkin[0].mesh.geometry.index.array), untouched, 'shared template or another player was modified');
    other.dispose();
    const clone = f.gearClone('gloveL'), copies = []; clone.traverse(m => { if (m.isMesh && m.userData.ownGeometry) copies.push(m); });
    assert.equal(copies.length, 2, 'both articulated meshes need frozen geometry');
    const snapshot = copies.map(m => Array.from(m.geometry.attributes.position.array));
    for (let i = 121; i <= 150; i++) f.skate(0, 0, undefined, 0, { now: i / 60, noStick: true });
    copies.forEach((m, i) => { assert.deepEqual(Array.from(m.geometry.attributes.position.array), snapshot[i]); m.geometry.dispose(); });
    f.dispose();
  }
  console.log({ contacts, minSurfaceGap, maxSurfaceGap, minPadGap, maxNearestPadGap, maxTipSpeed });
  console.log('✓ real shaft surface, five independent fixed-length digits, no sampled link penetration, transformed parents and frozen dropped-glove geometry');
} finally { await fixture.close(); }
