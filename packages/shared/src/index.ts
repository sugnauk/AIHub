// Shared types between the AIHub server and web client.

export type AgentKind = 'claude' | 'codex' | 'mock';

/** Visual/behavioural state of an agent; drives avatar animation + location. */
export type AgentState =
  | 'offline'
  | 'idle'
  | 'thinking'
  | 'reading'
  | 'typing'
  | 'running'
  | 'reviewing'
  | 'meeting'
  | 'blocked';

export interface AgentLook {
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  hairStyle: 'short' | 'long' | 'spiky' | 'bun' | 'bald';
  accessory?: 'none' | 'glasses' | 'headphones' | 'cap';
  /** colour of the accessory (headphones, cap) */
  accent?: string;
  beard?: boolean;
}

export interface AgentConfig {
  id: string;
  name: string;
  kind: AgentKind;
  role: string;
  /** Free-text role description (used in the workflow's system prompt). */
  roleBrief: string;
  /** Phrase that summons this agent in an issue/PR comment, e.g. "/ada" or "@codex". */
  trigger: string;
  /** GitHub login the agent comments as, e.g. "claude[bot]" or "chatgpt-codex-connector[bot]". */
  githubLogin: string;
  /** Claude agents: name of the repo secret holding this account's `claude setup-token` token. */
  secretName?: string;
  /** Phrase used to request a code review (Codex has a dedicated "@codex review"). */
  reviewTrigger?: string;
  canImplement: boolean;
  canReview: boolean;
  isLead?: boolean;
  /**
   * Rough size of this account's 5-hour usage window, in minutes of agent work.
   * Providers don't publish usage, so AIHub estimates it from job time; tune this to your plan.
   */
  usageBudgetMinutes?: number;
  /** most temporary helpers this account may run at once (default 2) */
  maxHelpers?: number;
  look: AgentLook;
}

export interface ProjectConfig {
  id: string;
  name: string;
  repo: string; // owner/name
  baseBranch: string; // integration branch PRs target, e.g. develop
  color: string;
}

export interface HubConfig {
  /** Optional password lock for the whole dashboard: PBKDF2-SHA256 (310k rounds) of the password. */
  lockSalt?: string;
  lockHash?: string;
  projects: ProjectConfig[];
  agents: AgentConfig[];
}

export const TASK_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'changes_requested',
  'ready_to_merge',
  'done',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  /** `${projectId}#${issueNumber}` (or a random id in demo mode) */
  id: string;
  number?: number;
  url?: string;
  prNumber?: number;
  projectId: string;
  title: string;
  spec: string;
  status: TaskStatus;
  assignee?: string;
  reviewer?: string;
  branch?: string;
  prUrl?: string;
  reviewNotes?: string;
  createdBy: string; // 'human' or agent id
  createdAt: number;
  updatedAt: number;
  /** set on helper tasks: the helper's persona, running on the assignee's account */
  helper?: { name: string; role: string };
}

export interface ChatMessage {
  id: string;
  /** 'human', 'system' or an agent id */
  from: string;
  /** channel: 'office' (general), 'meeting:<id>', 'agent:<id>' (DM), 'task:<id>' */
  channel: string;
  text: string;
  ts: number;
  url?: string;
}

export interface Meeting {
  id: string;
  topic: string;
  projectId?: string;
  participants: string[];
  rounds: number;
  status: 'running' | 'done';
  summary?: string;
  startedAt: number;
}

export interface AgentStatus {
  id: string;
  state: AgentState;
  taskId?: string;
  detail?: string; // e.g. current tool / file
  paused: boolean;
  turnsToday: number;
  usage?: AgentUsage;
}

/** Estimated use of an agent's rolling 5-hour subscription window. */
export interface AgentUsage {
  /** 0..1 (1 = limit reached) */
  used: number;
  activeMinutes: number;
  budgetMinutes: number;
  /** when the current window started / resets (ms); absent when no window is open */
  windowStart?: number;
  resetsAt?: number;
  /** the agent reported hitting its usage limit */
  limitHit?: boolean;
}

export const USAGE_WINDOW_MS = 5 * 60 * 60 * 1000;
export const DEFAULT_USAGE_BUDGET_MIN = 120;
export const LIMIT_RE = /usage limit|rate[ -]limit|limit (?:reached|exceeded)|hit your (?:\w+ )?limit|out of (?:credits|usage)/i;

/**
 * Estimate a 5-hour usage window from activity intervals.
 * Like Claude's limits, a window opens at the first activity after the previous window ended
 * and lasts 5 hours. `used` is the active time inside the current window divided by the budget,
 * or 1 if the agent reported hitting its limit during the window.
 */
