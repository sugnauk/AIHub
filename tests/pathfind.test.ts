import { describe, expect, it } from 'vitest';
import { findPath } from '../apps/web/src/office/pathfind';
import { D, DESK_SEATS, DOOR, IDLE_SPOTS, MEETING_SEATS, W, isBlocked } from '../apps/web/src/office/layout';

describe('pathfinding', () => {
  it('routes around walls', () => {
    const wall = (x: number, z: number) => x === 2 && z < 4;
    const p = findPath(5, 5, wall, [0, 0], [4, 0])!;
    expect(p.at(-1)).toEqual([4, 0]);
    expect(p.every(([x, z]) => !wall(x, z))).toBe(true);
  });
  it('returns null when unreachable', () => {
    expect(findPath(3, 3, (x) => x === 1, [0, 0], [2, 2])).toBeNull();
  });
  it('every office spot is reachable from the door', () => {
    for (const s of [...DESK_SEATS, ...MEETING_SEATS, ...IDLE_SPOTS]) {
      const blocked = (x: number, z: number) => isBlocked(x, z) && !(x === s.x && z === s.z);
      expect(findPath(W, D, blocked, [DOOR.x, DOOR.z], [s.x, s.z]), `${s.x},${s.z}`).not.toBeNull();
    }
  });
});
