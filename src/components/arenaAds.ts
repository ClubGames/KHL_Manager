/**
 * The author's channels advertised in the arena: panels on the boards and logos painted under the ice (the neutral
 * zones), as real KHL rinks carry their sponsors. Drawn with canvas paths (no image files: nothing to load, never a
 * tainted canvas), each into any rectangle — a wide one lays the logo beside the words, a squarer one above them.
 */

export type ArenaAd = {
  kind: 'telegram' | 'youtube';
  /** the big line: the address people type */
  handle: string;
  /** the small line above it: the service */
  label: string;
  url: string;
};

export const ARENA_ADS: readonly ArenaAd[] = [
  { kind: 'telegram', label: 'TELEGRAM', handle: 't.me/kokochuna', url: 'https://t.me/kokochuna' },
  { kind: 'youtube', label: 'YouTube', handle: '@kokochuna', url: 'https://www.youtube.com/@kokochuna' },
];

const TG_BLUE = '#229ed9', YT_RED = '#ff0033', INK = '#16263a';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** The Telegram mark: a blue disc with the white paper plane, centred at (cx, cy), radius r. */
function telegramMark(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, disc = TG_BLUE, plane = '#ffffff') {
  ctx.fillStyle = disc; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  const P = (x: number, y: number): [number, number] => [cx + x * r, cy + y * r];
  ctx.fillStyle = plane; ctx.beginPath();
  for (const [i, p] of ([[-.58, -.02], [.46, -.44], [.3, .44], [.02, .24], [-.13, .42], [-.17, .13]] as const).entries()) {
    const [x, y] = P(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  // the fold of the wing
  ctx.fillStyle = disc === TG_BLUE ? '#c8e3f3' : 'rgba(0,0,0,.18)'; ctx.beginPath();
  ctx.moveTo(...P(-.17, .13)); ctx.lineTo(...P(.3, -.27)); ctx.lineTo(...P(.02, .24)); ctx.lineTo(...P(-.13, .42)); ctx.closePath(); ctx.fill();
}

/** The YouTube mark: the red rounded "screen" with the white play triangle, centred at (cx, cy), height h. */
function youtubeMark(ctx: CanvasRenderingContext2D, cx: number, cy: number, h: number) {
  const w = h * 1.42;
  ctx.fillStyle = YT_RED; roundRect(ctx, cx - w / 2, cy - h / 2, w, h, h * .26); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.beginPath();
  ctx.moveTo(cx - h * .18, cy - h * .25); ctx.lineTo(cx + h * .27, cy); ctx.lineTo(cx - h * .18, cy + h * .25); ctx.closePath(); ctx.fill();
}

/** Biggest bold font size (px, ≤ max) at which `text` fits into `width`. */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number, max: number, family = 'Oswald, Arial, sans-serif') {
  let size = max;
  ctx.font = `bold ${size}px ${family}`;
  const m = ctx.measureText(text).width;
  if (m > width) size = Math.max(6, Math.floor(size * width / m));
  ctx.font = `bold ${size}px ${family}`;
  return size;
}

/**
 * One ad into the rectangle. `surface`: 'board' — a full-colour panel (the Telegram one blue, the YouTube one white);
 * 'ice' — just the logo and the words on the white ice (as painted under it).
 */
export function paintArenaAd(ctx: CanvasRenderingContext2D, ad: ArenaAd, x: number, y: number, w: number, h: number, surface: 'board' | 'ice' = 'board') {
  ctx.save();
  const board = surface === 'board';
  const tg = ad.kind === 'telegram';
  if (board) {
    if (tg) {
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, '#2aabee'); g.addColorStop(1, '#1e8fc8');
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    } else { ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, w, h); ctx.fillStyle = YT_RED; ctx.fillRect(x, y + h * .9, w, h * .1); }
  }
  const ink = board && tg ? '#ffffff' : INK, accent = tg ? (board ? 'rgba(255,255,255,.82)' : TG_BLUE) : YT_RED;
  const wide = w / h > 2.2;
  ctx.textBaseline = 'middle';
  if (wide) {
    // the logo on the left, the two lines beside it
    const s = h * .62, mx = x + h * .16 + (tg ? s / 2 : s * .71);
    if (tg) telegramMark(ctx, mx, y + h / 2, s / 2, board ? '#ffffff' : TG_BLUE, board ? TG_BLUE : '#ffffff');
    else youtubeMark(ctx, mx, y + h / 2, s);
    const tx = mx + (tg ? s / 2 : s * .71) + h * .14, tw = x + w - tx - h * .12;
    ctx.textAlign = 'left';
    ctx.fillStyle = accent; fit(ctx, ad.label, tw, Math.round(h * .24)); ctx.fillText(ad.label, tx, y + h * .3);
    ctx.fillStyle = ink; fit(ctx, ad.handle, tw, Math.round(h * .4)); ctx.fillText(ad.handle, tx, y + h * .66);
  } else {
    // the logo on top, the lines under it
    const s = h * .42, cx = x + w / 2;
    if (tg) telegramMark(ctx, cx, y + h * .26, s / 2, board ? '#ffffff' : TG_BLUE, board ? TG_BLUE : '#ffffff');
    else youtubeMark(ctx, cx, y + h * .26, s * .8);
    ctx.textAlign = 'center';
    ctx.fillStyle = accent; fit(ctx, ad.label, w * .9, Math.round(h * .14)); ctx.fillText(ad.label, cx, y + h * .58);
    ctx.fillStyle = ink; fit(ctx, ad.handle, w * .94, Math.round(h * .22)); ctx.fillText(ad.handle, cx, y + h * .8);
  }
  ctx.restore();
}
