// The actual LiveScene3D component, not ten isolated grip cards.
// Deterministic opening formation; tiny stopped-position noise stresses the hold.
import React from 'react';
import { createRoot } from 'react-dom/client';
import * as T from 'three';
import '../../src/index.css';
import { LiveScene3D, type LiveTicker } from '../../src/components/LiveScene3D';
import { FaceoffWait } from '../../src/components/faceoffWait';
import { PlayerFigure } from '../../src/components/playerModel';
import { parseRosterText } from '../../src/game/roster';
import { RinkAI } from '../../src/game/rinkAI';
import type { LiveSource } from '../../src/components/liveMotion';

const roster = parseRosterText(await (await fetch('/scripts/fixtures/test-roster.json')).text());
const [home, away] = roster.teams;
const rink = new RinkAI([], home, away, roster.players, 0, 180);
const opening = rink.frameAt(0);
const ticker: LiveTicker = { tau: 0 };
let dropped = false, presented = -1;
const query = new URLSearchParams(location.search);
if (query.get('hold') === 'off') FaceoffWait.prototype.sample = () => null;
const ai: LiveSource = {
  flipped: false, frames: [], plays: [], ensure() {},
  frameAt(t) {
    return { ...opening, faceoff: !dropped, stopped: !dropped,
      carrier: null,
      skaters: opening.skaters.map((p, i) => ({ ...p,
        pos: { ...p.pos, x: p.pos.x + .001 * Math.sin(t * 13 + i), y: p.pos.y + .001 * Math.cos(t * 11 + i) },
      })),
    };
  },
};
const tracked = new Map<PlayerFigure, { solved: number; held: number; ms: number }>();
const stats = (f: PlayerFigure) => {
  let s = tracked.get(f); if (!s) { s = { solved: 0, held: 0, ms: 0 }; tracked.set(f, s); } return s;
};
const skate = PlayerFigure.prototype.skate, goalie = PlayerFigure.prototype.goalie, hold = PlayerFigure.prototype.holdMotion;
PlayerFigure.prototype.skate = function(...args) { const s = stats(this), start = performance.now(); skate.apply(this, args); s.solved++; s.ms += performance.now() - start; };
PlayerFigure.prototype.goalie = function(...args) { const s = stats(this), start = performance.now(); goalie.apply(this, args); s.solved++; s.ms += performance.now() - start; };
PlayerFigure.prototype.holdMotion = function(now) { const s = stats(this); s.held++; hold.call(this, now); };
// Observe the pose actually presented by the live renderer, including root transforms.
const update = T.Object3D.prototype.updateMatrixWorld;
T.Object3D.prototype.updateMatrixWorld = function(force) {
  if ((this as T.Scene).isScene && this.getObjectByProperty('isBone', true)) {
    (this as T.Scene).onAfterRender = () => { presented = ticker.tau ?? 0; };
  }
  return update.call(this, force);
};
const snapshot = () => [...tracked].filter(([f]) => !Reflect.get(f, 'kit').official && f.root.parent?.visible).map(([f, s]) => {
  const values: number[] = [];
  f.root.traverse(o => { if ((o as T.Bone).isBone) values.push(...o.matrixWorld.elements); });
  const points = ['HandL', 'HandR'].flatMap(name => f.bones[name].getWorldPosition(new T.Vector3()).toArray());
  return { id: f.root.uuid, points, goalie: !!Reflect.get(f, 'kit').goalie, ...s, bones: values };
});
const api = {
  ticker, opening,
  step(t: number) { ticker.tau = t; document.querySelector('#status')!.textContent = `t=${t.toFixed(2)} · ${dropped ? 'шайба в игре' : 'ожидание вбрасывания'}`; },
  drop(value = true) { dropped = value; },
  presented: () => presented, snapshot,
};
Object.assign(window, { liveFaceoffPreview: api });
createRoot(document.getElementById('root')!).render(<LiveScene3D
  ai={ai} ticker={ticker} home={home} away={away} players={roster.players}
  roster={opening.skaters.map(p => ({ id: p.id, side: p.side, goalie: !!p.goalie }))}
  camera="high" quality="standard" intro={false} replays={false}
  onFail={() => { throw new Error('Live WebGL scene failed'); }}
/>);
