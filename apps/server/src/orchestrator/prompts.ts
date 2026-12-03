import type { AgentConfig, ChatMessage, ProjectConfig, Task } from '@aihub/shared';

export function systemPrompt(agent: AgentConfig, team: AgentConfig[]): string {
  const mates = team.filter((a) => a.id !== agent.id).map((a) => `${a.name} (${a.role})`).join(', ');
  return [
    `You are ${agent.name}, ${agent.role} at AIHub, a small studio of AI developers building games together.`,
    `Your teammates: ${mates || 'none'}. A human producer approves tasks and merges pull requests.`,
    agent.roleBrief,
    'Be concise in chat. Never push to git or open pull requests yourself: the hub does that after you finish.',
  ].join('\n');
}

export function workPrompt(p: ProjectConfig, task: Task, branch: string, feedback?: string): string {
  return [
    `Project: ${p.name} (${p.repo}). You are in a git worktree on branch \`${branch}\`, based on \`${p.baseBranch}\`.`,
    '',
    `## Task: ${task.title}`,
    task.spec || '(no further spec)',
    feedback ? `\n## Reviewer feedback to address\n${feedback}` : '',
    '',
    '## Rules',
    '- Read the relevant code first and follow the existing style.',
    "- If the project has tests, a build or a linter, run them and make them pass.",
    '- Commit your work with clear messages (`git add` + `git commit`). Do not push and do not open a PR.',
    '- Only change files inside this directory.',
    '- Finish with a short summary of what you changed and what the reviewer should check.',
    '- If you cannot do the task, start your final reply with `BLOCKED:` and explain why.',
  ].join('\n');
}

export function reviewPrompt(p: ProjectConfig, task: Task, author: AgentConfig, diff: string): string {
  return [
    `You are reviewing a pull request by ${author.name} on ${p.name} (${p.repo}). The branch is checked out in the current directory; you may read any file.`,
    '',
    `## Task\n${task.title}\n${task.spec}`,
    '',
    '## Diff',
    '```diff',
    diff,
    '```',
    '',
    'Review for correctness, bugs, missing tests, readability and (for gameplay code) game design/balance.',
    'Start your reply with exactly one line: `VERDICT: APPROVE` or `VERDICT: CHANGES`.',
    'Then give concise, actionable notes (bullet points). Only request changes for real problems.',
  ].join('\n');
}

export function meetingPrompt(topic: string, p: ProjectConfig | undefined, transcript: ChatMessage[], names: Record<string, string>, round: number, rounds: number): string {
  const lines = transcript.map((m) => `${names[m.from] ?? m.from}: ${m.text}`).join('\n');
  return [
    `You are in a team meeting${p ? ` about ${p.name} (${p.repo}; the repo is in the current directory, you may read it)` : ''}.`,
    `Topic: ${topic}`,
    '',
    lines ? `Transcript so far:\n${lines}` : 'You are speaking first.',
    '',
    `This is round ${round} of ${rounds}. Reply with 1-4 sentences: your concrete view, building on or challenging what others said. No preamble, no headings.`,
  ].join('\n');
}

export function summaryPrompt(topic: string, transcript: ChatMessage[], names: Record<string, string>): string {
  const lines = transcript.map((m) => `${names[m.from] ?? m.from}: ${m.text}`).join('\n');
  return [
    `You chaired a team meeting. Topic: ${topic}`,
    '',
    `Transcript:\n${lines}`,
    '',
    'Write a short summary of what was decided (3-6 bullet points). Then propose the next tasks as small, independently shippable units of work,',
    'in a fenced ```json block containing an array of {"title": string, "spec": string} (max 6 tasks). The spec must be clear enough for another developer.',
  ].join('\n');
}

export function chatPrompt(fromHuman: string, history: ChatMessage[], names: Record<string, string>): string {
  const lines = history.slice(-12).map((m) => `${names[m.from] ?? m.from}: ${m.text}`).join('\n');
  return [lines ? `Recent conversation:\n${lines}\n` : '', `The producer says: ${fromHuman}`, '', 'Reply briefly and helpfully.'].join('\n');
}

export function parseVerdict(text: string): { approve: boolean; notes: string } {
  const m = /VERDICT:\s*(APPROVE|CHANGES)/i.exec(text);
  const notes = text.replace(/^.*VERDICT:.*$/im, '').trim();
  return { approve: !!m && m[1].toUpperCase() === 'APPROVE', notes: notes || (m ? '' : 'Reviewer did not give a verdict.') };
}

export function parseTaskList(text: string): { title: string; spec: string }[] {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  for (const b of blocks.reverse()) {
    try {
      const arr = JSON.parse(b);
      if (Array.isArray(arr)) {
        return arr
          .filter((t) => t && typeof t.title === 'string')
          .slice(0, 10)
          .map((t) => ({ title: String(t.title).slice(0, 120), spec: String(t.spec ?? '') }));
      }
    } catch {
      /* try next */
    }
  }
  return [];
}
