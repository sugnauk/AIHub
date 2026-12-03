import { describe, expect, it } from 'vitest';
import { canTransition, parseTaskList, parseVerdict, slugify } from '../packages/shared/src/index';

describe('review verdicts', () => {
  it('reads explicit verdicts', () => {
    expect(parseVerdict('VERDICT: APPROVE\nnice')).toMatchObject({ approve: true, explicit: true });
    expect(parseVerdict('**VERDICT: CHANGES**\n- fix x')).toMatchObject({ approve: false, explicit: true });
  });
  it('reads Codex-style reviews', () => {
    expect(parseVerdict("Codex Review: Didn't find any major issues. Nice work!").approve).toBe(true);
    expect(parseVerdict('P1: the deck can be empty here').approve).toBe(false);
  });
});

describe('meeting task extraction', () => {
  it('takes the last json block', () => {
    const text = 'Summary\n```json\n[{"title":"A","spec":"do a"},{"title":"B"}]\n```';
    expect(parseTaskList(text)).toEqual([{ title: 'A', spec: 'do a' }, { title: 'B', spec: '' }]);
    expect(parseTaskList('no tasks')).toEqual([]);
  });
});

describe('shared helpers', () => {
  it('enforces the task state machine', () => {
    expect(canTransition('todo', 'in_progress')).toBe(true);
    expect(canTransition('todo', 'done')).toBe(false);
  });
  it('slugifies', () => {
    expect(slugify('Add Card Shuffle! Animation')).toBe('add-card-shuffle-animation');
  });
});
