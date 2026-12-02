import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
const saved = globalThis.document;
try {
  const { enableFrameStats, countRenderedFrame, readFrameStats } = await server.ssrLoadModule('/src/components/frameStats.ts');
  const { defaultSettings, sanitizeSettings } = await server.ssrLoadModule('/src/game/settings.ts');
  assert.equal(defaultSettings().showFps, false);
  for (const raw of [null, {}, { showFps: 'true' }, { showFps: 1 }]) assert.equal(sanitizeSettings(raw).showFps, false);
  assert.equal(sanitizeSettings({ showFps: true }).showFps, true);
  const live = { isConnected: true }, replay = { isConnected: true };
  let foreground = null;
  globalThis.document = { querySelector: () => foreground };
  const zero = { frames: 0, source: 0, is3d: false };
  countRenderedFrame(live); assert.deepEqual(readFrameStats(), zero);
  enableFrameStats(true);
  countRenderedFrame(live); countRenderedFrame(live);
  assert.deepEqual(readFrameStats(), { frames: 2, source: 1, is3d: true });
  countRenderedFrame(replay); foreground = replay;
  countRenderedFrame(live); countRenderedFrame(live);
  assert.deepEqual(readFrameStats(), { frames: 1, source: 2, is3d: true }, 'replay FPS excludes arena underneath');
  countRenderedFrame(replay); assert.equal(readFrameStats().frames, 2);
  replay.isConnected = false; foreground = null; countRenderedFrame(live);
  assert.deepEqual(readFrameStats(), { frames: 5, source: 1, is3d: true });
  live.isConnected = false; assert.deepEqual(readFrameStats(), zero);
  enableFrameStats(false); countRenderedFrame(replay); assert.deepEqual(readFrameStats(), zero);
  console.log('PASS FPS: defaults/sanitization, actual per-canvas frames, foreground replay, detached canvas, zero sampling while disabled');
} finally { globalThis.document = saved; await server.close(); }
