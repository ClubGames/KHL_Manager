import { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { fullscreenElement } from '../fullscreen';
import {
  enableLoadMetrics, subscribeLoadMetrics, getLatestLoadSample,
  startRecording, stopRecording, isRecording, exportRecording,
} from './loadMetrics';
import type { LoadSample } from './loadMetrics';

/** F12 performance overlay: every load metric the FPS drop could come from,
 * plus a record feature that captures a time-stamped fragment to export. */
export function LoadOverlay() {
  const [visible, setVisible] = useState(false);
  const [sample, setSample] = useState<LoadSample | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [target, setTarget] = useState<Element | null>(null);

  // F12 toggles the overlay (browser dev tools use F12 too — we preventDefault
  // only when the game is focused, to avoid hijacking it in the IDE).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'F12') {
        e.preventDefault();
        e.stopPropagation();
        setVisible(v => !v);
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true } as EventListenerOptions);
  }, []);

  useEffect(() => {
    enableLoadMetrics(visible);
    if (!visible) { setSample(null); return; }
    const fullscreen = () => setTarget(fullscreenElement() ?? document.body);
    fullscreen();
    document.addEventListener('fullscreenchange', fullscreen);
    document.addEventListener('webkitfullscreenchange', fullscreen);
    const unsub = subscribeLoadMetrics(s => setSample(s));
    // Also poll latest if no new frames arrive (e.g. paused 3D)
    const poll = window.setInterval(() => {
      const s = getLatestLoadSample();
      if (s) setSample(s);
    }, 500);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('fullscreenchange', fullscreen);
      document.removeEventListener('webkitfullscreenchange', fullscreen);
      unsub();
    };
  }, [visible]);

  // Recording timer
  useEffect(() => {
    if (!recording) {
      setRecordMs(0);
      return;
    }
    let raf = 0;
    const tick = () => {
      setRecordMs(getLatestLoadSample() ? getLatestLoadSample()!.t - 0 : 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [recording]);

  const toggleRecord = useCallback(() => {
    if (isRecording()) {
      const data = stopRecording();
      setRecording(false);
      if (data && data.length > 0) {
        const { data: json, filename } = exportRecording();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        setExportUrl(url);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } else {
      startRecording();
      setRecording(true);
    }
  }, []);

  if (!visible || !target) return null;

  const s = sample;
  const fps = s ? Math.round(s.fps) : 0;
  const dt = s ? s.dt.toFixed(1) : '—';
  const dur = recordMs;

  return createPortal(
    <div data-load-overlay style={{
      position: 'fixed', top: 'max(8px, env(safe-area-inset-top))', right: 8, zIndex: 10001,
      pointerEvents: 'auto', background: '#081521ee', color: '#baf4cc', padding: '8px 10px',
      borderRadius: 6, font: '12px monospace', fontVariantNumeric: 'tabular-nums',
      minWidth: 260, maxWidth: 320, boxShadow: '0 2px 8px rgba(0,0,0,.4)',
      border: recording ? '1px solid #e5c05a' : '1px solid #1a2a3a',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <strong style={{ color: '#e8eef5' }}>Нагрузки</strong>
        <button onClick={() => setVisible(false)} style={{
          background: 'none', border: 'none', color: '#6a7a8a', cursor: 'pointer',
          font: '14px sans-serif', padding: '0 4px', lineHeight: 1,
        }} title="Скрыть (F12)">×</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 12px' }}>
        <Metric label="FPS" value={fps} warn={fps < 30} danger={fps < 20} />
        <Metric label=" кадр, мс" value={dt} warn={parseFloat(dt) > 33} danger={parseFloat(dt) > 50} />
        <Metric label="3D кадры" value={s?.frames3d ?? 0} />
        <Metric label="3D" value={s?.is3d ? 'да' : 'нет'} />
        <Metric label="Draw calls" value={s?.drawCalls ?? 0} />
        <Metric label="Треугольники" value={s?.triangles ?? 0} />
        <Metric label="Геометрии" value={s?.geometries ?? 0} />
        <Metric label="Текстуры" value={s?.textures ?? 0} />
        <Metric label="PixelRatio" value={s?.pixelRatio?.toFixed(2) ?? '—'} />
        <Metric label="Говернор" value={s?.governorRatio?.toFixed(2) ?? '—'} />
        <Metric label="Фаза" value={s ? (s.load > 0 ? `тяж. ${s.load}` : 'уст.') : '—'} warn={!!s && s.load > 0} />
        <Metric label="Canvas" value={s ? `${s.canvasW}×${s.canvasH}` : '—'} />
        <Metric label="Линии/точки" value={s ? `${s.lines}/${s.points}` : '—'} />
      </div>
      <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid #1a2a3a', display: 'flex', gap: 6, alignItems: 'center' }}>
        <button onClick={toggleRecord} style={{
          background: recording ? '#e5323e' : '#2a4a6a', color: '#fff', border: 'none',
          borderRadius: 4, padding: '3px 10px', font: '11px monospace', cursor: 'pointer',
        }}>
          {recording ? 'СТОП' : 'ЗАПИСЬ'}
        </button>
        {recording && <span style={{ fontSize: 11, color: '#e5c05a' }}>{(dur / 1000).toFixed(1)} с</span>}
        {exportUrl && !recording && <span style={{ fontSize: 11, color: '#6a9a6a' }}>фрагмент сохранён</span>}
      </div>
      {recording && <div style={{ marginTop: 4, fontSize: 10, color: '#6a7a8a' }}>Фрагмент: каждый кадр с таймстампом → JSON</div>}
    </div>,
    target,
  );
}

function Metric({ label, value, warn, danger }: { label: string; value: string | number; warn?: boolean; danger?: boolean }) {
  const color = danger ? '#e5323e' : warn ? '#e5c05a' : '#baf4cc';
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
      <span style={{ color: '#6a7a8a' }}>{label}</span>
      <span style={{ color }}>{value}</span>
    </div>
  );
}
