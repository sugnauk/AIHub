import * as THREE from 'three';
import { shade, pixelTexture } from './sprites';
import { D, W } from './layout';

/** Low-poly furniture built from boxes, flat-shaded with darker pixel outlines. */

const matCache = new Map<string, THREE.MeshLambertMaterial>();
function mat(color: string): THREE.MeshLambertMaterial {
  let m = matCache.get(color);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true });
    matCache.set(color, m);
  }
  return m;
}
const lineCache = new Map<string, THREE.LineBasicMaterial>();
function lineMat(color: string) {
  let m = lineCache.get(color);
  if (!m) {
    m = new THREE.LineBasicMaterial({ color: shade(color, -0.3) });
    lineCache.set(color, m);
  }
  return m;
}

/** Box with min corner semantics: (x, y, z) is the bottom-center of the box. */
export function box(w: number, h: number, d: number, color: string | THREE.Material | THREE.Material[], x = 0, y = 0, z = 0, outline = true): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const material = typeof color === 'string' ? mat(color) : color;
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y + h / 2, z);
  if (outline) {
    const c = typeof color === 'string' ? color : '#555566';
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), lineMat(c)));
  }
  return mesh;
}

function canvas(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  draw(ctx);
  return c;
}

function plane(w: number, h: number, tex: THREE.Texture, transparent = false) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent }));
}

// ---------------------------------------------------------------- room shell
export function buildRoom(): THREE.Group {
  const g = new THREE.Group();
  const floorTex = pixelTexture(
    canvas(W * 16, D * 16, (ctx) => {
      for (let z = 0; z < D; z++) {
        for (let x = 0; x < W; x++) {
          const base = (x + z) % 2 ? '#c9a878' : '#c19f6e';
          ctx.fillStyle = base;
          ctx.fillRect(x * 16, z * 16, 16, 16);
          ctx.fillStyle = shade(base, -0.06);
          ctx.fillRect(x * 16, z * 16 + 7, 16, 1); // plank seam
          ctx.fillStyle = shade(base, -0.12);
          ctx.fillRect(x * 16, z * 16, 16, 1);
          ctx.fillRect(x * 16, z * 16, 1, 16);
          ctx.fillStyle = shade(base, 0.04);
          ctx.fillRect(x * 16 + ((x * 7 + z * 3) % 12) + 2, z * 16 + 3, 3, 1); // grain
        }
      }
    }),
  );
  const side = mat('#8a6a45');
  const floorMats = [side, side, new THREE.MeshLambertMaterial({ map: floorTex }), side, side, side];
  const floor = box(W, 0.25, D, floorMats, W / 2 - 0.5, -0.25, D / 2 - 0.5);
  g.add(floor);

  const wallTex = (len: number) => {
    const t = pixelTexture(
      canvas(len * 16, 44, (ctx) => {
        ctx.fillStyle = '#e8e2d0';
        ctx.fillRect(0, 0, len * 16, 44);
        for (let x = 0; x < len * 16; x += 8) {
          ctx.fillStyle = '#ded6c0';
          ctx.fillRect(x, 0, 4, 34);
        }
        ctx.fillStyle = '#7d8fa3';
        ctx.fillRect(0, 34, len * 16, 10); // dado
        ctx.fillStyle = '#5f7085';
        ctx.fillRect(0, 34, len * 16, 1);
        ctx.fillStyle = '#4b4f5c';
        ctx.fillRect(0, 41, len * 16, 3); // skirting
      }),
    );
    return t;
  };
  const H = 2.75;
  const wallSide = mat('#bdb39b');
  const back = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, H, 0.2), [wallSide, wallSide, mat('#d9d0b8'), wallSide, new THREE.MeshLambertMaterial({ map: wallTex(W) }), wallSide]);
  back.position.set(W / 2 - 0.6, H / 2 - 0.25, -0.6);
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.2, H, D), [new THREE.MeshLambertMaterial({ map: wallTex(D) }), wallSide, mat('#d9d0b8'), wallSide, wallSide, wallSide]);
  left.position.set(-0.6, H / 2 - 0.25, D / 2 - 0.5);
  g.add(back, left);

  // windows on the back wall
  const winTex = pixelTexture(
    canvas(24, 20, (ctx) => {
      const grd = ctx.createLinearGradient(0, 0, 0, 20);
      grd.addColorStop(0, '#6fb7ff');
      grd.addColorStop(1, '#c6e6ff');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, 24, 20);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(3, 5, 6, 2); ctx.fillRect(5, 4, 3, 1); ctx.fillRect(15, 9, 5, 2);
      ctx.fillStyle = '#5a8f4e';
      ctx.fillRect(0, 16, 24, 4);
      ctx.fillStyle = '#f4f1ea';
      ctx.fillRect(0, 0, 24, 1); ctx.fillRect(0, 19, 24, 1); ctx.fillRect(0, 0, 1, 20); ctx.fillRect(23, 0, 1, 20); ctx.fillRect(11, 0, 2, 20); ctx.fillRect(0, 9, 24, 1);
    }),
  );
  for (const x of [2, 5.5, 9]) {
    const w = plane(1.5, 1.1, winTex);
    w.position.set(x, 1.55, -0.49);
    g.add(w);
  }

  // door on the left wall
  const doorTex = pixelTexture(
    canvas(16, 30, (ctx) => {
      ctx.fillStyle = '#6b4a2f'; ctx.fillRect(0, 0, 16, 30);
      ctx.fillStyle = '#7c5838'; ctx.fillRect(2, 2, 12, 12); ctx.fillRect(2, 16, 12, 12);
      ctx.fillStyle = '#e2c044'; ctx.fillRect(12, 15, 2, 2);
      ctx.fillStyle = '#3f2b1a'; ctx.fillRect(0, 0, 16, 1); ctx.fillRect(0, 0, 1, 30); ctx.fillRect(15, 0, 1, 30);
    }),
  );
  const door = plane(0.95, 1.8, doorTex);
  door.rotation.y = Math.PI / 2;
  door.position.set(-0.49, 0.9, 6);
  g.add(door);

  // rug under meeting table
  const rugTex = pixelTexture(
    canvas(40, 32, (ctx) => {
      ctx.fillStyle = '#7b3e5c'; ctx.fillRect(0, 0, 40, 32);
      ctx.fillStyle = '#a65a7c'; ctx.fillRect(2, 2, 36, 28);
      ctx.fillStyle = '#e0b04a'; ctx.fillRect(4, 4, 32, 1); ctx.fillRect(4, 27, 32, 1); ctx.fillRect(4, 4, 1, 24); ctx.fillRect(35, 4, 1, 24);
      for (let i = 0; i < 4; i++) { ctx.fillRect(10 + i * 6, 14, 3, 3); }
    }),
  );
  const rug = plane(5, 4, rugTex);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(5, 0.005, 7.5);
  g.add(rug);
  return g;
}

