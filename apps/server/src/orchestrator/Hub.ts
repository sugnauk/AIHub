import fs from 'node:fs';
import path from 'node:path';
import type { AgentConfig, AgentState, AgentStatus, HubConfig, Meeting, ProjectConfig, Task } from '@aihub/shared';
import { Agent, clip, type AgentHooks, type RunMode, type RunResult } from '../agents/Agent.ts';
import { ClaudeAgent } from '../agents/ClaudeAgent.ts';
import { CodexAgent } from '../agents/CodexAgent.ts';
import { MockAgent } from '../agents/MockAgent.ts';
import { bus } from '../bus.ts';
import { MOCK } from '../config.ts';
import { Workspace, branchName } from '../git/Workspace.ts';
import { newId, type Store } from '../store.ts';
import * as P from './prompts.ts';

const MAX_TURNS_PER_DAY = Number(process.env.AIHUB_MAX_TURNS_PER_DAY ?? 400);
const TICK_MS = Number(process.env.AIHUB_TICK_MS ?? 3000);

interface Slot {
  agent: Agent;
  status: AgentStatus;
  health: string | null;
  abort?: AbortController;
  /** while set, every state the agent reports is shown as this (e.g. 'meeting') */
  stateOverride?: AgentState;
  inbox: string[];
}

export class Hub {
  readonly slots = new Map<string, Slot>();
  paused = false;
  private ws: Workspace;
  private timer?: NodeJS.Timeout;

  constructor(readonly cfg: HubConfig, readonly store: Store) {
    this.ws = new Workspace(cfg);
    for (const ac of cfg.agents) {
      const slot: Slot = {
        agent: null as unknown as Agent,
        status: { id: ac.id, state: 'offline', paused: false, turnsToday: store.turnsToday(ac.id) },
        health: null,
        inbox: [],
      };
      const hooks: AgentHooks = {
        state: (state, detail) => this.setStatus(ac.id, { state: slot.stateOverride ?? state, detail }),
        log: (kind, text) => bus.publish({ type: 'log', entry: { agentId: ac.id, ts: Date.now(), kind, text } }),
      };
      const Impl = ac.kind === 'claude' ? ClaudeAgent : ac.kind === 'codex' ? CodexAgent : MockAgent;
      slot.agent = new Impl(ac, hooks);
      this.slots.set(ac.id, slot);
    }
  }

  // ------------------------------------------------------------------ lifecycle
  async start() {
    await this.checkHealth();
    setInterval(() => void this.checkHealth(), 60_000).unref();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    for (const s of this.slots.values()) s.abort?.abort();
  }

  private async checkHealth() {
    for (const s of this.slots.values()) {
      s.health = await s.agent.healthcheck().catch((e) => String(e));
      if (!s.abort) this.setStatus(s.status.id, { state: s.health ? 'offline' : 'idle', detail: s.health ?? undefined });
    }
  }

  setPaused(p: boolean) {
    this.paused = p;
    bus.publish({ type: 'paused', paused: p });
  }

  pauseAgent(id: string, paused: boolean) {
    this.setStatus(id, { paused });
  }

  stopAgent(id: string) {
    this.slots.get(id)?.abort?.abort();
  }

  statuses(): AgentStatus[] {
    return [...this.slots.values()].map((s) => s.status);
  }

  private setStatus(id: string, patch: Partial<AgentStatus>) {
    const s = this.slots.get(id);
    if (!s) return;
    Object.assign(s.status, patch);
    bus.publish({ type: 'agent', status: { ...s.status } });
  }

  private cfgOf(id: string): AgentConfig {
    return this.slots.get(id)!.agent.cfg;
  }
  private project(id: string): ProjectConfig {
    const p = this.cfg.projects.find((x) => x.id === id);
    if (!p) throw new Error(`Unknown project ${id}`);
    return p;
  }
  private names(): Record<string, string> {
    return Object.fromEntries([...this.slots.values()].map((s) => [s.status.id, s.agent.cfg.name]).concat([['human', 'Producer']]));
  }
  private say(agentId: string, text: string, channel = 'office') {
    this.store.addMessage(agentId, channel, text);
  }
  private available(s: Slot) {
    return !s.abort && !s.health && !s.status.paused && s.status.turnsToday < MAX_TURNS_PER_DAY;
  }
  private busyTasks() {
    return new Set([...this.slots.values()].map((s) => s.status.taskId).filter(Boolean));
  }

