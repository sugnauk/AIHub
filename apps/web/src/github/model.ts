/**
 * Pure mapping from GitHub objects (issues, PRs, comments, workflow runs) to AIHub's
 * Task / ChatMessage / AgentStatus model. No network access here, so it is unit-tested.
 */
import type { AgentConfig, AgentState, ChatMessage, ProjectConfig, Task, TaskStatus } from '@aihub/shared';

export const L = {
  task: 'aihub',
  backlog: 'aihub:backlog',
  progress: 'aihub:in-progress',
  ready: 'aihub:ready',
  changes: 'aihub:changes',
  blocked: 'aihub:blocked',
  meeting: 'aihub:meeting',
  chat: 'aihub:chat',
  helper: 'aihub:helper',
  agent: (id: string) => `agent:${id}`,
  reviewer: (id: string) => `reviewer:${id}`,
};

export const LABEL_COLORS: Record<string, string> = {
  [L.task]: 'f2b84b',
  [L.backlog]: 'c5a46e',
  [L.progress]: '2563eb',
  [L.ready]: '16a34a',
  [L.changes]: 'dc2626',
  [L.blocked]: '6b7280',
  [L.meeting]: 'd97706',
  [L.chat]: '8b5cf6',
  [L.helper]: '0ea5e9',
};

// ---- minimal shapes of the GitHub REST objects we use
export interface GhLabel { name: string }
export interface GhUser { login: string; type?: string }
export interface GhIssue {
  number: number; title: string; body: string | null; state: 'open' | 'closed'; html_url: string;
  labels: (GhLabel | string)[]; created_at: string; updated_at: string; user: GhUser | null; pull_request?: unknown;
}
export interface GhPull {
  number: number; title: string; body: string | null; state: 'open' | 'closed'; merged_at: string | null; html_url: string;
  head: { ref: string }; base: { ref: string }; user: GhUser | null; created_at: string; updated_at: string;
}
export interface GhComment {
  id: number; body: string; user: GhUser | null; created_at: string; updated_at: string; html_url: string; issue_url?: string;
}
export interface GhReview { id: number; body: string | null; user: GhUser | null; state: string; submitted_at: string; html_url: string }
export interface GhRun {
  id: number; status: string; conclusion: string | null; display_title?: string; event: string; html_url: string;
  created_at: string; updated_at: string; run_started_at?: string;
}

export const labelNames = (i: { labels: (GhLabel | string)[] }) => i.labels.map((l) => (typeof l === 'string' ? l : l.name));
export const taskId = (p: ProjectConfig, n: number) => `${p.id}#${n}`;
export const issueNumberFromUrl = (url?: string) => (url ? Number(url.split('/').pop()) : NaN);

/** Find the PR implementing an issue: branch `…issue-<n>-…`, or "#<n>" / "Closes #<n>" in title/body. */
export function linkPull(issueNumber: number, pulls: GhPull[]): GhPull | undefined {
  const branchRe = new RegExp(`(^|[/-])issue-${issueNumber}(-|$)`);
  const bodyRe = new RegExp(`(^|[^\\w&])#${issueNumber}(?!\\d)`);
  const matches = pulls.filter((p) => branchRe.test(p.head.ref) || bodyRe.test(p.body ?? '') || bodyRe.test(p.title));
  // prefer open, then most recent
  return matches.sort((a, b) => (a.state === b.state ? b.updated_at.localeCompare(a.updated_at) : a.state === 'open' ? -1 : 1))[0];
}

export function deriveStatus(labels: string[], issueState: 'open' | 'closed', pr?: GhPull): TaskStatus {
  if (issueState === 'closed' || pr?.merged_at) return 'done';
  if (pr && pr.state === 'open') {
    if (labels.includes(L.ready)) return 'ready_to_merge';
    if (labels.includes(L.changes)) return 'changes_requested';
    return 'in_review';
  }
  if (labels.includes(L.backlog)) return 'backlog';
  if (labels.includes(L.progress)) return 'in_progress';
  return 'todo';
}

