import fs from 'node:fs';
import path from 'node:path';
import type { AgentState } from '@aihub/shared';
import { Agent, type RunRequest, type RunResult } from './Agent.ts';

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))), { once: true });
  });

const LINES = [
  'I think the deck-building loop needs a clearer reward moment.',
  'What if roulette outcomes feed into the card rarity table?',
  'Let us keep the PR small and add a test for the edge case.',
  'The balancing numbers feel too generous in the early game.',
  'I can take the UI side if someone handles the data model.',
  'Agreed. Let us ship a prototype and playtest it.',
];

/** Fake agent for developing the office without spending any usage. */
export class MockAgent extends Agent {
  speed = Number(process.env.AIHUB_MOCK_SPEED ?? 1);

  async run(req: RunRequest, signal: AbortSignal): Promise<RunResult> {
    const step = async (state: AgentState, detail: string, ms: number) => {
      this.hooks.state(state, detail);
      this.hooks.log(state === 'thinking' ? 'text' : 'tool', detail);
      await sleep(ms / this.speed, signal);
    };
    try {
      if (req.mode === 'chat') {
        await step('thinking', 'pondering…', 2500);
        const isSummary = /summar/i.test(req.prompt);
        const text = isSummary
          ? 'Summary: we agreed on a small prototype.\n```json\n[{"title":"Prototype rarity table","spec":"Add a data-driven rarity table for booster packs."},{"title":"Add playtest notes doc","spec":"Create docs/playtest.md with a template."}]\n```'
          : LINES[Math.floor(Math.random() * LINES.length)];
        this.hooks.log('result', text);
        return { ok: true, text, turns: 1 };
      }
      if (req.mode === 'review') {
        await step('reviewing', 'Reading diff', 3000);
        await step('reviewing', 'Checking tests', 2500);
        const approve = Math.random() > 0.3;
        const text = approve ? 'VERDICT: APPROVE\nLooks good, small and focused.' : 'VERDICT: CHANGES\nPlease add a test for the empty-deck case.';
        this.hooks.log('result', text);
        return { ok: true, text, turns: 2 };
      }
      await step('thinking', 'Planning the change', 3000);
      await step('reading', 'Read src/game.ts', 3000);
      await step('typing', 'Edit src/game.ts', 5000);
      await step('running', 'npm test', 4000);
      await step('typing', 'Write notes', 2500);
      // Leave a real file so the git flow can be exercised against a local repo if desired.
      if (fs.existsSync(req.cwd)) {
        fs.appendFileSync(path.join(req.cwd, 'AIHUB_MOCK.md'), `- ${this.cfg.name}: ${new Date().toISOString()}\n`);
      }
      const text = 'Implemented the change and committed it.';
      this.hooks.log('result', text);
      return { ok: true, text, turns: 5, sessionId: `mock-${Date.now()}` };
    } catch (e) {
      return { ok: false, text: '', turns: 0, error: (e as Error).message };
    }
  }
}
