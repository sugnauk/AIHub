/** Office floor plan. Tile (x, z) sits at world (x, 0, z); back walls are at x=-0.5 and z=-0.5. */

export const W = 16;
export const D = 13;

/** Facing: which way an avatar looks. SE/SW face the camera, NE/NW face away. */
export type Facing = 'SE' | 'SW' | 'NE' | 'NW';

export interface Spot {
  x: number;
  z: number;
  facing: Facing;
  sit?: boolean;
  /** optional height offset when sitting (chair vs sofa) */
  seatY?: number;
}

export const DESKS: { x: number; z: number }[] = [
  { x: 1, z: 1 },
  { x: 4, z: 1 },
  { x: 7, z: 1 },
  { x: 10, z: 1 },
  { x: 1, z: 4 },
  { x: 10, z: 4 },
];
/** Chair in front of each desk, avatar faces the monitor (away from camera). */
export const DESK_SEATS: Spot[] = DESKS.map((d) => ({ x: d.x, z: d.z + 1, facing: 'NE', sit: true, seatY: 0.28 }));

export const MEETING_TABLE = { x: 4, z: 7, w: 3, d: 2 };
export const MEETING_SEATS: Spot[] = [
  { x: 3, z: 7, facing: 'SE', sit: true, seatY: 0.28 },
  { x: 7, z: 8, facing: 'NW', sit: true, seatY: 0.28 },
  { x: 5, z: 6, facing: 'SW', sit: true, seatY: 0.28 },
  { x: 5, z: 9, facing: 'NE', sit: true, seatY: 0.28 },
  { x: 3, z: 8, facing: 'SE', sit: true, seatY: 0.28 },
  { x: 7, z: 7, facing: 'NW', sit: true, seatY: 0.28 },
  { x: 4, z: 6, facing: 'SW', sit: true, seatY: 0.28 },
  { x: 6, z: 9, facing: 'NE', sit: true, seatY: 0.28 },
];

export const BOARD = { x0: 12, x1: 14 }; // whiteboard on back wall
export const DOOR: Spot = { x: 0, z: 6, facing: 'SE' };

export const IDLE_SPOTS: Spot[] = [
  { x: 14, z: 1, facing: 'SE' }, // coffee
  { x: 1, z: 7, facing: 'NW' }, // arcade
  { x: 0, z: 10, facing: 'SE', sit: true, seatY: 0.2 }, // sofa
  { x: 0, z: 11, facing: 'SE', sit: true, seatY: 0.2 },
  { x: 13, z: 0, facing: 'NE' }, // whiteboard
  { x: 14, z: 9, facing: 'SE' }, // water cooler
  { x: 8, z: 0, facing: 'NE' }, // window
  { x: 11, z: 11, facing: 'SW' }, // ping-pong
  { x: 12, z: 8, facing: 'SE' },
];

/** Tiles that cannot be walked on. */
const blockedTiles = new Set<string>();
const block = (x: number, z: number) => blockedTiles.add(`${x},${z}`);
for (const d of DESKS) { block(d.x, d.z); block(d.x + 1, d.z); }
for (let x = MEETING_TABLE.x; x < MEETING_TABLE.x + MEETING_TABLE.w; x++)
  for (let z = MEETING_TABLE.z; z < MEETING_TABLE.z + MEETING_TABLE.d; z++) block(x, z);
block(15, 0); block(15, 1); // coffee counter
block(0, 7); // arcade
block(15, 5); // plant
block(15, 9); // water cooler
block(1, 10); // coffee table
block(0, 0); block(15, 12); block(0, 2); block(7, 12); // plants / shelf
block(12, 11); block(13, 11); // ping-pong table (2 tiles)

export const isBlocked = (x: number, z: number) => blockedTiles.has(`${x},${z}`);
