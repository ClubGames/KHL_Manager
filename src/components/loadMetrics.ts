/** Load-metric sampling for the F12 performance overlay.
 *
 * The render loop reports one sample per presented 3D frame; the overlay
 * aggregates them into a rolling display and can record a time-stamped
 * fragment for later analysis of what causes FPS drops.
 */

export type LoadSample = {
  /** Wall-clock timestamp (ms, performance.now()). */
  t: number;
  /** Frame delta in ms (1000 / fps). */
  dt: number;
  /** FPS derived from dt. */
  fps: number;
  /** 3D frames presented so far (since enableFrameStats). */
  frames3d: number;
  /** Which canvas source is active. */
  source: number;
  /** True when a 3D scene is rendering. */
  is3d: boolean;
  /** Renderer draw calls this frame (Three.js renderer.info.render.calls). */
  drawCalls: number;
  /** Triangles rendered this frame. */
  triangles: number;
  /** Lines rendered this frame. */
  lines: number;
  /** Points rendered this frame. */
  points: number;
  /** Geometries held in memory (Three.js renderer.info.memory.geometries). */
  geometries: number;
  /** Textures held in memory. */
  textures: number;
  /** Active pixel-ratio (device pixel ratio the renderer is using). */
  pixelRatio: number;
  /** Adaptive-governor state: current ratio floor. */
  governorRatio: number;
  /** Load phase reported by the scene: 0 = steady play, >0 = a heavy phase (a transition,
   * figures attaching, the entrance/post-match show, a replay). */
  load: number;
  /** Canvas backing-store width in pixels. */
  canvasW: number;
  /** Canvas backing-store height in pixels. */
  canvasH: number;
};

/** Build a load sample from the renderer and current frame stats.
 * Called by the render loop after each presented frame. */
export function buildLoadSample(renderer: {
  info: { render: { calls: number; triangles: number; lines: number; points: number }; memory: { geometries: number; textures: number } };
  getPixelRatio(): number; domElement: { width: number; height: number };
}, now: number, frames3d: number, source: number, is3d: boolean, dt: number, governorRatio = 0, load = 0): LoadSample {
  const r = renderer.info.render, m = renderer.info.memory;
  return {
    t: now, dt, fps: dt > 0 ? 1000 / dt : 0,
    frames3d, source, is3d,
    drawCalls: r.calls, triangles: r.triangles, lines: r.lines, points: r.points,
    geometries: m.geometries, textures: m.textures,
    pixelRatio: renderer.getPixelRatio(), governorRatio, load,
    canvasW: renderer.domElement.width, canvasH: renderer.domElement.height,
  };
}

type Listener = (s: LoadSample) => void;

let enabled = false;
let latest: LoadSample | null = null;
const listeners = new Set<Listener>();

/** Called by the render loop after each presented frame. */
export function recordLoadSample(s: LoadSample) {
  latest = s;
  if (enabled) for (const l of listeners) l(s);
}

export function enableLoadMetrics(value: boolean) {
  enabled = value;
}

export function subscribeLoadMetrics(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getLatestLoadSample(): LoadSample | null {
  return latest;
}

// ── Recording ──────────────────────────────────────────────────────────────

type RecordedSample = { t: number; dt: number; fps: number; frames3d: number; is3d: boolean; drawCalls: number; triangles: number; geometries: number; textures: number; pixelRatio: number; canvasW: number; canvasH: number; load: number };

let recording = false;
let recorded: RecordedSample[] = [];
let recordStart = 0;
let recordListener: ((s: LoadSample) => void) | null = null;

export function startRecording(): boolean {
  if (recording) return false;
  recorded = [];
  recordStart = latest?.t ?? performance.now();
  recording = true;
  recordListener = (s: LoadSample) => {
    recorded.push({
      t: s.t, dt: s.dt, fps: s.fps, frames3d: s.frames3d, is3d: s.is3d,
      drawCalls: s.drawCalls, triangles: s.triangles, geometries: s.geometries,
      textures: s.textures, pixelRatio: s.pixelRatio, canvasW: s.canvasW, canvasH: s.canvasH,
      load: s.load,
    });
  };
  subscribeLoadMetrics(recordListener);
  return true;
}

export function stopRecording(): RecordedSample[] | null {
  if (!recording) return null;
  recording = false;
  if (recordListener) { subscribeLoadMetrics(recordListener); recordListener = null; }
  return recorded.slice();
}

export function isRecording(): boolean {
  return recording;
}

export function getRecordDuration(): number {
  return recording ? (latest?.t ?? performance.now()) - recordStart : recorded.length ? (recorded[recorded.length - 1].t - recordStart) : 0;
}

/** Export the recorded fragment as a JSON blob for download. */
export function exportRecording(): { data: string; filename: string } {
  const meta = {
    startTime: recordStart,
    durationMs: getRecordDuration(),
    sampleCount: recorded.length,
    fpsAvg: recorded.length ? (recorded.reduce((a, s) => a + s.fps, 0) / recorded.length) : 0,
    fpsMin: recorded.length ? Math.min(...recorded.map(s => s.fps)) : 0,
    fpsMax: recorded.length ? Math.max(...recorded.map(s => s.fps)) : 0,
    dtMax: recorded.length ? Math.max(...recorded.map(s => s.dt)) : 0,
    maxDrawCalls: recorded.length ? Math.max(...recorded.map(s => s.drawCalls)) : 0,
    maxTriangles: recorded.length ? Math.max(...recorded.map(s => s.triangles)) : 0,
    maxLoad: recorded.length ? Math.max(...recorded.map(s => s.load)) : 0,
  };
  return {
    data: JSON.stringify({ meta, samples: recorded }, null, 2),
    filename: `load-fragment-${new Date(recordStart).toISOString().replace(/[:.]/g, '-')}.json`,
  };
}
