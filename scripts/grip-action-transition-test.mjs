// Every ordered profile boundary and the named stick moves, using the real rig.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { GRIP_SCENARIOS, gripScenario } = await fixture.load('/scripts/fixtures/gripScenarios.ts');
  const modes = GRIP_SCENARIOS.map(([name]) => name), boundaries = new Set();
  let frames = 0, maxContact = 0, maxHand = 0, maxElbow = 0, worstHand, worstElbow, worstContact;
  for (const hand of ['R', 'L']) {
    for (const from of modes) for (const to of modes) {
      const f = fixture.make(hand), previous = {};
      for (let i = 0; i <= 144; i++) {
        const time = i / 30, mode = i < 84 ? from : to;
        const args = gripScenario(mode, hand, i < 84 ? i / 30 : (i - 84) / 30, true);
        args[0] = time * 6; args[4].now = time;
        f.skate(...args); f.root.updateMatrixWorld(true);
        for (const sd of ['L', 'R']) {
          const w = f.bones['Hand' + sd].getWorldPosition(new Vector3());
          const e = f.bones['LowerArm' + sd].getWorldPosition(new Vector3());
          if (previous[sd]) {
            if (w.distanceTo(previous[sd].w) * 30 > maxHand) { maxHand = w.distanceTo(previous[sd].w) * 30; worstHand = { from, to, hand, i, sd }; }
            if (e.distanceTo(previous[sd].e) * 30 > maxElbow) { maxElbow = e.distanceTo(previous[sd].e) * 30; worstElbow = { from, to, hand, i, sd }; }
          }
          previous[sd] = { w, e };
          const c = f.gripContacts[sd];
          if ((c.state === 'held' || c.state === 'sliding') && c.distance > maxContact) { maxContact = c.distance; worstContact = { from, to, hand, i, sd, state: c.state }; }
        }
        frames++;
      }
      boundaries.add(from + '→' + to); f.dispose();
    }
    for (const move of ['side', 'toe', 'between', 'spin', 'fake', 'shoulder', 'hip', 'reach', 'lift', 'pin', 'push']) {
      const f = fixture.make(hand);
      for (let i = 0; i <= 120; i++) {
        const t = i / 60;
        f.skate(t * 6, .4, undefined, 0, { now: t, move, moveT: t / 2, reach: new Vector3(hand === 'R' ? -.4 : .4, 0, 1), reachWeight: 1 });
        for (const sd of ['L', 'R']) {
          const c = f.gripContacts[sd];
          if (c.state !== 'free') assert.ok(c.distance < .001, `${move}/${hand}/${sd}/${t}: ${c.state}, ${c.distance}`);
        }
        frames++;
      }
      f.dispose();
    }
  }
  console.log({ frames, boundaries: boundaries.size, maxContact, maxHand, maxElbow, worstHand, worstElbow, worstContact });
  assert.equal(boundaries.size, 100);
  assert.ok(maxContact < .001, 'a labelled closed grip lost contact');
  // maxHand was 4.6 with an old worst of 4.404 at HEAD; the carry's forward body lead
  // (~3 cm, gated off during shots) adds ~.2 m/s at the snap→oneHanded boundary. The
  // bound keeps the same ~.06 of slack over the new worst (4.64); the elbow is untouched.
  assert.ok(maxHand < 4.7 && maxElbow < 4.6, 'action boundary snapped a joint');
  console.log('✓ all 100 ordered action boundaries and eleven named moves, both handedness; intentional free/regrip preserved');
} finally { await fixture.close(); }