  /** Run one agent job with the slot marked busy; always returns the slot to idle. */
  private async job<T>(id: string, taskId: string | undefined, fn: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const s = this.slots.get(id)!;
    s.abort = new AbortController();
    this.setStatus(id, { taskId, state: 'thinking', detail: undefined });
    try {
      return await fn(s.abort.signal);
    } catch (e) {
      this.say(id, `Something went wrong: ${clip((e as Error).message, 200)}`);
      bus.publish({ type: 'log', entry: { agentId: id, ts: Date.now(), kind: 'error', text: String((e as Error).stack ?? e) } });
      return undefined;
    } finally {
      s.abort = undefined;
      s.stateOverride = undefined;
      this.setStatus(id, { taskId: undefined, state: s.health ? 'offline' : 'idle', detail: undefined, turnsToday: this.store.turnsToday(id) });
    }
  }

  private async runAgent(id: string, mode: RunMode, prompt: string, cwd: string, signal: AbortSignal, resume?: string): Promise<RunResult> {
    const s = this.slots.get(id)!;
    const team = [...this.slots.values()].map((x) => x.agent.cfg);
    const res = await s.agent.run({ prompt, cwd, mode, resume, system: P.systemPrompt(s.agent.cfg, team) }, signal);
    this.store.addTurns(id, Math.max(1, res.turns));
    return res;
  }

  // ------------------------------------------------------------------ scheduler
  private async tick() {
    if (this.paused) return;
    for (const s of this.slots.values()) {
      if (!this.available(s)) continue;
      const id = s.status.id;
      const cfg = s.agent.cfg;
      const busy = this.busyTasks();
      const free = (t: Task) => !busy.has(t.id);

      if (s.inbox.length) {
        void this.reply(id, s.inbox.shift()!);
        continue;
      }
      const rework = this.store.tasks.find((t) => t.status === 'changes_requested' && t.assignee === id && free(t));
      if (rework) {
        void this.work(id, rework);
        continue;
      }
      if (cfg.canReview) {
        const solo = this.slots.size === 1;
        const review = this.store.tasks.find(
          (t) => t.status === 'in_review' && free(t) && (solo || t.assignee !== id) && (!t.reviewer || t.reviewer === id),
        );
        if (review) {
          void this.review(id, review);
          continue;
        }
      }
      if (cfg.canImplement) {
        const todo = this.store.tasks.find((t) => t.status === 'todo' && free(t) && (!t.assignee || t.assignee === id));
        if (todo) {
          void this.work(id, todo);
          continue;
        }
      }
    }
  }

  // ------------------------------------------------------------------ work
  private async work(id: string, task: Task) {
    const cfg = this.cfgOf(id);
    const p = this.project(task.projectId);
    const isRework = task.status === 'changes_requested';
    this.store.updateTask(task.id, { status: 'in_progress', assignee: id });
    this.say(id, isRework ? `Addressing review notes on "${task.title}".` : `I'll take "${task.title}".`);

    await this.job(id, task.id, async (signal) => {
      let cwd: string;
      let branch: string;
      if (MOCK) {
        cwd = path.join(this.cfg.workspaceDir, '_mock', task.id);
        fs.mkdirSync(cwd, { recursive: true });
        branch = task.branch ?? branchName(id, task);
      } else {
        ({ cwd, branch } = await this.ws.prepareTask(p, task, cfg));
      }
      this.store.updateTask(task.id, { branch });

      const resume = this.store.session(id, task.id);
      const res = await this.runAgent(id, 'work', P.workPrompt(p, task, branch, isRework ? task.reviewNotes : undefined), cwd, signal, isRework ? resume : undefined);
      if (res.sessionId) this.store.setSession(id, task.id, res.sessionId);

      if (signal.aborted || !res.ok || /^\s*BLOCKED:/i.test(res.text)) {
        const why = signal.aborted ? 'stopped by producer' : res.error ?? clip(res.text, 300);
        this.store.updateTask(task.id, { status: 'todo', assignee: undefined });
        this.say(id, `I'm blocked on "${task.title}": ${why}`);
        return;
      }

      let prUrl = task.prUrl;
      if (MOCK) {
        prUrl ??= `mock-pr://${p.repo}/${task.id}`;
      } else {
        await this.ws.commitAll(cwd, cfg, `${task.title}\n\nAIHub task ${task.id}`);
        if ((await this.ws.commitsAhead(p, cwd)) === 0) {
          this.store.updateTask(task.id, { status: 'todo', assignee: undefined });
          this.say(id, `I finished "${task.title}" but made no changes: ${clip(res.text, 200)}`);
          return;
        }
        prUrl = await this.ws.pushAndOpenPR(p, task, cwd, branch, cfg, res.text);
      }
      this.store.updateTask(task.id, { status: 'in_review', prUrl, reviewer: undefined });
      this.say(id, `PR ready for review: "${task.title}"`);
    });
  }

