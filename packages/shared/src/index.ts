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
}

export interface AgentConfig {
  id: string;
  name: string;
  kind: AgentKind;
  role: string;
  /** Free-text role description injected into the agent's system prompt. */
  roleBrief: string;
  /** For claude agents: CLAUDE_CONFIG_DIR used for this account's login. */
  configDir?: string;
  model?: string;
  /** Capabilities used by the scheduler when matching tasks. */
  canImplement: boolean;
  canReview: boolean;
  isLead?: boolean;
  look: AgentLook;
  maxTurns?: number;
}

export interface ProjectConfig {
  id: string;
  name: string;
  repo: string; // owner/name
  baseBranch: string; // integration branch PRs target, e.g. develop
  color: string;
}

export interface HubConfig {
  projects: ProjectConfig[];
  agents: AgentConfig[];
  workspaceDir: string;
  /** If true agents never push/open PRs; they only commit locally. */
  dryRun?: boolean;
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
  id: string;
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
}

export interface ChatMessage {
  id: string;
  /** 'human', 'system' or an agent id */
  from: string;
  /** channel: 'office' (general), 'meeting:<id>', 'agent:<id>' (DM), 'task:<id>' */
  channel: string;
  text: string;
  ts: number;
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
}

export interface LogEntry {
  agentId: string;
  ts: number;
  kind: 'text' | 'tool' | 'result' | 'error' | 'system';
  text: string;
}

/** Messages pushed from server to clients over WebSocket. */
export type ServerEvent =
  | { type: 'snapshot'; config: PublicConfig; tasks: Task[]; agents: AgentStatus[]; messages: ChatMessage[]; meetings: Meeting[]; paused: boolean }
  | { type: 'agent'; status: AgentStatus }
  | { type: 'log'; entry: LogEntry }
  | { type: 'task'; task: Task }
  | { type: 'task_deleted'; id: string }
  | { type: 'message'; message: ChatMessage }
  | { type: 'meeting'; meeting: Meeting }
  | { type: 'paused'; paused: boolean };

export interface PublicConfig {
  projects: ProjectConfig[];
  agents: Omit<AgentConfig, 'configDir'>[];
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
