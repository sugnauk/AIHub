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
function outline(ctx: CanvasRenderingContext2D, w: number, h: number, color = [26, 22, 34], fw = FRAME_W, fh = FRAME_H) {
  const img = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(img.data);
  const a = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : src[(y * w + x) * 4 + 3]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (a(x, y)) continue;
      // don't bleed across frame borders
      const fx = x % fw, fy = y % fh;
      const n = (fx > 0 && a(x - 1, y)) || (fx < fw - 1 && a(x + 1, y)) || (fy > 0 && a(x, y - 1)) || (fy < fh - 1 && a(x, y + 1));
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

// ---------------------------------------------------------------- the grim reaper

export const REAPER_W = 32;
export const REAPER_H = 46;
/** 0,1 = drifting (hem flutter) · 2,3 = beckoning */
export const REAPER_FRAMES = 4;

function drawReaper(ctx: CanvasRenderingContext2D, ox: number, flutter: number, beckon: boolean) {
  const r = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(ox + x, y, w, h);
  };
  const robe = '#231a33', robeL = '#3a2d52', robeD = '#140e1f';
  const bone = '#e6dfcc', boneD = '#b9b09a';
  const steel = '#c3c9d3', steelL = '#f2f5f9', staff = '#6b5236', staffD = '#463521';

  // scythe staff (behind the right hand)
  r(25, 1, 2, 43, staff); r(26, 1, 1, 43, staffD);
  // blade sweeping left over the hood
  r(14, 0, 12, 1, steelL);
  r(10, 1, 16, 1, steel);
  r(7, 2, 10, 1, steel);
  r(5, 3, 5, 1, steel);
  r(4, 4, 2, 1, steel);
  r(3, 5, 1, 1, steelL);
  r(24, 0, 3, 3, '#7c828c'); // collar where blade meets staff

  // robe: widens towards a tattered hem
  for (let y = 18; y <= 41; y++) {
    const half = Math.round(5 + (y - 18) * 0.28);
    r(15 - half, y, half * 2, 1, robe);
    r(15 + Math.round(half * 0.35), y, Math.ceil(half * 0.65), 1, robeD); // shadowed right side
    r(15 - half, y, 1, 1, robeL);
  }
  // tattered hem (flutters)
  for (let i = 0; i < 6; i++) {
    const x = 7 + i * 3;
    const len = ((i + flutter) % 3) + 1;
    r(x, 42, 2, len, i % 2 ? robeD : robe);
  }
  // robe folds
  r(13, 24, 1, 16, robeD); r(17, 26, 1, 14, robeL);

  // hood
  r(10, 6, 9, 1, robe);
  r(8, 7, 13, 2, robe);
  r(7, 9, 15, 10, robe);
  r(8, 7, 2, 11, robeL);
  r(19, 8, 3, 11, robeD);
  // dark hood opening + skull
  r(10, 10, 9, 9, '#06040b');
  r(11, 11, 7, 6, bone);
  r(11, 16, 7, 1, boneD);
  r(12, 13, 2, 2, '#06040b'); r(15, 13, 2, 2, '#06040b'); // sockets
  r(12, 13, 1, 1, '#ff3b3b'); r(16, 13, 1, 1, '#ff3b3b'); // glowing eyes
  r(14, 15, 1, 1, '#5b5346'); // nose
  r(12, 17, 5, 1, bone); r(13, 17, 1, 1, '#06040b'); r(15, 17, 1, 1, '#06040b'); // teeth

  // right arm holding the scythe
  r(19, 20, 6, 4, robe); r(19, 23, 6, 1, robeD);
  r(24, 21, 3, 3, bone); r(24, 23, 3, 1, boneD);
  // left arm: hanging, or raised and beckoning
  if (beckon) {
    r(4, 15, 4, 8, robe); r(4, 15, 1, 8, robeL); r(7, 20, 3, 3, robe);
    r(4, 12, 3, 3, bone); r(3, 11, 1, 2, bone); r(5, 10, 1, 2, bone);
  } else {
    r(6, 20, 3, 10, robe); r(6, 20, 1, 10, robeL);
    r(6, 30, 3, 2, bone); r(6, 32, 1, 1, boneD);
  }
}

export function makeReaperSheet(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = REAPER_W * REAPER_FRAMES;
  c.height = REAPER_H;
  const ctx = c.getContext('2d')!;
  for (let f = 0; f < REAPER_FRAMES; f++) drawReaper(ctx, f * REAPER_W, f % 2, f >= 2);
  outline(ctx, c.width, c.height, [8, 5, 14], REAPER_W, REAPER_H);
  return c;
}
