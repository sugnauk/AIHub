import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ChatMessage, Meeting, Task, TaskStatus } from '@aihub/shared';
import { canTransition } from '@aihub/shared';
import { bus } from './bus.ts';

interface State {
  tasks: Task[];
  messages: ChatMessage[];
  meetings: Meeting[];
  sessions: Record<string, string>; // `${agentId}:${taskId}` -> agent session/thread id
  usage: Record<string, { day: string; turns: number }>;
}

const MAX_MESSAGES = 500;

export const newId = () => crypto.randomBytes(4).toString('hex');

/** Tiny JSON-file store. Everything is in memory; writes are debounced. */
export class Store {
  private state: State = { tasks: [], messages: [], meetings: [], sessions: {}, usage: {} };
  private timer: NodeJS.Timeout | null = null;
  constructor(private file: string | null) {
    if (file && fs.existsSync(file)) {
      this.state = { ...this.state, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
      // Meetings that were running when the server stopped can't resume.
      for (const m of this.state.meetings) if (m.status === 'running') m.status = 'done';
    }
  }

  private save() {
    if (!this.file) return;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      fs.mkdirSync(path.dirname(this.file!), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
      fs.renameSync(tmp, this.file!);
    }, 250);
  }

  // ---- tasks
  get tasks(): readonly Task[] {
    return this.state.tasks;
  }
  task(id: string) {
    return this.state.tasks.find((t) => t.id === id);
  }
  createTask(t: Pick<Task, 'projectId' | 'title' | 'spec' | 'createdBy'> & { status?: TaskStatus }): Task {
    const now = Date.now();
    const task: Task = { id: newId(), status: t.status ?? 'todo', createdAt: now, updatedAt: now, ...t } as Task;
    task.status = t.status ?? 'todo';
    this.state.tasks.push(task);
    this.save();
    bus.publish({ type: 'task', task });
    return task;
  }
  updateTask(id: string, patch: Partial<Task>): Task {
    const task = this.task(id);
    if (!task) throw new Error(`No task ${id}`);
    if (patch.status && !canTransition(task.status, patch.status)) {
      throw new Error(`Illegal transition ${task.status} -> ${patch.status}`);
    }
    Object.assign(task, patch, { updatedAt: Date.now() });
    this.save();
    bus.publish({ type: 'task', task });
    return task;
  }
  deleteTask(id: string) {
    this.state.tasks = this.state.tasks.filter((t) => t.id !== id);
    this.save();
    bus.publish({ type: 'task_deleted', id });
  }

  // ---- messages
  get messages(): readonly ChatMessage[] {
    return this.state.messages;
  }
  addMessage(from: string, channel: string, text: string): ChatMessage {
    const message: ChatMessage = { id: newId(), from, channel, text, ts: Date.now() };
    this.state.messages.push(message);
    if (this.state.messages.length > MAX_MESSAGES) this.state.messages.splice(0, this.state.messages.length - MAX_MESSAGES);
    this.save();
    bus.publish({ type: 'message', message });
    return message;
  }

  // ---- meetings
  get meetings(): readonly Meeting[] {
    return this.state.meetings;
  }
  upsertMeeting(m: Meeting) {
    const i = this.state.meetings.findIndex((x) => x.id === m.id);
    if (i >= 0) this.state.meetings[i] = m;
    else this.state.meetings.push(m);
    this.save();
    bus.publish({ type: 'meeting', meeting: m });
  }

  // ---- agent sessions (for resuming a conversation on the same task)
  session(agentId: string, key: string) {
    return this.state.sessions[`${agentId}:${key}`];
  }
  setSession(agentId: string, key: string, sessionId: string) {
    this.state.sessions[`${agentId}:${key}`] = sessionId;
    this.save();
  }

  // ---- usage
  turnsToday(agentId: string): number {
    const day = new Date().toISOString().slice(0, 10);
    const u = this.state.usage[agentId];
    return u && u.day === day ? u.turns : 0;
  }
  addTurns(agentId: string, n: number) {
    const day = new Date().toISOString().slice(0, 10);
    const u = this.state.usage[agentId];
    this.state.usage[agentId] = { day, turns: (u && u.day === day ? u.turns : 0) + n };
    this.save();
  }
}