export const HELPER_RE = /<!-- aihub-helper (\{.*?\}) -->/;
export interface HelperMeta { name: string; role: string; parent: string; source: string; parentIssue?: number }
export function helperMeta(body: string | null): HelperMeta | null {
  const m = HELPER_RE.exec(body ?? '');
  if (!m) return null;
  try { return JSON.parse(m[1]) as HelperMeta; } catch { return null; }
}
export const DECLINED_RE = /<!-- aihub-helper-declined:([\w:-]+) -->/g;

export function issueToTask(p: ProjectConfig, issue: GhIssue, pulls: GhPull[], agents: AgentConfig[]): Task {
  const labels = labelNames(issue);
  const pr = linkPull(issue.number, pulls);
  const agentOf = (prefix: string) => agents.find((a) => labels.includes(`${prefix}:${a.id}`))?.id;
  let assignee = agentOf('agent');
  if (!assignee && pr) assignee = agentForBranch(pr.head.ref, agents) ?? agentForLogin(pr.user?.login, agents);
  return {
    id: taskId(p, issue.number),
    number: issue.number,
    url: issue.html_url,
    projectId: p.id,
    title: issue.title,
    spec: (issue.body ?? '').replace(/<!--[\s\S]*?-->/g, '').trim(),
    helper: labels.includes(L.helper) ? helperMeta(issue.body) ?? { name: 'Helper', role: 'Helper' } : undefined,
    status: deriveStatus(labels, issue.state, pr),
    assignee,
    reviewer: agentOf('reviewer'),
    branch: pr?.head.ref,
    prUrl: pr?.html_url,
    prNumber: pr?.number,
    reviewNotes: labels.includes(L.blocked) ? 'Blocked: the agent finished without opening a PR. Check its comment, then click Retry.' : undefined,
    createdBy: 'human',
    createdAt: Date.parse(issue.created_at),
    updatedAt: Date.parse(issue.updated_at),
  };
}

export function agentForBranch(ref: string, agents: AgentConfig[]): string | undefined {
  const m = /^ai\/([\w-]+)\//.exec(ref);
  if (m && agents.some((a) => a.id === m[1])) return m[1];
  if (ref.startsWith('codex/')) return agents.find((a) => a.kind === 'codex')?.id;
  return undefined;
}

export function agentForLogin(login: string | undefined, agents: AgentConfig[]): string | undefined {
  if (!login) return undefined;
  const matches = agents.filter((a) => a.githubLogin.toLowerCase() === login.toLowerCase());
  return matches.length === 1 ? matches[0].id : undefined;
}

/** Hidden marker Claude agents put in their comments (see the workflow's system prompt). */
export const marker = (agentId: string) => `<!-- aihub:${agentId} -->`;

/**
 * Who wrote a comment? Human → 'human'. Bots: explicit marker, then unique login,
 * then the workflow run linked from the comment ("View job" link), then null.
 */
export function attribute(c: { body: string; user: GhUser | null }, agents: AgentConfig[], runAgent: Map<number, string>, me: string): string | null {
  const login = c.user?.login ?? '';
  const mk = /<!-- aihub:([\w-]+) -->/.exec(c.body);
  if (mk && agents.some((a) => a.id === mk[1])) return mk[1];
  const byLogin = agentForLogin(login, agents);
  if (byLogin) return byLogin;
  const run = /\/actions\/runs\/(\d+)/.exec(c.body);
  if (run && runAgent.has(Number(run[1]))) return runAgent.get(Number(run[1]))!;
  if (agents.some((a) => a.githubLogin.toLowerCase() === login.toLowerCase())) return null; // ambiguous bot
  if (login.toLowerCase() === me.toLowerCase()) return 'human';
  return c.user?.type === 'Bot' ? null : 'human';
}