  // ------------------------------------------------------------------ review
  private async review(id: string, task: Task) {
    const p = this.project(task.projectId);
    const author = this.cfgOf(task.assignee ?? id);
    this.store.updateTask(task.id, { reviewer: id });
    this.say(id, `Reviewing ${author.name}'s "${task.title}".`);
    await this.job(id, task.id, async (signal) => {
      let cwd = path.join(this.cfg.workspaceDir, '_mock', task.id);
      let diff = '(mock diff)';
      if (MOCK) fs.mkdirSync(cwd, { recursive: true });
      else {
        cwd = (await this.ws.prepareTask(p, task, author)).cwd;
        diff = await this.ws.diff(p, cwd);
      }
      const res = await this.runAgent(id, 'review', P.reviewPrompt(p, task, author, diff), cwd, signal);
      if (signal.aborted || !res.ok) {
        this.store.updateTask(task.id, { reviewer: undefined });
        return;
      }
      const v = P.parseVerdict(res.text);
      const me = this.cfgOf(id);
      if (task.prUrl) {
        await this.ws
          .commentPR(p, task.prUrl, `**${v.approve ? 'Approved' : 'Changes requested'}** by ${me.name} (${me.role}, via AIHub)\n\n${v.notes}`)
          .catch((e) => this.say(id, `Couldn't comment on the PR: ${clip(e.message, 120)}`));
      }
      if (v.approve) {
        this.store.updateTask(task.id, { status: 'ready_to_merge', reviewNotes: v.notes });
        this.say(id, `Approved "${task.title}". Ready for you to merge!`);
      } else {
        this.store.updateTask(task.id, { status: 'changes_requested', reviewNotes: v.notes, reviewer: undefined });
        this.say(id, `Requested changes on "${task.title}": ${clip(v.notes, 140)}`);
      }
    });
  }

  // ------------------------------------------------------------------ merge (human)
  async merge(taskId: string) {
    const task = this.store.task(taskId);
    if (!task) throw new Error('No such task');
    if (task.status !== 'ready_to_merge') throw new Error('Task is not ready to merge');
    const p = this.project(task.projectId);
    if (!MOCK && task.prUrl) await this.ws.mergePR(p, task.prUrl);
    this.store.updateTask(taskId, { status: 'done' });
    if (!MOCK) await this.ws.removeWorktree(p, taskId).catch(() => {});
    this.store.addMessage('system', 'office', `Merged "${task.title}" into ${p.baseBranch}.`);
  }

  // ------------------------------------------------------------------ direct messages
  sendToAgent(id: string, text: string) {
    const s = this.slots.get(id);
    if (!s) throw new Error('No such agent');
    this.store.addMessage('human', `agent:${id}`, text);
    s.inbox.push(text);
    if (s.abort) this.store.addMessage('system', `agent:${id}`, `${s.agent.cfg.name} is busy and will reply when the current job finishes.`);
  }

