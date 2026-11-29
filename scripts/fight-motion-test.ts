// A fight in the 3D match (fightMotion.ts, fightGear.ts): the choreography the same on both screens (from the two
// ids and who wins), the stick and the gloves off before the fists go up, the winner landing more and the last
// punch, a helmet pulled off by one man only (and no punch thrown with the hand that is up on it), the punch landing
// snapping the other man's head; what falls on the ice lands on it (never under it), slides a little and stops, and a
// replay that jumps back before the drop takes it away again.
// The poses on the real figure and the live scene: .arena probes (see the PR).
// Run: npx tsx scripts/fight-motion-test.ts
import assert from 'node:assert/strict';
import * as T from 'three';
import { FIGHT_DUR, FIGHT_KO, PUNCH, fightPlan, fightPose } from '../src/components/fightMotion';
import { FightGear } from '../src/components/fightGear';

let pass = 0;
const test = (name: string, fn: () => void) => { fn(); pass++; console.log('✓', name); };
const IDS = Array.from({ length: 40 }, (_, i) => `${i % 2}~club-${String(i).padStart(2, '0')}`);
const pairs = IDS.slice(0, 20).map((a, i) => [a, IDS[20 + i]] as const);

test('the same fight from the same ids and winner (both screens), different fights for different pairs', () => {
  const [a, b] = pairs[0];
  assert.deepEqual(fightPlan(a, b, true), fightPlan(a, b, true));
  assert.deepEqual(fightPose(fightPlan(a, b, true), fightPlan(b, a, false), 2.7, true), fightPose(fightPlan(a, b, true), fightPlan(b, a, false), 2.7, true));
  const firsts = new Set(pairs.map(([x, y]) => fightPlan(x, y, true).punches.map(p => p.t.toFixed(2)).join()));
  assert.ok(firsts.size > 15, `only ${firsts.size} different fights`);
  const righties = pairs.filter(([x, y]) => fightPlan(x, y, true).righty).length;
  assert.ok(righties >= 12 && righties < 20, `${righties}/20 righties (most, not all)`);
});

test('the stick first, then the gloves, then the fists up and the jersey grabbed — all before the first real punch', () => {
  for (const [a, b] of pairs) for (const win of [true, false]) {
    const p = fightPlan(a, b, win);
    assert.ok(p.stick > 0 && p.stick < p.gloves[0] && p.gloves[0] < p.gloves[1] && p.gloves[1] < p.guard && p.guard < p.grab, JSON.stringify(p));
    const real = p.punches.filter(x => x.kind !== 'jab');
    assert.ok(real.length >= 2 && real[0].t > p.grab, `${a}: ${JSON.stringify(real)}`);
    for (let i = 1; i < p.punches.length; i++) assert.ok(p.punches[i].t - p.punches[i - 1].t >= PUNCH.wind + PUNCH.strike + PUNCH.back, 'punches overlap');
    assert.ok(p.punches.every(x => x.t < FIGHT_KO), 'a punch after the KO');
    const before = fightPose(p, fightPlan(b, a, !win), p.stick - .01, win), after = fightPose(p, fightPlan(b, a, !win), p.gloves[1] + .01, win);
    assert.ok(!before.stickOff && !before.gloveOff[0] && after.stickOff && after.gloveOff[0] && after.gloveOff[1]);
    assert.ok(fightPose(p, fightPlan(b, a, !win), Math.min(p.grab + .4, (p.pull ?? 9) - .4), win).grab > .9);
  }
});

test('the winner throws and lands more, and lands the last punch just before the KO', () => {
  let wl = 0, ll = 0;
  for (const [a, b] of pairs) {
    const w = fightPlan(a, b, true), l = fightPlan(b, a, false);
    const last = w.punches[w.punches.length - 1];
    assert.ok(last.land && FIGHT_KO - last.t < .3, JSON.stringify(last));
    assert.ok(l.punches.every(p => p.t < last.t), 'the loser punching after the last one');
    wl += w.punches.filter(p => p.land).length; ll += l.punches.filter(p => p.land).length;
    // the winner stands over him after it, the arms down
    assert.ok(fightPose(w, l, FIGHT_DUR - .1, true).over > .95 && fightPose(l, w, FIGHT_DUR - .1, false).over === 0);
  }
  assert.ok(wl > 1.6 * ll, `landed ${wl} against ${ll}`);
});

