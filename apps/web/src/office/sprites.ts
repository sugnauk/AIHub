import * as THREE from 'three';
import type { AgentLook } from '@aihub/shared';

/** Procedurally drawn pixel-art avatars (original art; no external assets). */

export const FRAME_W = 24;
export const FRAME_H = 40;
export const FRAMES = {
  idle: 0,
  blink: 1,
  walk: [2, 3, 4, 5],
  sit: 6,
  type: [7, 8],
  sitTalk: 9,
  talk: 10,
} as const;
export const COLS = 11;
export const ROWS = 2; // 0 = front (facing camera), 1 = back

export function shade(hex: string, amt: number): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amt)));
  return '#' + c.getHexString();
}

type Pose = { kind: 'stand' | 'walk' | 'sit'; step?: number; arms?: 'down' | 'typeA' | 'typeB'; talk?: boolean; blink?: boolean };

function drawFrame(ctx: CanvasRenderingContext2D, ox: number, oy: number, look: AgentLook, back: boolean, pose: Pose) {
  const r = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(ox + x, oy + y, w, h);
  };
  const skinD = shade(look.skin, -0.12);
  const shirtD = shade(look.shirt, -0.14);
  const shirtL = shade(look.shirt, 0.08);
  const pantsD = shade(look.pants, -0.1);
  const hairD = shade(look.hair, -0.08);
  const shoe = '#2a2230';

  const sit = pose.kind === 'sit';
  const step = pose.kind === 'walk' ? pose.step ?? 0 : 0;
  const bob = pose.kind === 'walk' && (step === 1 || step === 3) ? -1 : 0;
  const dy = (sit ? 5 : 0) + bob; // upper body offset

  // ---- legs
  if (sit) {
    r(8, 28, 3, 4, look.pants); r(13, 28, 3, 4, pantsD);
    r(8, 31, 8, 2, look.pants);
    r(8, 33, 3, 2, look.pants); r(13, 33, 3, 2, pantsD);
    r(7, 35, 4, 2, shoe); r(13, 35, 4, 2, shoe);
  } else {
    const lf = step === 1 ? -2 : step === 3 ? 1 : 0; // left leg y lift
    const rf = step === 3 ? -2 : step === 1 ? 1 : 0;
    const lx = step === 1 ? -1 : 0;
    const rx = step === 3 ? 1 : 0;
    r(8 + lx, 28 + bob, 3, 9 + Math.min(0, lf), look.pants);
    r(13 + rx, 28 + bob, 3, 9 + Math.min(0, rf), pantsD);
    r(7 + lx, 37 + Math.min(0, lf), 4, 2, shoe);
    r(13 + rx, 37 + Math.min(0, rf), 4, 2, shoe);
  }

  // ---- torso
  r(7, 18 + dy, 10, 11, look.shirt);
  r(15, 18 + dy, 2, 11, shirtD);
  r(7, 18 + dy, 10, 1, shirtL);
  if (!back) r(11, 18 + dy, 2, 2, look.skin); // collar
  r(7, 28 + dy, 10, 1, shirtD); // belt line

  // ---- arms
  const swing = pose.kind === 'walk' ? (step === 1 ? 1 : step === 3 ? -1 : 0) : 0;
  if (pose.arms === 'typeA' || pose.arms === 'typeB') {
    const t = pose.arms === 'typeA' ? 0 : 1;
    r(5, 19 + dy, 2, 6, look.shirt); r(17, 19 + dy, 2, 6, shirtD);
    r(7, 24 + dy, 3, 2, look.shirt); r(14, 24 + dy, 3, 2, shirtD);
    r(9, 25 + dy - t, 2, 2, look.skin); r(13, 25 + dy - (1 - t), 2, 2, skinD);
  } else {
    r(5, 19 + dy + swing, 2, 8, look.shirt);
    r(17, 19 + dy - swing, 2, 8, shirtD);
    r(5, 27 + dy + swing, 2, 2, look.skin);
    r(17, 27 + dy - swing, 2, 2, skinD);
  }

  // ---- neck + head
  r(10, 16 + dy, 4, 2, skinD);
  r(7, 6 + dy, 10, 11, look.skin);
  r(16, 6 + dy, 1, 11, skinD);

  // ---- hair
  const hs = look.hairStyle;
  if (hs !== 'bald') {
    r(7, 5 + dy, 10, 3, look.hair);
    r(6, 6 + dy, 1, 5, look.hair);
    r(17, 6 + dy, 1, 5, hairD);
    if (back) r(7, 5 + dy, 10, 10, look.hair);
    if (hs === 'long') { r(6, 6 + dy, 2, 12, look.hair); r(16, 6 + dy, 2, 12, hairD); if (back) r(7, 8 + dy, 10, 10, look.hair); }
    if (hs === 'spiky') { r(7, 3 + dy, 2, 2, look.hair); r(10, 2 + dy, 2, 3, look.hair); r(13, 3 + dy, 2, 2, look.hair); r(15, 4 + dy, 2, 2, hairD); }
    if (hs === 'bun') { r(10, 1 + dy, 5, 4, look.hair); r(14, 2 + dy, 1, 3, hairD); }
    if (hs === 'short' && !back) r(7, 8 + dy, 3, 1, look.hair);
  } else if (back) {
    r(7, 6 + dy, 10, 2, skinD);
  }

  // ---- face (3/4 view, shifted toward the right)
  if (!back) {
    const eye = '#1d1b26';
    if (pose.blink) { r(10, 12 + dy, 2, 1, eye); r(14, 12 + dy, 2, 1, eye); }
    else { r(10, 11 + dy, 1, 2, eye); r(14, 11 + dy, 1, 2, eye); r(10, 11 + dy, 1, 1, '#ffffff'); }
    r(12, 13 + dy, 1, 1, skinD); // nose
    if (pose.talk) r(11, 15 + dy, 3, 1, '#7a2f35');
    else r(11, 15 + dy, 3, 1, shade(look.skin, -0.25));
    r(8, 13 + dy, 1, 1, shade(look.skin, -0.05)); // cheek
  }
}

