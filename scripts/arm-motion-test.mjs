// Run: node scripts/arm-motion-test.mjs
// Time-domain regression tests for the display controller (no browser/GLB needed).
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
try {
  const { ArmMotion } = await server.ssrLoadModule('/src/components/armMotion.ts');
  let passed = 0;
  const test = (name, fn) => { fn(); passed++; console.log('✓', name); };
  const axis = new Vector3(0, 1, 0), identity = new Quaternion();
  const target = new Quaternion().setFromAxisAngle(axis, Math.PI * .9);
  const run = (fps, negate = false) => {
    const motion = new ArmMotion(), frames = [];
    motion.rotation('arm', identity, motion.begin(0));
    const goal = negate ? new Quaternion(-target.x, -target.y, -target.z, -target.w) : target;
    for (let i = 1; i <= fps * 2; i++) frames.push(motion.rotation('arm', goal, motion.begin(i / fps)));
    return frames;
  };
  test('a target discontinuity cannot instantly rotate an arm', () => {
    assert.ok(identity.angleTo(run(30)[0]) < .07);
  });
  test('joint speed and angular acceleration are bounded, including a 162 degree target change', () => {
    const frames = run(120);
    let previous = identity, previousSpeed = 0;
    for (const q of frames) {
      const speed = previous.angleTo(q) * 120;
      assert.ok(speed < 10.001, `speed ${speed}`);
      assert.ok(Math.abs(speed - previousSpeed) * 120 < 101, `acceleration ${Math.abs(speed - previousSpeed) * 120}`);
      previous = q; previousSpeed = speed;
    }
    assert.ok(previous.angleTo(target) < .001, 'must converge, not just freeze the arm');
  });
  test('quaternion sign changes never cause a wrist to turn the long way round', () => {
    const a = run(60), b = run(60, true);
    a.forEach((q, i) => assert.ok(q.angleTo(b[i]) < 1e-6));
  });
  test('30, 60 and 120 FPS give the same motion at shared timestamps', () => {
    const a = run(30), b = run(60), c = run(120);
    a.forEach((q, i) => {
      assert.ok(q.angleTo(b[i * 2 + 1]) < .001);
      assert.ok(q.angleTo(c[i * 4 + 3]) < .001);
    });
  });
  test('pause does not advance position, grip, or angular velocity', () => {
    const motion = new ArmMotion();
    motion.rotation('arm', identity, motion.begin(0));
    const dt = motion.begin(1 / 30), q = motion.rotation('arm', target, dt);
    const value = motion.scalar('grip', .5, dt, 7);
    const p = motion.point('hand', new Vector3(1, 1, 1), new Vector3(), dt);
    for (let i = 0; i < 30; i++) {
      const paused = motion.begin(1 / 30);
      assert.equal(paused, 0);
      assert.ok(q.angleTo(motion.rotation('arm', identity, paused)) < 1e-6);
      assert.equal(motion.scalar('grip', 1, paused, 7), value);
      assert.ok(p.distanceTo(motion.point('hand', new Vector3(9, 9, 9), new Vector3(), paused)) < 1e-12);
    }
  });
  test('grip release and hand translation have bounded speed, not frame-based lerps', () => {
    const motion = new ArmMotion();
    motion.begin(0); motion.scalar('grip', 0, -1, 7);
    motion.point('hand', new Vector3(), new Vector3(), -1);
    let previous = 0, point = new Vector3();
    for (let i = 1; i <= 120; i++) {
      const dt = motion.begin(i / 120), value = motion.scalar('grip', 1, dt, 7);
      const next = motion.point('hand', new Vector3(1, 0, 0), point, dt);
      assert.ok(Math.abs(value - previous) / dt < 7.001);
      assert.ok(next.distanceTo(point) / dt < 4.501);
      previous = value; point = next;
    }
    assert.ok(Math.abs(previous - 1) < .001);
    assert.ok(point.distanceTo(new Vector3(1, 0, 0)) < .001);
  });
  test('moving contact feed-forward reduces lag without relaxing speed/acceleration limits', () => {
    const run = (tracking, fps) => {
      const m = new ArmMotion(); let p = new Vector3(), previousVelocity = new Vector3();
      m.point('grip', p, p, m.begin(0), tracking);
      for (let i = 1; i <= fps * 2; i++) {
        const target = new Vector3(i / fps, 0, 0), next = m.point('grip', target, p, m.begin(i / fps), tracking);
        const velocity = next.clone().sub(p).multiplyScalar(fps);
        assert.ok(velocity.length() < 4.501 && velocity.distanceTo(previousVelocity) * fps < 60.01);
        p = next; previousVelocity = velocity;
      }
      return 2 - p.x;
    };
    for (const fps of [30, 60, 120]) assert.ok(run(true, fps) < run(false, fps) * .85);
    const m = new ArmMotion(), zero = new Vector3();
    m.point('p', zero, zero, m.begin(0), true);
    const at = m.point('p', new Vector3(1, 0, 0), zero, m.begin(.1), true);
    assert.ok(m.point('p', new Vector3(-99, 0, 0), zero, m.begin(.1), true).distanceTo(at) < 1e-12);
    m.reset(); assert.ok(m.point('p', zero, zero, m.begin(0), true).length() < 1e-12);
  });
  test('collision feedback discards momentum into the constraint instead of kicking out next frame', () => {
    const motion = new ArmMotion();
    motion.rotation('arm', identity, motion.begin(0));
    for (let i = 1; i <= 30; i++) {
      motion.rotation('arm', target, motion.begin(i / 30));
      motion.accept('arm', identity); // blocked by the contact plane
    }
    const released = motion.rotation('arm', target, motion.begin(31 / 30));
    assert.ok(identity.angleTo(released) < .07, 'stored inward velocity must not be released as a snap');
  });
  test('planted hold preserves the pose, advances the clock and releases without old momentum', () => {
    const motion = new ArmMotion();
    motion.rotation('arm', identity, motion.begin(0));
    const before = motion.rotation('arm', target, motion.begin(.1));
    motion.hold(10);
    assert.ok(motion.isPaused(10));
    const held = motion.rotation('arm', target, motion.begin(10));
    assert.ok(before.angleTo(held) < 1e-6, 'holding must not reset a pose to the target');
    const resumed = motion.rotation('arm', target, motion.begin(10 + 1 / 60));
    assert.ok(before.angleTo(resumed) < .04, 'resume starts at rest rather than releasing stored angular velocity');
  });
  test('rewinds, large time skips and reset discard stale momentum', () => {
    const motion = new ArmMotion();
    motion.rotation('arm', identity, motion.begin(1));
    motion.rotation('arm', target, motion.begin(1.1));
    for (const now of [0, 10]) {
      assert.ok(identity.angleTo(motion.rotation('arm', identity, motion.begin(now))) < 1e-6);
    }
    motion.reset();
    assert.ok(target.angleTo(motion.rotation('arm', target, motion.begin(10))) < 1e-6);
  });
  console.log(`\n${passed} arm motion tests passed`);
} finally { await server.close(); }