test('a helmet off: pulled by one man, off the other one\'s head (seen the same by both); no punch with the hand on it', () => {
  let pulled = 0;
  for (const [a, b] of pairs) {
    const w = fightPlan(a, b, true), l = fightPlan(b, a, false);
    assert.ok(w.pull === null || l.pull === null, 'both pulling');
    const puller = w.pull !== null ? w : l.pull !== null ? l : null;
    if (!puller) continue;
    pulled++;
    const other = puller === w ? l : w, pw = puller === w;
    const t = puller.pull!;
    for (const p of puller.punches) assert.ok(p.t < t - .55 + PUNCH.strike || p.t >= t + .3, `punch at ${p.t} with the hand on the helmet (${t})`);
    // off the other's head (not his own), from just after the yank on
    assert.ok(!fightPose(other, puller, t - .1, !pw).helmetOff && fightPose(other, puller, t + .2, !pw).helmetOff);
    assert.ok(!fightPose(puller, other, FIGHT_DUR, pw).helmetOff);
    const at = fightPose(puller, other, t + .1, pw);
    assert.ok(at.pull > .9 && at.yank > .5 && at.grab < .1, JSON.stringify(at));
  }
  assert.ok(pulled >= 8 && pulled < 20, `${pulled}/20 helmets off (most fights, not all)`);
});

test('a punch landing snaps the other man\'s head (from the side it comes at), a miss does not', () => {
  for (const [a, b] of pairs) {
    const w = fightPlan(a, b, true), l = fightPlan(b, a, false);
    for (const p of w.punches) {
      const at = fightPose(l, w, p.t + .05, false);
      if (p.land) { assert.ok(at.hit > .9 && at.hitKind === p.kind, JSON.stringify([p, at.hit])); assert.equal(at.hitSide, w.righty ? 1 : -1); }
      else assert.ok(at.hit < .5 || l.punches.length === 0, 'a miss snapping the head');
      const thrown = fightPose(w, l, p.t, true).punch;
      assert.ok(thrown && thrown.kind === p.kind && thrown.ext > .99, 'the fist not out at the punch');
    }
  }
});

test('the gear on the ice: falls onto it (not into it), slides a little and stops; a jump back before the drop takes it', () => {
  const gear = new FightGear();
  const stick = new T.Group(); stick.add(new T.Mesh(new T.BoxGeometry(.03, 1.6, .05))); stick.position.set(2, .9, 0); stick.rotation.set(.3, 0, .2);
  const glove = new T.Group(); glove.add(new T.Mesh(new T.BoxGeometry(.14, .2, .26))); glove.position.set(2.2, 1.0, .3); glove.rotation.set(1.1, .4, 0);
  const helmet = new T.Group(); helmet.add(new T.Mesh(new T.SphereGeometry(.13, 12, 8))); helmet.position.set(2.1, 1.75, .1);
  gear.drop('a:stick', stick, 10, new T.Vector3(.45, -.3, 0), .8, 'flat');
  gear.drop('a:gloveL', glove, 10, new T.Vector3(0, -1.4, 1.15), 3);
  gear.drop('b:helmet', helmet, 10, new T.Vector3(-1.7, 1.3, .4), 4, 'any', .06);
  assert.equal(gear.size, 3);
  gear.drop('a:stick', stick.clone(), 10.5, new T.Vector3(5, 0, 0));
  assert.equal(gear.size, 3, 'dropped twice');
  const low = (o: T.Object3D) => { o.updateMatrixWorld(true); return new T.Box3().setFromObject(o).min.y; };
  for (let tau = 10; tau < 16; tau += .02) {
    gear.update(tau);
    for (const o of gear.group.children) assert.ok(low(o) > -.002, `under the ice at ${tau.toFixed(2)}: ${low(o)}`);
  }
  gear.update(16);
  // lying on the ice, the stick flat (its shaft along the ice), a few tens of cm from where it fell, at rest
  for (const o of gear.group.children) assert.ok(low(o) < .01, `floating: ${low(o)}`);
  const shaft = new T.Vector3(0, 1, 0).applyQuaternion(stick.quaternion);
  assert.ok(Math.abs(shaft.y) < .02, `the stick on end: ${shaft.y}`);
  assert.ok(Math.hypot(stick.position.x - 2, stick.position.z) < .4, 'slid too far');
  const p16 = helmet.position.clone(); gear.update(17); assert.ok(helmet.position.distanceTo(p16) < .01, 'still sliding');
  assert.ok(helmet.position.distanceTo(new T.Vector3(2.1, 0, .1)) > .3, 'the helmet not thrown');
  // the picture back before the helmet came off: gone (and back once the replay gets there again)
  gear.drop('b:helmet2', helmet.clone(), 16.5, new T.Vector3(1, 0, 0));
  gear.update(16.2);
  assert.ok(!gear.has('b:helmet2') && gear.has('a:stick') && gear.size === 3, JSON.stringify([gear.has('b:helmet'), gear.has('a:stick'), gear.size]));
  gear.clear();
  assert.equal(gear.size, 0); assert.equal(gear.group.children.length, 0);
});

console.log(`\n${pass} passed`);
