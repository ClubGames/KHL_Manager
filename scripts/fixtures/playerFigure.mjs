// Geometry-only harness: real GLB, skin, bones and equipment; no WebGL or canvas text needed.
import { createServer } from 'vite';
import { readFile } from 'node:fs/promises';

export async function playerFigures() {
  const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
  const saved = Object.fromEntries(['document', 'ProgressEvent', 'Request', 'fetch'].map(k => [k, globalThis[k]]));
  globalThis.document = { createElement: () => ({ getContext: () => null }) };
  globalThis.ProgressEvent = class { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };
  globalThis.Request = class extends saved.Request {
    constructor(url, opts) { super(typeof url === 'string' && url.startsWith('/') ? 'http://localhost' + url : url, opts); }
  };
  globalThis.fetch = async (url, opts) => {
    const path = typeof url === 'string' ? url : url.url;
    if (new URL(path).pathname.endsWith('/hockey-player.glb')) return new Response(await readFile(new URL('../../src/assets/hockey-player.glb', import.meta.url)));
    return saved.fetch(url, opts);
  };
  const close = async () => { Object.assign(globalThis, saved); await server.close(); };
  try {
    const mod = await server.ssrLoadModule('/src/components/playerModel.ts');
    const template = await mod.loadPlayerTemplate();
    const kit = { jersey: '#c22', trim: '#fff', trim2: '#000', pants: '#1a1f27', socks: '#c22', sockTrim: '#fff', helmet: '#c22', glove: '#1a1f27', number: '17', numberFill: '#fff', numberStroke: '#000' };
    return { make: (hand, extra = {}) => new mod.PlayerFigure(template, { ...kit, hand, ...extra }), load: path => server.ssrLoadModule(path), close };
  } catch (error) { await close(); throw error; }
}