export function estimateUsage(
  intervals: { start: number; end: number }[],
  now: number,
  budgetMinutes = DEFAULT_USAGE_BUDGET_MIN,
  limitHits: number[] = [],
  windowMs = USAGE_WINDOW_MS,
): AgentUsage {
  const sorted = [...intervals, ...limitHits.map((t) => ({ start: t, end: t }))].filter((i) => i.start <= now).sort((a, b) => a.start - b.start);
  let windowStart: number | undefined;
  for (const i of sorted) if (windowStart === undefined || i.start >= windowStart + windowMs) windowStart = i.start;
  if (windowStart === undefined || now >= windowStart + windowMs) return { used: 0, activeMinutes: 0, budgetMinutes };
  const resetsAt = windowStart + windowMs;
  // merge overlaps, clip to [windowStart, now]
  let active = 0;
  let curS = -1, curE = -1;
  for (const i of sorted) {
    const s = Math.max(i.start, windowStart), e = Math.min(i.end, now);
    if (e <= s) continue;
    if (s > curE) { active += Math.max(0, curE - curS); curS = s; curE = e; }
    else curE = Math.max(curE, e);
  }
  active += Math.max(0, curE - curS);
  const activeMinutes = active / 60000;
  const limitHit = limitHits.some((t) => t >= windowStart! && t <= now);
  const used = limitHit ? 1 : Math.min(1, activeMinutes / Math.max(1, budgetMinutes));
  return { used, activeMinutes: Math.round(activeMinutes), budgetMinutes, windowStart, resetsAt, limitHit: limitHit || undefined };
}

export interface LogEntry {
  agentId: string;
  ts: number;
  kind: 'text' | 'tool' | 'result' | 'error' | 'system';
  text: string;
}

/** Messages pushed from server to clients over WebSocket. */
export type ServerEvent =
  | { type: 'snapshot'; config: PublicConfig; tasks: Task[]; agents: AgentStatus[]; messages: ChatMessage[]; meetings: Meeting[]; paused: boolean; helpers?: Helper[]; proposals?: HelperProposal[] }
  | { type: 'agent'; status: AgentStatus }
  | { type: 'log'; entry: LogEntry }
  | { type: 'task'; task: Task }
  | { type: 'task_deleted'; id: string }
  | { type: 'message'; message: ChatMessage }
  | { type: 'meeting'; meeting: Meeting }
  | { type: 'paused'; paused: boolean }
  | { type: 'helpers'; helpers: Helper[]; proposals: HelperProposal[] };

/** A temporary sub-agent: runs on its parent's account, appears in the office while it works. */
export interface Helper {
  id: string;
  name: string;
  role: string;
  parentId: string;
  taskId: string;
  /** working = its job is running; done = finished (character leaves) */
  state: 'waiting' | 'working' | 'done';
}

/** An agent asked for a helper; waits for the producer's approval. */
export interface HelperProposal {
  id: string;
  parentId: string;
  name: string;
  role: string;
  task: string;
  projectId: string;
  /** task the proposal came from */
  fromTaskId?: string;
  url?: string;
}

export const DEFAULT_MAX_HELPERS = 2;

/** Read helper proposals from an agent's message: a ```aihub-helpers block with [{name, role, task}]. */
export function parseHelperProposals(text: string): { name: string; role: string; task: string }[] {
  const m = /```aihub-helpers\s*([\s\S]*?)```/.exec(text);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[1]);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((h) => h && typeof h.name === 'string' && typeof h.task === 'string' && h.task.trim())
      .slice(0, DEFAULT_MAX_HELPERS)
      .map((h) => ({
        name: String(h.name).replace(/[^\p{L}\p{N} '-]/gu, '').trim().slice(0, 20) || 'Helper',
        role: String(h.role ?? 'Helper').slice(0, 40),
        task: String(h.task).slice(0, 600),
      }));
  } catch {
    return [];
  }
}

export interface PublicConfig {
  projects: ProjectConfig[];
  agents: AgentConfig[];
  /** true in demo mode (simulated agents) */
  mock: boolean;
}

/** Allowed task status transitions (enforced by the server). */
export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  backlog: ['todo', 'done'],
  todo: ['in_progress', 'backlog'],
  in_progress: ['in_review', 'todo', 'backlog'],
  in_review: ['ready_to_merge', 'changes_requested'],
  changes_requested: ['in_progress', 'todo'],
  ready_to_merge: ['done', 'changes_requested'],
  done: [],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return from === to || TASK_TRANSITIONS[from].includes(to);
}

export function slugify(s: string, max = 40): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '') || 'task';
}

/** Read a reviewer verdict. Claude reviewers are asked for a VERDICT line; Codex reviews are free text. */
export function parseVerdict(text: string): { approve: boolean; notes: string; explicit: boolean } {
  const m = /VERDICT:\s*\**\s*(APPROVE|CHANGES)/i.exec(text);
  const notes = text.replace(/^.*VERDICT:.*$/im, '').trim();
  if (m) return { approve: m[1].toUpperCase() === 'APPROVE', notes, explicit: true };
  // Codex: "Didn't find any major issues" / "no issues found" style replies count as approval.
  const clean = /(didn['’]t find any (major )?issues|no (major |significant )?issues (found|detected)|looks good to me|lgtm)/i.test(text);
  return { approve: clean, notes: text.trim(), explicit: false };
}

/** Extract a list of proposed tasks from the last ```json block in a message. */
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

/**
 * Who a message in the office chat is for: agents named in it ("Ada, …", "@bruno", "ask Gus"),
 * everyone ("@team", "everyone", "all of you"), or nobody in particular (empty list).
 */
export function chatAddressees(text: string, agents: Pick<AgentConfig, 'id' | 'name'>[]): string[] | 'all' {
  if (/(^|[^\w])@?(team|everyone|everybody|all of you|y'all|guys)\b/i.test(text)) return 'all';
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const said = (re: string) => new RegExp(re, 'i').test(text);
  return agents.filter((a) => said(`(^|[^\\w@])@?${esc(a.name)}\\b`) || said(`(^|[^\\w])@${esc(a.id)}\\b`)).map((a) => a.id);
}
