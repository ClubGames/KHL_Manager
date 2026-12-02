import { setSettings } from '../../src/game/settings';
import { countRenderedFrame, readFrameStats } from '../../src/components/frameStats';
import * as T from 'three';
import React from 'react';
import { PlayerFigure } from '../../src/components/playerModel';
import { FpsOverlay } from '../../src/components/FpsOverlay';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { GoalReplay } from '../../src/components/GoalReplay';
import { parseRosterText } from '../../src/game/roster';
import { buildReplayClip } from '../../src/game/rinkPlayback';
import type { GameEvent } from '../../src/types';
const r = parseRosterText(await (await fetch('/scripts/fixtures/test-roster.json')).text());
const [home, away] = r.teams;
const event: GameEvent = { period: 1, sec: 481, time: '11:59', type: 'goal', team: home.id, player: home.lineup.F[0][0]!, players: [], goalie: away.lineup.starterG, ice: [home.lineup.F[0].filter((id): id is string => !!id), away.lineup.F[0].filter((id): id is string => !!id)], x: 81, y: 38, shotType: 'slap', strength: 'EV', score: [1, 0], text: 'Проверка броска и попадания' };
const clip = buildReplayClip(event, home, away, r.players)!;
const gesture = new URLSearchParams(location.search).get('celebration');
if (gesture === 'celKnee' || gesture === 'celStick' || gesture === 'cel1') {
  clip.celebrations = [{ id: clip.scorer, kind: gesture, start: clip.goal + .2 / clip.duration,
    t0: clip.goal + .2 / clip.duration, t1: Math.min(1, clip.goal + 3 / clip.duration) }];
}
let activeScene: T.Object3D | null = null;
const updateWorld = T.Object3D.prototype.updateMatrixWorld;
T.Object3D.prototype.updateMatrixWorld = function(force) {
  if ((this as T.Scene).isScene) { let bones = 0; this.traverse(o => { if ((o as T.Bone).isBone) bones++; }); if (bones) { activeScene = this; (this as T.Scene).onAfterRender = () => { presentedTime = posedTime / clip.duration; }; } }
  return updateWorld.call(this, force);
};
// Await an actually presented pose rather than an arbitrary delay on software WebGL.
let posedTime = -1, presentedTime = -1;
const skate = PlayerFigure.prototype.skate;
PlayerFigure.prototype.skate = function(...args: Parameters<PlayerFigure['skate']>) {
  posedTime = args[4]?.now ?? posedTime;
  return skate.apply(this, args);
};
const poses = () => { const out: number[] = []; activeScene?.traverse(o => { if ((o as T.Bone).isBone) out.push(...o.matrixWorld.elements); }); return out; };
const surfaces = () => {
  const materials = new Set<T.Material>();
  activeScene?.traverse(o => { const m = (o as T.Mesh).material; if (m) (Array.isArray(m) ? m : [m]).forEach(x => materials.add(x)); });
  const ice = [...materials].find(m => m.customProgramCacheKey() === 'khl-ice-reflect-4') as T.MeshStandardMaterial | undefined;
  const kits = [...materials].filter(m => m.customProgramCacheKey().startsWith('khl-kit-2')) as T.MeshStandardMaterial[];
  return { ice: ice ? { size: [ice.bumpMap?.image.width, ice.bumpMap?.image.height], shared: ice.bumpMap === ice.roughnessMap,
    data: ice.bumpMap?.colorSpace === T.NoColorSpace, roughness: ice.roughness, bump: ice.bumpScale } : null,
    kits: kits.map(m => m.roughness) };
};
const root = createRoot(document.getElementById('root')!);
const mount = () => root.render(<><FpsOverlay /><GoalReplay motionClip={clip} event={event} home={home} away={away} players={r.players} onClose={() => root.render(null)} /></>);
(window as unknown as { replayPreview: unknown }).replayPreview = { clip, mount, poses, surfaces, setSettings, disabledStats: () => { countRenderedFrame(document.querySelector('canvas')!); return readFrameStats(); }, presentedTime: () => presentedTime, tracks: () => { const t = activeScene?.getObjectByName('Skate tracks') as T.LineSegments | undefined; return t ? { count: t.geometry.drawRange.count, size: t.geometry.attributes.position.count } : null; } };
mount();