/** Clean up a comment for display in bubbles / feed. */
export function cleanBody(body: string, agents: AgentConfig[]): string {
  let t = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<img[^>]*>/g, '')
    .replace(/<details>[\s\S]*?<\/details>/g, '')
    .replace(/\[View job\]\([^)]*\)/gi, '')
    .replace(/\*\*Claude finished[^*]*\*\*[^\n]*/gi, '')
    .replace(/—{2,}|-{3,}/g, '');
  if (/Claude Code is working|Claude is working/i.test(t) && t.replace(/[\s\S]*?working[…\.]*/i, '').trim().length < 40) return 'working on it…';
  for (const a of agents) t = t.replace(new RegExp(`^\\s*\\*\\*${a.name}:\\*\\*\\s*`, 'i'), '');
  t = t.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`#>]/g, '').replace(/\n{2,}/g, '\n').trim();
  return t;
}

export function toMessage(c: GhComment, from: string, channel: string, agents: AgentConfig[]): ChatMessage {
  return { id: `c${c.id}:${c.updated_at}`, from, channel, text: cleanBody(c.body, agents), ts: Date.parse(c.updated_at), url: c.html_url };
}

// ---------------------------------------------------------------- pending operations
export type OpKind = 'work' | 'review' | 'fix' | 'meeting' | 'summary' | 'chat' | 'helper';
export interface Op {
  id: string;
  agentId: string;
  kind: OpKind;
  projectId: string;
  number: number; // issue or PR number the request was posted on
  taskId?: string;
  postedAt: number;
  resolvedAt?: number;
  /** title of the issue/PR it was posted on; comment-triggered runs are named after it */
  title?: string;
}

export const OP_TIMEOUT_MS: Record<'claude' | 'codex' | 'mock', number> = { claude: 75 * 60e3, codex: 60 * 60e3, mock: 10 * 60e3 };

export interface AgentActivity {
  runsInProgress: { runId: number; projectId: string; title: string; url: string; startedAt: number }[];
  runsCompleted: { runId: number; projectId: string; finishedAt: number; startedAt: number; conclusion: string | null; title?: string }[];
  /** replies (comments/reviews) by this agent: where and when */
  replies: { projectId: string; number: number; at: number; working: boolean }[];
  /** times the agent said it hit its usage limit */
  limitHits: number[];
}

/** Has the agent answered this request? */
export function opResolved(op: Op, agent: AgentConfig, act: AgentActivity, now: number): boolean {
  if (op.resolvedAt) return true;
  if (now - op.postedAt > OP_TIMEOUT_MS[agent.kind]) return true;
  if (agent.kind === 'claude') {
    // runs triggered by a comment are named after the issue/PR, so match on that when we can
    // (an account can run its own job and its helpers' jobs at the same time)
    const mine = (r: { projectId: string; title?: string }) => r.projectId === op.projectId && (!op.title || !r.title || r.title === op.title);
    if (act.runsInProgress.some((r) => mine(r) && r.startedAt >= op.postedAt - 120e3)) return false;
    return act.runsCompleted.some((r) => mine(r) && r.startedAt >= op.postedAt - 30e3);
  }
  return act.replies.some((r) => r.projectId === op.projectId && r.number === op.number && r.at > op.postedAt && !r.working);
}

const KIND_STATE: Record<OpKind, AgentState> = { work: 'typing', fix: 'typing', review: 'reviewing', meeting: 'meeting', summary: 'meeting', chat: 'thinking', helper: 'typing' };

export function agentState(agent: AgentConfig, openOps: Op[], act: AgentActivity): { state: AgentState; detail?: string } {
  const run = act.runsInProgress[0];
  const op = openOps[0];
  if (op) return { state: KIND_STATE[op.kind], detail: run?.title };
  if (run) return { state: 'typing', detail: run.title };
  return { state: 'idle' };
}
