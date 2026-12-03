import type { AgentConfig, AgentState, LogEntry } from '@aihub/shared';

/** work = may edit files in cwd; review/chat = read-only. */
export type RunMode = 'work' | 'review' | 'chat';

export interface RunRequest {
  prompt: string;
  cwd: string;
  mode: RunMode;
  /** Previous session/thread id to resume (keeps context across rework rounds). */
  resume?: string;
  /** Extra system instructions (role brief etc.). */
  system: string;
}

export interface RunResult {
  ok: boolean;
  text: string;
  turns: number;
  sessionId?: string;
  error?: string;
}

export interface AgentHooks {
  state(state: AgentState, detail?: string): void;
  log(kind: LogEntry['kind'], text: string): void;
}

export abstract class Agent {
  constructor(public readonly cfg: AgentConfig, protected hooks: AgentHooks) {}
  abstract run(req: RunRequest, signal: AbortSignal): Promise<RunResult>;
  /** Quick check whether this agent can run at all (CLI installed, logged in, ...). */
  async healthcheck(): Promise<string | null> {
    return null;
  }
}

export function clip(s: string, n = 400): string {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