// ---------------------------------------------------------------- furniture
export function desk(): { group: THREE.Group; screen: THREE.Mesh } {
  const g = new THREE.Group();
  const wood = '#8d6440';
  g.add(box(1.9, 0.08, 0.85, wood, 0.5, 0.66, 0));
  for (const [x, z] of [[-0.38, -0.36], [1.38, -0.36], [-0.38, 0.36], [1.38, 0.36]]) g.add(box(0.08, 0.66, 0.08, shade(wood, -0.15), x, 0, z));
  g.add(box(1.8, 0.35, 0.05, shade(wood, -0.1), 0.5, 0.3, -0.38)); // modesty panel
  // monitor
  g.add(box(0.12, 0.18, 0.1, '#3a3d4a', 0, 0.74, -0.15));
  g.add(box(0.8, 0.5, 0.06, '#2b2e3a', 0, 0.9, -0.17));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.42), new THREE.MeshBasicMaterial({ color: '#10141f' }));
  screen.position.set(0, 1.15, -0.135);
  g.add(screen);
  g.add(box(0.5, 0.03, 0.16, '#d7d9e0', 0, 0.74, 0.12)); // keyboard
  g.add(box(0.08, 0.1, 0.08, '#e05a4f', 0.75, 0.74, 0.05)); // mug
  g.add(box(0.3, 0.04, 0.22, '#f2efe6', 1.15, 0.74, -0.05)); // papers
  return { group: g, screen };
}

export function chair(color = '#3b4a6b', backSide: 'N' | 'S' | 'E' | 'W' = 'S'): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.06, 0.24, 0.06, '#2a2a30', 0, 0, 0));
  g.add(box(0.42, 0.05, 0.08, '#2a2a30', 0, 0, 0));
  g.add(box(0.08, 0.05, 0.42, '#2a2a30', 0, 0, 0));
  g.add(box(0.48, 0.08, 0.48, color, 0, 0.24, 0));
  const back = box(0.48, 0.38, 0.07, shade(color, -0.05), 0, 0.32, 0);
  const off = 0.22;
  if (backSide === 'S') back.position.z = off;
  if (backSide === 'N') back.position.z = -off;
  if (backSide === 'E') { back.rotation.y = Math.PI / 2; back.position.x = off; }
  if (backSide === 'W') { back.rotation.y = Math.PI / 2; back.position.x = -off; }
  g.add(back);
  return g;
}

export function meetingTable(w: number, d: number): THREE.Group {
  const g = new THREE.Group();
  g.add(box(w - 0.1, 0.08, d - 0.1, '#5d4632', 0, 0.66, 0));
  g.add(box(0.3, 0.66, 0.3, '#3d2e22', -w / 2 + 0.6, 0, 0));
  g.add(box(0.3, 0.66, 0.3, '#3d2e22', w / 2 - 0.6, 0, 0));
  g.add(box(0.3, 0.02, 0.4, '#f2efe6', -0.6, 0.74, 0.2));
  g.add(box(0.3, 0.02, 0.4, '#f2efe6', 0.5, 0.74, -0.25));
  g.add(box(0.12, 0.12, 0.12, '#3fae6a', 0, 0.74, 0));
  return g;
}