/** Add a 1px dark outline around opaque pixels (classic pixel-art look). */
function outline(ctx: CanvasRenderingContext2D, w: number, h: number, color = [26, 22, 34]) {
  const img = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(img.data);
  const a = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : src[(y * w + x) * 4 + 3]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (a(x, y)) continue;
      // don't bleed across frame borders
      const fx = x % FRAME_W, fy = y % FRAME_H;
      const n = (fx > 0 && a(x - 1, y)) || (fx < FRAME_W - 1 && a(x + 1, y)) || (fy > 0 && a(x, y - 1)) || (fy < FRAME_H - 1 && a(x, y + 1));
      if (n) {
        const i = (y * w + x) * 4;
        img.data[i] = color[0]; img.data[i + 1] = color[1]; img.data[i + 2] = color[2]; img.data[i + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function makeSpriteSheet(look: AgentLook): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = FRAME_W * COLS;
  c.height = FRAME_H * ROWS;
  const ctx = c.getContext('2d')!;
  for (let row = 0; row < ROWS; row++) {
    const back = row === 1;
    const at = (col: number, pose: Pose) => drawFrame(ctx, col * FRAME_W, row * FRAME_H, look, back, pose);
    at(FRAMES.idle, { kind: 'stand' });
    at(FRAMES.blink, { kind: 'stand', blink: true });
    FRAMES.walk.forEach((col, i) => at(col, { kind: 'walk', step: i }));
    at(FRAMES.sit, { kind: 'sit' });
    at(FRAMES.type[0], { kind: 'sit', arms: 'typeA' });
    at(FRAMES.type[1], { kind: 'sit', arms: 'typeB' });
    at(FRAMES.sitTalk, { kind: 'sit', talk: true });
    at(FRAMES.talk, { kind: 'stand', talk: true });
  }
  outline(ctx, c.width, c.height);
  return c;
}

/** Small canvas preview (for UI cards). */
export function portrait(look: AgentLook, scale = 3): HTMLCanvasElement {
  const sheet = makeSpriteSheet(look);
  const c = document.createElement('canvas');
  c.width = FRAME_W * scale;
  c.height = 22 * scale;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sheet, 0, 0, FRAME_W, 22, 0, 0, c.width, c.height);
  return c;
}

export function pixelTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
