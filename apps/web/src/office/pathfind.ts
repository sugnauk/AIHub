export type Tile = [number, number];

/** 4-directional A* on a tile grid. Returns path excluding start, or null. */
export function findPath(w: number, d: number, blocked: (x: number, z: number) => boolean, start: Tile, goal: Tile): Tile[] | null {
  const key = (x: number, z: number) => z * w + x;
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < d;
  if (!inside(...goal) || blocked(...goal)) return null;
  if (start[0] === goal[0] && start[1] === goal[1]) return [];
  const h = (x: number, z: number) => Math.abs(x - goal[0]) + Math.abs(z - goal[1]);
  const open: { x: number; z: number; f: number; g: number }[] = [{ x: start[0], z: start[1], g: 0, f: h(...start) }];
  const came = new Map<number, number>();
  const gScore = new Map<number, number>([[key(...start), 0]]);
  const closed = new Set<number>();
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    const ck = key(cur.x, cur.z);
    if (cur.x === goal[0] && cur.z === goal[1]) {
      const path: Tile[] = [];
      let k: number | undefined = ck;
      while (k !== undefined && k !== key(...start)) {
        path.push([k % w, Math.floor(k / w)]);
        k = came.get(k);
      }
      return path.reverse();
    }
    if (closed.has(ck)) continue;
    closed.add(ck);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, nz = cur.z + dz;
      if (!inside(nx, nz) || blocked(nx, nz)) continue;
      const nk = key(nx, nz);
      if (closed.has(nk)) continue;
      const g = cur.g + 1;
      if (g < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, g);
        came.set(nk, ck);
        open.push({ x: nx, z: nz, g, f: g + h(nx, nz) });
      }
    }
  }
  return null;
}
