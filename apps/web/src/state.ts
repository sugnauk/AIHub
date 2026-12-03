import type { AgentStatus, ChatMessage, Helper, HelperProposal, LogEntry, Meeting, PublicConfig, ServerEvent, Task } from '@aihub/shared';

export interface ClientState {
  connected: boolean;
  config: PublicConfig | null;
  tasks: Map<string, Task>;
  agents: Map<string, AgentStatus>;
  messages: ChatMessage[];
  meetings: Map<string, Meeting>;
  logs: Map<string, LogEntry[]>;
  paused: boolean;
  projectFilter: string | null;
  helpers: Helper[];
  proposals: HelperProposal[];
}

export const state: ClientState = {
  connected: false,
  config: null,
  tasks: new Map(),
  agents: new Map(),
  messages: [],
  meetings: new Map(),
  logs: new Map(),
  paused: false,
  projectFilter: null,
  helpers: [],
  proposals: [],
};

type Listener = (ev: ServerEvent | { type: 'connection' } | { type: 'filter' }) => void;
const listeners = new Set<Listener>();
export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emit(ev: Parameters<Listener>[0]) {
  for (const l of listeners) l(ev);
}

function apply(ev: ServerEvent) {
  switch (ev.type) {
    case 'snapshot':
      state.config = ev.config;
      state.logs = new Map();
      state.tasks = new Map(ev.tasks.map((t) => [t.id, t]));
      state.agents = new Map(ev.agents.map((a) => [a.id, a]));
      state.messages = ev.messages;
      state.meetings = new Map(ev.meetings.map((m) => [m.id, m]));
      state.paused = ev.paused;
      state.helpers = ev.helpers ?? [];
      state.proposals = ev.proposals ?? [];
      break;
    case 'agent':
      state.agents.set(ev.status.id, ev.status);
      break;
    case 'task':
      state.tasks.set(ev.task.id, ev.task);
      break;
    case 'task_deleted':
      state.tasks.delete(ev.id);
      break;
    case 'message': {
      const i = state.messages.findIndex((m) => m.id === ev.message.id);
      if (i >= 0) {
        state.messages[i] = ev.message;
        break;
      }
      state.messages.push(ev.message);
      if (state.messages.length > 600) state.messages.splice(0, 100);
      break;
    }
    case 'meeting':
      state.meetings.set(ev.meeting.id, ev.meeting);
      break;
    case 'log': {
      const list = state.logs.get(ev.entry.agentId) ?? [];
      list.push(ev.entry);
      if (list.length > 400) list.splice(0, list.length - 400);
      state.logs.set(ev.entry.agentId, list);
      break;
    }
    case 'paused':
      state.paused = ev.paused;
      break;
    case 'helpers':
      state.helpers = ev.helpers;
      state.proposals = ev.proposals;
      break;
  }
}

// ------------------------------------------------------------------ backend
/** The dashboard talks either to GitHub (real agents) or to the in-browser demo. */
export interface Transport {
  start(onEvent: (ev: ServerEvent) => void): Promise<void> | void;
  stop(): void;
  request(method: string, url: string, body?: unknown): Promise<unknown>;
}

let transport: Transport | null = null;

export function receive(ev: ServerEvent) {
  apply(ev);
  emit(ev);
}

export async function useTransport(t: Transport) {
  transport?.stop();
  transport = t;
  state.tasks.clear();
  state.messages = [];
  state.logs.clear();
  await t.start(receive);
  state.connected = true;
  emit({ type: 'connection' });
}

export function currentTransport() {
  return transport;
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  if (!transport) throw new Error('Not connected');
  return (await transport.request(method, url, body)) as T;
}

export function agentName(id: string): string {
  if (id === 'human') return 'You';
  if (id === 'system') return 'AIHub';
  return state.config?.agents.find((a) => a.id === id)?.name ?? id;
}
