import { describe, expect, it } from 'vitest';
import { parseTaskList, parseVerdict } from '../apps/server/src/orchestrator/prompts';
import { canTransition, slugify } from '../packages/shared/src/index';

describe('review verdicts', () => {
  it('reads approve / changes', () => {
    expect(parseVerdict('VERDICT: APPROVE\nnice').approve).toBe(true);
    expect(parseVerdict('VERDICT: CHANGES\n- fix x')).toEqual({ approve: false, notes: '- fix x' });
    expect(parseVerdict('looks fine').approve).toBe(false);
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
    expect(canTransition('in_review', 'ready_to_merge')).toBe(true);
    expect(canTransition('todo', 'done')).toBe(false);
    expect(canTransition('done', 'todo')).toBe(false);
  });
  it('slugifies', () => {
    expect(slugify('Add Card Shuffle! Animation')).toBe('add-card-shuffle-animation');
  });
});
