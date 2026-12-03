import { describe, expect, it } from 'vitest';
import { parseHelperProposals } from '../packages/shared/src/index';

describe('parseHelperProposals', () => {
  it('reads an aihub-helpers block', () => {
    const text = 'Done the core.\n```aihub-helpers\n[{"name":"Tess","role":"Tester","task":"Write shuffle tests"}]\n```';
    expect(parseHelperProposals(text)).toEqual([{ name: 'Tess', role: 'Tester', task: 'Write shuffle tests' }]);
  });
  it('ignores other code blocks and junk', () => {
    expect(parseHelperProposals('```json\n[{"name":"x","task":"y"}]\n```')).toEqual([]);
    expect(parseHelperProposals('```aihub-helpers\nnot json\n```')).toEqual([]);
    expect(parseHelperProposals('```aihub-helpers\n[{"name":"NoTask"}]\n```')).toEqual([]);
  });
  it('caps at two and cleans names', () => {
    const many = JSON.stringify([1, 2, 3].map((i) => ({ name: `<b>H${i}</b>`, task: 't' })));
    const out = parseHelperProposals('```aihub-helpers\n' + many + '\n```');
    expect(out).toHaveLength(2);
    expect(out[0].name).toBe('bH1b');
    expect(out[0].role).toBe('Helper');
  });
});
