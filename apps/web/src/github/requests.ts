/** Text of the comments the dashboard posts to summon agents. Each carries a hidden op marker. */
import type { AgentConfig, ProjectConfig } from '@aihub/shared';
import type { OpKind } from './model';

export const opMarker = (kind: OpKind, agentId: string) => `<!-- aihub-op:${kind}:${agentId} -->`;
export const OP_RE = /<!-- aihub-op:(\w+):([\w-]+) -->/;

export function workRequest(a: AgentConfig, p: ProjectConfig, issueNumber: number): string {
  if (a.kind === 'codex') {
    return `${a.trigger} Please implement this issue and open a pull request into \`${p.baseBranch}\` whose description says "Closes #${issueNumber}". Follow the existing code style and run the project's tests/build if there are any.\n\n${opMarker('work', a.id)}`;
  }
  return [
    `${a.trigger} Please implement this issue.`,
    '',
    `- Follow the existing code style; run the project's tests/build if there are any.`,
    `- Commit your work to your branch. AIHub opens the pull request into \`${p.baseBranch}\` for you.`,
    `- Finish with a short summary of what changed and what a reviewer should check.`,
    `- If you can't do it, reply with BLOCKED and the reason.`,
    '',
    opMarker('work', a.id),
  ].join('\n');
}

export function reviewRequest(a: AgentConfig, issueNumber: number): string {
  if (a.reviewTrigger) return `${a.reviewTrigger}\n\n${opMarker('review', a.id)}`;
  return `${a.trigger} Please review this pull request (for issue #${issueNumber}). Start your reply with a line \`VERDICT: APPROVE\` or \`VERDICT: CHANGES\`, then concise, actionable notes. Only request changes for real problems. Don't push any changes yourself.\n\n${opMarker('review', a.id)}`;
}

export function fixRequest(a: AgentConfig): string {
  return `${a.trigger} Please address the review feedback above and push the fixes to this pull request's branch. Reply with a short summary of what you changed.\n\n${opMarker('fix', a.id)}`;
}

export function meetingTurnRequest(a: AgentConfig, round: number, rounds: number, first: boolean): string {
  return `${a.trigger} (Meeting · round ${round} of ${rounds}) ${first ? 'You are opening the discussion. ' : ''}Give your view on the topic in 2–4 sentences, building on or challenging what the others said above. Discussion only: don't change any code or create branches.\n\n${opMarker('meeting', a.id)}`;
}

export function summaryRequest(a: AgentConfig): string {
  return `${a.trigger} (Meeting · wrap-up) Summarise what we agreed in 3–6 bullet points. Then propose the next tasks as small, independently shippable pieces of work, in a \`\`\`json block containing an array of {"title": string, "spec": string} (max 6). Discussion only: don't change any code.\n\n${opMarker('summary', a.id)}`;
}

export function chatRequest(a: AgentConfig, text: string): string {
  return `${a.trigger} ${text}\n\n${opMarker('chat', a.id)}`;
}

export const MEETING_RE = /<!-- aihub-meeting (\{.*?\}) -->/;
export function meetingBody(topic: string, participants: string[], rounds: number): string {
  return `${topic}\n\n---\n_Team meeting run by AIHub. Agents take turns for ${rounds} round(s); the lead then summarises and proposes tasks._\n\n<!-- aihub-meeting ${JSON.stringify({ participants, rounds })} -->`;
}
