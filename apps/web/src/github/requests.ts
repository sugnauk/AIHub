/** Text of the comments the dashboard posts to summon agents. Each carries a hidden op marker. */
import type { AgentConfig, ProjectConfig } from '@aihub/shared';
import type { OpKind } from './model';

export const opMarker = (kind: OpKind, agentId: string) => `<!-- aihub-op:${kind}:${agentId} -->`;
export const OP_RE = /<!-- aihub-op:(\w+):([\w-]+) -->/;
export const OP_RE_ALL = /<!-- aihub-op:(\w+):([\w-]+) -->/g;
export const OFFICE_MARK = '<!-- aihub-office -->';

/** One office-chat message for one or more agents: their triggers all go in a single comment. */
export function officeChatRequest(text: string, agents: AgentConfig[]): string {
  return [
    text,
    '',
    `— ${agents.map((a) => a.trigger).join(' ')} (office chat: please reply to the producer's message above in 1–3 friendly sentences. Discussion only: don't change any code or open branches.)`,
    '',
    OFFICE_MARK,
    ...agents.map((a) => opMarker('chat', a.id)),
  ].join('\n');
}
/** The producer's own words from an office-chat comment. */
export const officeChatText = (body: string) => body.split('\n\n— ')[0].trim();

/** How an agent asks for temporary helpers (the producer approves them on the dashboard). */
export const HELPER_HOWTO =
  'If a separable part of this work (tests, assets, research, docs) would go faster with help, you may propose up to 2 temporary helpers ' +
  'by adding a ```aihub-helpers block with a JSON array of {"name": short first name, "role": e.g. "Tester", "task": what exactly they should do}. ' +
  "Don't do that part yourself; the producer approves helpers and they run as separate tasks.";

const persona = (h?: { name: string; role: string }, parent?: AgentConfig) =>
  h ? `You are acting as **${h.name}**, a temporary ${h.role} helping ${parent?.name ?? 'the team'}. Sign your comments as **${h.name} (${parent?.name}'s helper):** and keep your usual hidden marker. Do only this task; don't propose more helpers.\n\n` : '';

export function helperRequest(parent: AgentConfig, helper: { name: string; role: string }, p: ProjectConfig, issueNumber: number): string {
  return workRequest(parent, p, issueNumber, helper).replace(opMarker('work', parent.id), opMarker('helper', parent.id));
}

export function workRequest(a: AgentConfig, p: ProjectConfig, issueNumber: number, helper?: { name: string; role: string }): string {
  if (a.kind === 'codex') {
    return `${a.trigger} ${persona(helper, a)}Please implement this issue and open a pull request into \`${p.baseBranch}\` whose description says "Closes #${issueNumber}". Follow the existing code style and run the project's tests/build if there are any.${helper ? '' : ` ${HELPER_HOWTO}`}\n\n${opMarker('work', a.id)}`;
  }
  return [
    `${a.trigger} ${persona(helper, a)}Please implement this issue.`,
    '',
    `- Follow the existing code style; run the project's tests/build if there are any.`,
    `- Commit your work to your branch. AIHub opens the pull request into \`${p.baseBranch}\` for you.`,
    `- Finish with a short summary of what changed and what a reviewer should check.`,
    `- If you can't do it, reply with BLOCKED and the reason.`,
    ...(helper ? [] : [`- ${HELPER_HOWTO}`]),
    '',
    opMarker('work', a.id),
  ].join('\n');
}

export function reviewRequest(a: AgentConfig, issueNumber: number): string {
  if (a.reviewTrigger) return `${a.reviewTrigger}\n\n${opMarker('review', a.id)}`;
  return `${a.trigger} Please review this pull request (for issue #${issueNumber}). Start your reply with a line \`VERDICT: APPROVE\` or \`VERDICT: CHANGES\`, then concise, actionable notes. Only request changes for real problems. Don't push any changes yourself.\n\n${opMarker('review', a.id)}`;
}

export function fixRequest(a: AgentConfig, helper?: { name: string; role: string }): string {
  return `${a.trigger} ${persona(helper, a)}Please address the review feedback above and push the fixes to this pull request's branch. Reply with a short summary of what you changed.\n\n${opMarker('fix', a.id)}`;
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
