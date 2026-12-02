import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fullscreenElement } from '../fullscreen';
import { useSettings } from '../game/settings';
import { enableFrameStats, readFrameStats } from './frameStats';

/** No React state churn per frame; one text update every half second, nothing when disabled. */
export function FpsOverlay() {
  const { showFps } = useSettings();
  const ref = useRef<HTMLOutputElement>(null);
  const [target, setTarget] = useState<Element | null>(null);
  useEffect(() => {
    enableFrameStats(showFps);
    if (!showFps) return;
    const fullscreen = () => setTarget(fullscreenElement() ?? document.body);
    fullscreen();
    document.addEventListener('fullscreenchange', fullscreen);
    document.addEventListener('webkitfullscreenchange', fullscreen);
    let raf = 0, start = performance.now(), uiFrames = 0, previous = 0, source = 0;
    const reset = () => { start = performance.now(); uiFrames = 0; const s = readFrameStats(); previous = s.frames; source = s.source; };
    const tick = (now: number) => {
      uiFrames++;
      const elapsed = now - start;
      if (elapsed >= 500) {
        const s = readFrameStats();
        if (s.source !== source) { source = s.source; previous = s.frames; start = now; uiFrames = 0; raf = requestAnimationFrame(tick); return; }
        if (ref.current) ref.current.textContent = `${Math.round((s.is3d ? s.frames - previous : uiFrames) * 1000 / elapsed)} FPS · ${s.is3d ? '3D' : 'интерфейс'}`;
        start = now; uiFrames = 0; previous = s.frames;
      }
      raf = requestAnimationFrame(tick);
    };
    document.addEventListener('visibilitychange', reset);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', reset); document.removeEventListener('fullscreenchange', fullscreen); document.removeEventListener('webkitfullscreenchange', fullscreen); enableFrameStats(false); };
  }, [showFps]);
  return showFps && target ? createPortal(<output ref={ref} data-fps-overlay style={{ position: 'fixed', top: 'max(8px, env(safe-area-inset-top))', left: 8, zIndex: 10000, pointerEvents: 'none', background: '#081521dc', color: '#baf4cc', padding: '4px 8px', borderRadius: 4, font: '12px monospace', fontVariantNumeric: 'tabular-nums' }}>— FPS</output>, target) : null;
}
