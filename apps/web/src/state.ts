import type { AgentStatus, ChatMessage, LogEntry, Meeting, PublicConfig, ServerEvent, Task } from '@aihub/shared';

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
      state.tasks = new Map(ev.tasks.map((t) => [t.id, t]));
      state.agents = new Map(ev.agents.map((a) => [a.id, a]));
      state.messages = ev.messages;
      state.meetings = new Map(ev.meetings.map((m) => [m.id, m]));
      state.paused = ev.paused;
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
    case 'message':
      state.messages.push(ev.message);
      if (state.messages.length > 600) state.messages.splice(0, 100);
      break;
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
  }
}

export function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    state.connected = true;
    emit({ type: 'connection' });
  };
  ws.onmessage = (m) => {
    const ev = JSON.parse(m.data) as ServerEvent;
    apply(ev);
    emit(ev);
  };
  ws.onclose = () => {
    state.connected = false;
    emit({ type: 'connection' });
    setTimeout(connect, 1500);
  };
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as T;
}

export function agentName(id: string): string {
  if (id === 'human') return 'You';
  if (id === 'system') return 'AIHub';
  return state.config?.agents.find((a) => a.id === id)?.name ?? id;
}
