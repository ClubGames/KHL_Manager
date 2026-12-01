import * as T from 'three';
import React from 'react';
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
let activeScene: T.Object3D | null = null;
const updateWorld = T.Object3D.prototype.updateMatrixWorld;
T.Object3D.prototype.updateMatrixWorld = function(force) {
  if ((this as T.Scene).isScene) { let bones = 0; this.traverse(o => { if ((o as T.Bone).isBone) bones++; }); if (bones) activeScene = this; }
  return updateWorld.call(this, force);
};
const poses = () => { const out: number[] = []; activeScene?.traverse(o => { if ((o as T.Bone).isBone) out.push(...o.matrixWorld.elements); }); return out; };
const root = createRoot(document.getElementById('root')!);
const mount = () => root.render(<GoalReplay event={event} home={home} away={away} players={r.players} onClose={() => root.render(null)} />);
(window as unknown as { replayPreview: unknown }).replayPreview = { clip, mount, poses };
mount();
