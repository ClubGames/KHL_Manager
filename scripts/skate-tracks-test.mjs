import assert from 'node:assert/strict';
import { Vector3, Group } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { SkateTracks } = await fixture.load('/src/components/skateTracks.ts');
  const t = new SkateTracks(8), v = new Vector3();
  const sample = (x, y, z, time, id = 'L') => t.sample(id, v.set(x, y, z), time);
  sample(0, 0, 0, 0); sample(.3, 0, 0, .05); t.flush();
  assert.equal(t.geometry.drawRange.count, 2);
  const data = t.geometry.attributes.position.array;
  assert.ok(Math.abs(data[3] - .3) < 1e-6 && data[0] === 0, 'endpoints at supplied steel contacts');
  sample(.5, 0, 0, .05); t.flush(); assert.equal(t.geometry.drawRange.count, 2, 'pause adds no segments');
  sample(.6, .2, 0, .1); sample(.9, 0, 0, .15); t.flush(); assert.equal(t.geometry.drawRange.count, 2, 'lifted skate breaks trail');
  sample(8, 0, 0, .2); t.flush(); assert.equal(t.geometry.drawRange.count, 2, 'teleport cannot draw across ice');
  sample(8.3, 0, 0, .25); t.flush(); assert.equal(t.geometry.drawRange.count, 4);
  sample(9, 0, 0, .01); t.flush(); assert.equal(t.geometry.drawRange.count, 4, 'reverse time never joins endpoints');
  sample(30, 0, 15, .1, 'R'); sample(29.8, 0, 15, .15, 'R'); t.flush(); assert.equal(t.geometry.drawRange.count, 4, 'outside rounded corner');
  for (let i = 0; i < 100; i++) sample(-15 + i * .2, 0, 0, 1 + i * .05, 'pool');
  t.flush(); assert.equal(t.geometry.drawRange.count, 16); assert.equal(data.length, 48, 'bounded memory');
  t.clear(); assert.equal(t.geometry.drawRange.count, 0);
  for (const hand of ['L', 'R']) {
    const f = fixture.make(hand), parent = new Group(); parent.add(f.root);
    parent.position.set(3, 0, -2); parent.rotation.y = .7;
    let contacts = 0;
    for (let i = 0; i < 120; i++) {
      parent.position.x = 3 + i / 30;
      f.skate(i * .1, .65, undefined, 0, { now: i / 60 });
      for (const side of ['L', 'R']) {
        const foot = f.skateContactWorld(side, v);
        assert.ok(foot.toArray().every(Number.isFinite));
        // Independently inspect the actual steel mesh, not a bone-centre estimate.
        const steel = f.skateSteel[side];
        const expected = steel.localToWorld(new Vector3(0, -.02, 0));
        assert.ok(foot.distanceTo(expected) < 1e-9);
        if (foot.y <= .055 && foot.y >= -.035) contacts++;
        t.sample(hand + side, foot, i / 60);
      }
    }
    assert.ok(contacts > 20, `real rig ${hand}: skate contacts must reach the ice (${contacts})`);
    t.flush(); assert.ok(t.geometry.drawRange.count > 0);
    f.dispose(); t.clear();
  }
  t.dispose();
  console.log('PASS skate trails: real posed steel contacts (both handedness), pause/lift/seek/teleport/corners, bounded pool and disposal');
} finally { await fixture.close(); }