  private async reply(id: string, text: string) {
    await this.job(id, undefined, async (signal) => {
      const history = this.store.messages.filter((m) => m.channel === `agent:${id}`);
      const cwd = this.cfg.workspaceDir;
      fs.mkdirSync(cwd, { recursive: true });
      const res = await this.runAgent(id, 'chat', P.chatPrompt(text, history.slice(0, -1), this.names()), cwd, signal, this.store.session(id, 'dm'));
      if (res.sessionId) this.store.setSession(id, 'dm', res.sessionId);
      this.store.addMessage(id, `agent:${id}`, res.ok ? res.text : `(error: ${res.error})`);
    });
  }

  // ------------------------------------------------------------------ meetings
  async startMeeting(topic: string, projectId?: string, rounds = 2): Promise<Meeting> {
    if ([...this.slots.values()].some((s) => s.stateOverride === 'meeting')) throw new Error('A meeting is already running');
    const participants = [...this.slots.values()].filter((s) => !s.abort && !s.health && !s.status.paused).map((s) => s.status.id);
    if (participants.length < 2) throw new Error('Need at least two free agents for a meeting');
    const meeting: Meeting = { id: newId(), topic, projectId, participants, rounds: Math.min(Math.max(rounds, 1), 4), status: 'running', startedAt: Date.now() };
    this.store.upsertMeeting(meeting);
    void this.runMeeting(meeting);
    return meeting;
  }

  private async runMeeting(m: Meeting) {
    const channel = `meeting:${m.id}`;
    const p = m.projectId ? this.project(m.projectId) : undefined;
    const lead = m.participants.find((id) => this.cfgOf(id).isLead) ?? m.participants[0];
    const ctl = new AbortController();
    // Reserve every participant for the duration of the meeting.
    for (const id of m.participants) {
      const s = this.slots.get(id)!;
      s.abort = ctl;
      s.stateOverride = 'meeting';
      this.setStatus(id, { state: 'meeting', detail: m.topic });
    }
    this.store.addMessage('human', channel, m.topic);
    try {
      let cwd = this.cfg.workspaceDir;
      if (p && !MOCK) cwd = await this.ws.ensureRepo(p).catch(() => cwd);
      fs.mkdirSync(cwd, { recursive: true });
      for (let round = 1; round <= m.rounds && !ctl.signal.aborted; round++) {
        for (const id of m.participants) {
          if (ctl.signal.aborted) break;
          const transcript = this.store.messages.filter((x) => x.channel === channel);
          const res = await this.runAgent(id, 'chat', P.meetingPrompt(m.topic, p, transcript.slice(1), this.names(), round, m.rounds), cwd, ctl.signal);
          if (res.ok && res.text) this.store.addMessage(id, channel, res.text.trim());
        }
      }
      if (!ctl.signal.aborted) {
        const transcript = this.store.messages.filter((x) => x.channel === channel).slice(1);
        const res = await this.runAgent(lead, 'chat', P.summaryPrompt(m.topic, transcript, this.names()), cwd, ctl.signal);
        const tasks = P.parseTaskList(res.text);
        const summary = res.text.replace(/```[\s\S]*?```/g, '').trim();
        this.store.addMessage(lead, channel, summary || '(no summary)');
        for (const t of tasks) {
          this.store.createTask({ projectId: m.projectId ?? this.cfg.projects[0].id, title: t.title, spec: t.spec, createdBy: lead, status: 'backlog' });
        }
        if (tasks.length) this.say(lead, `Meeting done. I put ${tasks.length} proposed task(s) in the backlog for approval.`);
        m.summary = summary;
      }
    } catch (e) {
      this.store.addMessage('system', channel, `Meeting failed: ${(e as Error).message}`);
    } finally {
      m.status = 'done';
      this.store.upsertMeeting(m);
      for (const id of m.participants) {
        const s = this.slots.get(id)!;
        s.abort = undefined;
        s.stateOverride = undefined;
        this.setStatus(id, { state: s.health ? 'offline' : 'idle', detail: undefined, turnsToday: this.store.turnsToday(id) });
      }
    }
  }

  endMeeting() {
    for (const s of this.slots.values()) if (s.stateOverride === 'meeting') s.abort?.abort();
  }
}
