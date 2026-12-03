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

/**
 * One 24×40 avatar frame, Habbo-ish proportions: a big head in 3/4 view (facing screen-right,
 * nose poking out), short-sleeved shirt, chunky shoes. `back` draws the view from behind.
 */
function drawFrame(ctx: CanvasRenderingContext2D, ox: number, oy: number, look: AgentLook, back: boolean, pose: Pose) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, FRAME_W, FRAME_H);
  ctx.clip();
  drawBody(ctx, ox, oy, look, back, pose);
  ctx.restore();
}

function drawBody(ctx: CanvasRenderingContext2D, ox: number, oy: number, look: AgentLook, back: boolean, pose: Pose) {
  const r = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(ox + x, oy + y, w, h);
  };
  const skin = look.skin, skinD = shade(skin, -0.12), skinDD = shade(skin, -0.22), skinL = shade(skin, 0.06);
  const shirt = look.shirt, shirtD = shade(shirt, -0.14), shirtL = shade(shirt, 0.1);
  const pants = look.pants, pantsD = shade(pants, -0.1), pantsL = shade(pants, 0.07);
  const hair = look.hair, hairD = shade(hair, -0.1), hairL = shade(hair, 0.12);
  const accent = look.accent ?? '#333a4d', accentD = shade(accent, -0.15);
  const shoe = '#2a2230', shoeL = '#4a4058';

  const sit = pose.kind === 'sit';
  const step = pose.kind === 'walk' ? pose.step ?? 0 : 0;
  const bob = pose.kind === 'walk' && (step === 1 || step === 3) ? -1 : 0;
  const dy = (sit ? 5 : 0) + bob; // upper-body offset

  // ---------------------------------------------------------------- legs + shoes
  if (sit) {
    r(7, 27 + dy - 5, 10, 3, pants); // hips on the seat
    r(7, 30, 4, 3, pants); r(13, 30, 4, 3, pantsD); // thighs toward the viewer
    r(7, 33, 3, 2, pants); r(14, 33, 3, 2, pantsD); // shins
    r(6, 35, 5, 2, shoe); r(13, 35, 5, 2, shoe);
    r(6, 35, 2, 1, shoeL); r(13, 35, 2, 1, shoeL);
  } else {
    const lift = (s: number) => (step === s ? -2 : 0);
    const lx = step === 1 ? -1 : step === 3 ? 1 : 0;
    const rx = -lx;
    r(7, 27 + bob, 10, 3, pants); // hips
    r(7 + lx, 30 + bob, 4, 7 + lift(1) - bob, pants);
    r(7 + lx, 30 + bob, 1, 6 + lift(1) - bob, pantsL);
    r(13 + rx, 30 + bob, 4, 7 + lift(3) - bob, pantsD);
    r(6 + lx, 37 + lift(1), 5, 2, shoe); r(6 + lx, 37 + lift(1), 2, 1, shoeL);
    r(13 + rx, 37 + lift(3), 5, 2, shoe); r(13 + rx, 37 + lift(3), 2, 1, shoeL);
  }

  // ---------------------------------------------------------------- torso
  r(6, 16 + dy, 12, 12, shirt);
  r(6, 16 + dy, 12, 1, shirtL); // shoulders
  r(7, 17 + dy, 1, 10, shirtL);
  r(16, 17 + dy, 2, 11, shirtD);
  r(6, 26 + dy, 12, 1, shirtD); // hem
  if (!back) {
    r(10, 16 + dy, 4, 2, skin); r(11, 18 + dy, 2, 1, skin); // V-neck
    r(9, 16 + dy, 1, 2, shirtD); r(14, 16 + dy, 1, 2, shirtD);
    r(8, 20 + dy, 2, 2, shirtL); // pocket / badge
  } else {
    r(11, 17 + dy, 1, 9, shirtD); // back seam
  }

  // ---------------------------------------------------------------- arms (short sleeves)
  const swing = pose.kind === 'walk' ? (step === 1 ? 1 : step === 3 ? -1 : 0) : 0;
  if (pose.arms === 'typeA' || pose.arms === 'typeB') {
    const t = pose.arms === 'typeA' ? 0 : 1;
    r(4, 17 + dy, 2, 4, shirt); r(18, 17 + dy, 2, 4, shirtD);
    r(4, 21 + dy, 2, 3, skin); r(18, 21 + dy, 2, 3, skinD);
    r(5, 23 + dy, 4, 2, skin); r(15, 23 + dy, 4, 2, skinD); // forearms reaching in
    r(9, 23 + dy - t, 2, 2, skinL); r(13, 23 + dy - (1 - t), 2, 2, skinD); // hands on the keys
  } else {
    r(4, 17 + dy + swing, 2, 5, shirt); r(4, 17 + dy + swing, 1, 5, shirtL);
    r(18, 17 + dy - swing, 2, 5, shirtD);
    r(4, 22 + dy + swing, 2, 4, skin); r(18, 22 + dy - swing, 2, 4, skinD);
    r(4, 26 + dy + swing, 2, 2, skinD); r(18, 26 + dy - swing, 2, 2, skinDD); // hands
  }

  // ---------------------------------------------------------------- neck + head (12×12, rounded)
  r(10, 14 + dy, 4, 2, skinD);
  const hy = 4 + dy;
  r(7, hy, 10, 12, skin);
  r(6, hy + 1, 12, 10, skin);
  r(16, hy + 1, 2, 10, skinD); r(7, hy + 11, 10, 1, skinD); // shading right / chin
  if (!back) {
    r(7, hy + 2, 1, 4, skinL); // cheek light
    r(18, hy + 6, 1, 2, skin); r(18, hy + 7, 1, 1, skinD); // nose sticks out (3/4 view)
    r(5, hy + 6, 2, 3, skin); r(6, hy + 7, 1, 1, skinDD); // ear
  } else {
    r(17, hy + 6, 2, 3, skinD); // ear, other side
  }

  // ---------------------------------------------------------------- face
  if (!back) {
    const eye = '#1d1b26';
    if (pose.blink) {
      r(10, hy + 7, 2, 1, eye); r(14, hy + 7, 2, 1, eye);
    } else {
      r(10, hy + 6, 2, 2, eye); r(14, hy + 6, 2, 2, eye);
      r(11, hy + 6, 1, 1, '#ffffff'); r(15, hy + 6, 1, 1, '#ffffff');
    }
    const brow = look.hairStyle === 'bald' ? skinDD : hairD;
    r(10, hy + 4, 2, 1, brow); r(14, hy + 4, 3, 1, brow);
    r(9, hy + 8, 1, 1, shade(skin, -0.04)); r(9, hy + 8, 1, 1, '#e79a9a'); // blush
    if (pose.talk) { r(13, hy + 9, 3, 2, '#5c1f2a'); r(14, hy + 10, 1, 1, '#d95b6a'); }
    else r(13, hy + 9, 3, 1, skinDD);
    if (look.beard) {
      r(7, hy + 6, 1, 5, hair); r(17, hy + 6, 1, 5, hairD); // sideburns into the jaw
      r(8, hy + 10, 10, 2, hair); r(9, hy + 12, 8, 1, hairD); // chin
      r(12, hy + 8, 5, 1, hair); // moustache
    }
  }

  // ---------------------------------------------------------------- hair
  const hs = look.hairStyle;
  if (hs === 'bald') {
    r(8, hy + 1, 2, 1, shade(skin, 0.14)); // shine
  } else if (back) {
    r(6, hy, 12, 10, hair); r(7, hy - 1, 10, 1, hair);
    r(6, hy, 2, 9, hairL); r(16, hy, 2, 10, hairD);
    if (hs === 'long') { r(5, hy + 6, 14, 13, hair); r(16, hy + 6, 3, 13, hairD); r(5, hy + 18, 14, 1, hairD); }
    if (hs === 'spiky') for (let i = 0; i < 4; i++) r(6 + i * 3, hy - 2 - (i % 2), 2, 2, i % 2 ? hairD : hair);
    if (hs === 'bun') { r(9, hy - 3, 6, 4, hair); r(9, hy - 3, 2, 3, hairL); r(9, hy + 1, 6, 1, look.accent ?? '#c0392b'); }
  } else {
    // cap of hair
    r(7, hy - 1, 10, 3, hair); r(6, hy, 12, 3, hair);
    r(6, hy + 3, 2, 3, hair); // sideburn over the top of the ear
    r(8, hy - 1, 4, 1, hairL); r(7, hy, 2, 2, hairL);
    r(16, hy + 1, 2, 2, hairD);
    if (hs === 'short') { r(8, hy + 3, 5, 1, hair); r(13, hy + 3, 2, 1, hairD); }
    if (hs === 'long') { r(4, hy + 2, 3, 16, hair); r(4, hy + 2, 1, 15, hairL); r(17, hy + 2, 2, 13, hairD); r(8, hy + 3, 8, 1, hair); }
    if (hs === 'spiky') {
      r(7, hy - 3, 2, 2, hair); r(10, hy - 3, 2, 2, hairL); r(13, hy - 3, 2, 2, hair); r(16, hy - 2, 2, 2, hairD);
      r(8, hy + 3, 2, 1, hair); r(11, hy + 3, 2, 2, hair); r(14, hy + 3, 2, 1, hairD); // fringe spikes
    }
    if (hs === 'bun') {
      r(5, hy - 3, 6, 5, hair); r(5, hy - 3, 2, 3, hairL); r(10, hy - 1, 1, 3, look.accent ?? '#c0392b'); // bun with a band
      r(8, hy + 3, 7, 1, hair);
    }
  }

  // ---------------------------------------------------------------- accessories
  const acc = look.accessory ?? 'none';
  if (acc === 'glasses' && !back) {
    const frame = '#2b2433', lens = '#cfe6ff';
    r(9, hy + 5, 4, 4, frame); r(13, hy + 5, 4, 4, frame); r(17, hy + 6, 1, 1, frame);
    r(10, hy + 6, 2, 2, lens); r(14, hy + 6, 2, 2, lens);
    r(10, hy + 6, 1, 2, '#1d1b26'); r(14, hy + 6, 1, 2, '#1d1b26'); // eyes behind the lenses
    if (pose.blink) { r(10, hy + 6, 2, 2, lens); r(14, hy + 6, 2, 2, lens); r(10, hy + 7, 2, 1, '#1d1b26'); r(14, hy + 7, 2, 1, '#1d1b26'); }
  }
  if (acc === 'headphones') {
    r(6, hy - 2, 12, 1, accentD); r(5, hy - 1, 1, 5, accentD); r(18, hy - 1, 1, 5, accentD); // band
    if (!back) { r(4, hy + 4, 3, 5, accent); r(4, hy + 4, 1, 5, shade(accent, 0.15)); r(7, hy + 9, 3, 1, accentD); } // ear cup + mic
    else { r(17, hy + 4, 3, 5, accent); }
  }
  if (acc === 'cap') {
    r(6, hy - 2, 12, 4, accent); r(7, hy - 3, 10, 1, accent);
    r(6, hy - 2, 2, 3, shade(accent, 0.06)); r(15, hy - 2, 3, 4, accentD);
    r(11, hy - 3, 2, 1, accentD); // button
    if (!back) { r(13, hy + 2, 8, 1, accentD); r(14, hy + 1, 7, 1, accent); } // brim, forward-right
    else r(5, hy + 2, 3, 1, accentD); // strap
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

// ---------------------------------------------------------------- helper looks
const SKINS = ['#f1c27d', '#ffdbac', '#e0ac69', '#c68642', '#8d5524', '#f5d0b5'];
const HAIRS = ['#2c1b10', '#111111', '#d4a017', '#a0522d', '#e8e8e8', '#7b3f9e', '#1e4fa3', '#c0392b'];
const PANTS = ['#2f3542', '#3d4b5c', '#22313f', '#4a3b2f', '#33415c'];
const STYLES: AgentLook['hairStyle'][] = ['short', 'long', 'spiky', 'bun', 'short', 'bald'];

/** A deterministic look for a helper: random-ish from its name, wearing its parent's colour. */
export function helperLook(name: string, parent: AgentLook): AgentLook {
  let h = 2166136261;
  for (const ch of name.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const pick = <T,>(arr: T[], salt: number) => arr[(((h >>> salt) ^ Math.imul(h, salt + 1)) >>> 0) % arr.length];
  return {
    skin: pick(SKINS, 1),
    hair: pick(HAIRS, 5),
    pants: pick(PANTS, 9),
    shirt: shade(parent.shirt, 0.12), // a lighter version of the parent's shirt: same team
    hairStyle: pick(STYLES, 13),
    accessory: 'none',
    beard: false,
  };
}
