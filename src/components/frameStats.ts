/** Count only presented 3D frames, never shadow/reflection passes or MP4 export.
 * Per-canvas counters avoid adding the live arena underneath a replay to its FPS. */
let enabled = false, serial = 0;
let counts = new WeakMap<HTMLCanvasElement, { frames: number; source: number }>();
let latest: HTMLCanvasElement | null = null;
export function enableFrameStats(value: boolean) {
  enabled = value; counts = new WeakMap(); latest = null; serial = 0;
}
export function countRenderedFrame(element: HTMLCanvasElement) {
  if (!enabled) return;
  let counter = counts.get(element);
  if (!counter) { counter = { frames: 0, source: ++serial }; counts.set(element, counter); }
  counter.frames++; latest = element;
}
export function readFrameStats() {
  const replay = typeof document === 'undefined' ? null : document.querySelector<HTMLCanvasElement>('[data-replay-renderer="webgl"] canvas');
  const element = replay ?? latest;
  const counter = enabled && element?.isConnected ? counts.get(element) : undefined;
  return counter ? { ...counter, is3d: true } : { frames: 0, source: 0, is3d: false };
}
