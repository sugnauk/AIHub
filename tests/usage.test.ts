import { describe, expect, it } from 'vitest';
import { LIMIT_RE, USAGE_WINDOW_MS, estimateUsage } from '../packages/shared/src/index';

const M = 60e3, H = 60 * M;
const T0 = Date.UTC(2026, 11, 3, 9);

describe('estimateUsage (5-hour window)', () => {
  it('is empty with no activity', () => {
    expect(estimateUsage([], T0, 120)).toEqual({ used: 0, activeMinutes: 0, budgetMinutes: 120 });
  });

  it('opens a window at the first job and adds up active minutes', () => {
    const u = estimateUsage([{ start: T0, end: T0 + 30 * M }, { start: T0 + H, end: T0 + H + 30 * M }], T0 + 2 * H, 120);
    expect(u.windowStart).toBe(T0);
    expect(u.resetsAt).toBe(T0 + USAGE_WINDOW_MS);
    expect(u.activeMinutes).toBe(60);
    expect(u.used).toBeCloseTo(0.5);
  });

  it('merges overlapping jobs and counts running ones up to now', () => {
    const u = estimateUsage([{ start: T0, end: T0 + 40 * M }, { start: T0 + 20 * M, end: T0 + 60 * M }, { start: T0 + 90 * M, end: Infinity }], T0 + 100 * M, 120);
    expect(u.activeMinutes).toBe(70);
  });

  it('starts a fresh window after five hours', () => {
    const u = estimateUsage([{ start: T0, end: T0 + 100 * M }, { start: T0 + 6 * H, end: T0 + 6 * H + 12 * M }], T0 + 6.5 * H, 120);
    expect(u.windowStart).toBe(T0 + 6 * H);
    expect(u.activeMinutes).toBe(12);
    expect(estimateUsage([{ start: T0, end: T0 + 100 * M }], T0 + 5.5 * H, 120).used).toBe(0);
  });

  it('caps at 1 and treats a reported limit as exhausted', () => {
    expect(estimateUsage([{ start: T0, end: T0 + 300 * M }], T0 + 4 * H, 60).used).toBe(1);
    const u = estimateUsage([{ start: T0, end: T0 + 5 * M }], T0 + H, 120, [T0 + 30 * M]);
    expect(u.used).toBe(1);
    expect(u.limitHit).toBe(true);
    expect(estimateUsage([], T0 + 6 * H, 120, [T0 + 30 * M]).used).toBe(0); // reset since
  });

  it('recognises limit messages', () => {
    for (const t of ['Claude AI usage limit reached|1764800000', "You've hit your usage limit.", 'Rate limit exceeded']) expect(LIMIT_RE.test(t)).toBe(true);
    expect(LIMIT_RE.test('Added a limit to the deck size')).toBe(false);
  });
});