export function plant(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.45, 0.4, 0.45, '#b4643c', 0, 0, 0));
  g.add(box(0.5, 0.06, 0.5, '#9a5532', 0, 0.4, 0));
  const leaf = '#3c8c46';
  g.add(box(0.5, 0.45, 0.5, leaf, 0, 0.46, 0));
  g.add(box(0.36, 0.4, 0.36, shade(leaf, 0.06), 0.05, 0.9, -0.03));
  g.add(box(0.2, 0.25, 0.2, shade(leaf, 0.12), -0.05, 1.28, 0.05));
  return g;
}

export function bookshelf(): THREE.Group {
  const g = new THREE.Group();
  const wood = '#6f4e34';
  g.add(box(0.45, 2, 0.95, wood, 0, 0, 0));
  const colors = ['#d9534f', '#5bc0de', '#f0ad4e', '#5cb85c', '#8e6bbf', '#e8e8e8'];
  for (let s = 0; s < 4; s++) {
    let z = -0.38;
    let i = s;
    while (z < 0.36) {
      const w = 0.07 + ((i * 7) % 3) * 0.02;
      g.add(box(0.36, 0.32 + ((i * 5) % 3) * 0.04, w, colors[i % colors.length], 0.06, 0.12 + s * 0.48, z + w / 2, false));
      z += w + 0.01;
      i++;
    }
  }
  return g;
}

export function coffeeCounter(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.9, 0.85, 1.9, '#d8d4cc', 0, 0, 0.5));
  g.add(box(0.95, 0.06, 1.95, '#4b4f5c', 0, 0.85, 0.5));
  g.add(box(0.45, 0.55, 0.45, '#2f2f36', 0, 0.91, 0.1)); // machine
  g.add(box(0.3, 0.12, 0.05, '#c44', 0.0, 1.2, 0.34));
  g.add(box(0.1, 0.12, 0.1, '#ffffff', 0, 0.91, 0.75));
  g.add(box(0.1, 0.12, 0.1, '#f0ad4e', 0.15, 0.91, 0.95));
  g.add(box(0.35, 0.25, 0.3, '#c8a15a', 0, 0.91, 1.25)); // snacks
  return g;
}

export function arcade(screenTex: THREE.Texture): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.75, 1.75, 0.75, '#5a2a8c', 0, 0, 0));
  g.add(box(0.8, 0.25, 0.8, '#7a3db8', 0, 1.75, 0));
  g.add(box(0.3, 0.1, 0.7, '#2b1846', 0.4, 0.9, 0)); // control deck
  g.add(box(0.06, 0.08, 0.06, '#f43f5e', 0.45, 1.0, -0.15, false));
  g.add(box(0.06, 0.06, 0.06, '#facc15', 0.45, 1.0, 0.1, false));
  const scr = plane(0.55, 0.45, screenTex);
  scr.rotation.y = Math.PI / 2;
  scr.position.set(0.38, 1.3, 0);
  g.add(scr);
  return g;
}

export function waterCooler(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.45, 0.9, 0.45, '#e6e9ef', 0, 0, 0));
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.45, 8), new THREE.MeshLambertMaterial({ color: '#6fb7ff', transparent: true, opacity: 0.85 })));
  g.children[g.children.length - 1].position.set(0, 1.12, 0);
  return g;
}

export function sofa(len: number): THREE.Group {
  const g = new THREE.Group();
  const c = '#c0504d';
  g.add(box(0.8, 0.3, len, c, 0, 0, 0));
  g.add(box(0.25, 0.45, len, shade(c, -0.08), -0.28, 0.3, 0));
  g.add(box(0.8, 0.4, 0.2, shade(c, -0.04), 0, 0.15, -len / 2 + 0.1));
  g.add(box(0.8, 0.4, 0.2, shade(c, -0.04), 0, 0.15, len / 2 - 0.1));
  for (let i = 0; i < len - 0.5; i++) g.add(box(0.5, 0.1, 0.85, shade(c, 0.06), 0.1, 0.3, -len / 2 + 0.7 + i));
  return g;
}

export function coffeeTable(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.7, 0.05, 0.9, '#3d2e22', 0, 0.35, 0));
  g.add(box(0.6, 0.35, 0.8, '#5d4632', 0, 0, 0));
  g.add(box(0.2, 0.02, 0.28, '#f05a7e', 0.05, 0.4, 0.1));
  return g;
}

export function pingPong(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.9, 0.05, 0.95, '#2d6a4f', 0, 0.62, 0));
  g.add(box(0.02, 0.01, 0.95, '#ffffff', 0, 0.67, 0, false));
  g.add(box(0.03, 0.12, 0.95, '#e8e8e8', 0, 0.67, 0));
  g.add(box(0.1, 0.62, 0.6, '#333', -0.7, 0, 0));
  g.add(box(0.1, 0.62, 0.6, '#333', 0.7, 0, 0));
  return g;
}

/** Canvas-backed picture on a wall. Returns the mesh and a redraw function. */
export function wallCanvas(w: number, h: number, pxW: number, pxH: number) {
  const c = document.createElement('canvas');
  c.width = pxW;
  c.height = pxH;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const tex = pixelTexture(c);
  const mesh = plane(w, h, tex);
  return { mesh, ctx, tex, canvas: c };
}
