/** In-browser simulation of the AI team, so the office works on GitHub Pages without any setup. */
import { chatAddressees, DEFAULT_MAX_HELPERS, USAGE_WINDOW_MS, type AgentState, type AgentStatus, type ChatMessage, type Helper, type HelperProposal, type HubConfig, type Meeting, type ServerEvent, type Task, type TaskStatus } from '@aihub/shared';

const LINES = [
  'The pack-opening moment needs a bigger payoff — screen shake on rares?',
  'What if roulette results feed into the card rarity table?',
  'Keep the PR small and add a test for the empty-deck case.',
  'Early-game upkeep feels too generous; let us halve it and playtest.',
  'I can take the UI side if someone handles the data model.',
  'Agreed. Ship a prototype behind a flag and gather feedback.',
];
/** Demo time runs fast: one 5-hour usage window lasts this many real milliseconds. */
const DEMO_WINDOW_MS = 8 * 60e3;
const DEMO_SCALE = USAGE_WINDOW_MS / DEMO_WINDOW_MS;
const USE_PER_TICK = 0.012; // share of the window used per 1.5 s of work
const LIMIT_REST_MS = 40e3;
const HELPER_IDEAS = [
  { name: 'Tess', role: 'Tester', task: 'Write tests for the edge cases (empty deck, max army size).' },
  { name: 'Pip', role: 'Pixel artist', task: 'Draw the rarity glow frames for common, rare and epic cards.' },
  { name: 'Rory', role: 'Researcher', task: 'Compare how three popular card games pace their pack openings.' },
  { name: 'Dot', role: 'Docs writer', task: 'Document the new settings in the README.' },
];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 1;
const id = () => `demo${n++}`;

export class DemoBackend {
  private emit: (ev: ServerEvent) => void = () => {};
  private tasks = new Map<string, Task>();
  private agents = new Map<string, AgentStatus>();
  private busy = new Set<string>();
  private meetings = new Map<string, Meeting>();
  private paused = false;
  private timer?: ReturnType<typeof setInterval>;
  private helpers: Helper[] = [];
  private proposals: HelperProposal[] = [];
  private proposed = 0;

  constructor(private cfg: HubConfig) {}

  start(onEvent: (ev: ServerEvent) => void) {
    this.emit = onEvent;
    const [a, b] = this.cfg.projects;
    this.cfg.agents.forEach((a2, i) => {
      // stagger the starting usage so the reaper has someone to stalk straight away
      const used = [0.62, 0.3, 0.12][i % 3];
      const windowStart = Date.now() - used * DEMO_WINDOW_MS * 0.8;
      this.agents.set(a2.id, { id: a2.id, state: 'idle', paused: false, turnsToday: 0, usage: { used, activeMinutes: 0, budgetMinutes: 120, windowStart } });
    });
    const seed: [string, string, string][] = [
      [a.id, 'Booster pack opening animation', 'Cards flip one at a time with a rarity glow.'],
      [b?.id ?? a.id, 'Bet history panel', 'List the last 20 spins and their payouts.'],
      [a.id, 'Balance army upkeep', 'Upkeep should scale with army size.'],
      [b?.id ?? a.id, 'Wheel spin easing', 'Ease out the wheel so it settles naturally.'],
    ];
    for (const [projectId, title, spec] of seed) this.addTask(projectId, title, spec, 'todo');
    this.emit({ type: 'snapshot', config: { projects: this.cfg.projects, agents: this.cfg.agents, mock: true }, tasks: [...this.tasks.values()], agents: [...this.agents.values()], messages: [], meetings: [], paused: false });
    this.say('system', 'office', 'Demo mode: these agents are simulated. Connect GitHub to use your real team.');
    this.timer = setInterval(() => this.tick(), 1500);
  }
  stop() {
    clearInterval(this.timer);
  }

  private addTask(projectId: string, title: string, spec: string, status: TaskStatus) {
    const now = Date.now();
    const t: Task = { id: id(), projectId, title, spec, status, createdBy: 'human', createdAt: now, updatedAt: now };
    this.tasks.set(t.id, t);
    this.emit({ type: 'task', task: t });
    return t;
  }
  private patch(t: Task, p: Partial<Task>) {
    Object.assign(t, p, { updatedAt: Date.now() });
    this.emit({ type: 'task', task: { ...t } });
  }
  private set(agentId: string, state: AgentState, detail?: string, taskId?: string) {
    const s = this.agents.get(agentId)!;
    Object.assign(s, { state, detail, taskId });
    this.emit({ type: 'agent', status: { ...s } });
  }
  private say(from: string, channel: string, text: string) {
    const m: ChatMessage = { id: id(), from, channel, text, ts: Date.now() };
    this.emit({ type: 'message', message: m });
  }
  private log(agentId: string, text: string, kind: 'text' | 'tool' | 'result' = 'tool') {
    this.emit({ type: 'log', entry: { agentId, ts: Date.now(), kind, text } });
  }
  private free(id: string) {
    return !this.busy.has(id) && !this.agents.get(id)!.paused;
  }

  private usageTick() {
    const now = Date.now();
    for (const s of this.agents.values()) {
      const u = s.usage!;
      const working = s.state !== 'idle' && s.state !== 'offline';
      if (!u.windowStart || now - u.windowStart > DEMO_WINDOW_MS) { u.windowStart = working ? now : undefined; u.used = 0; }
      if (working && !u.limitHit) u.used = Math.min(1, u.used + USE_PER_TICK);
      u.activeMinutes = Math.round(u.used * u.budgetMinutes);
      u.resetsAt = u.windowStart ? now + (u.windowStart + DEMO_WINDOW_MS - now) * DEMO_SCALE : undefined;
      this.emit({ type: 'agent', status: { ...s, usage: { ...u } } });
    }
  }

  /** Out of credits: leave the office until the window resets. */
  private async rest(agentId: string) {
    const s = this.agents.get(agentId)!;
    this.busy.add(agentId);
    s.usage!.limitHit = true;
    s.usage!.used = 1;
    this.say(agentId, 'office', "I've hit my usage limit… the reaper's come for me. See you after the reset 💀");
    this.set(agentId, 'blocked', 'Usage limit reached');
    await sleep(4000);
    this.set(agentId, 'offline', 'Usage limit reached — back after the reset');
    await sleep(LIMIT_REST_MS);
    Object.assign(s.usage!, { used: 0, limitHit: undefined, windowStart: undefined, resetsAt: undefined, activeMinutes: 0 });
    this.set(agentId, 'idle');
    this.say(agentId, 'office', 'Back with a fresh 5-hour window!');
    this.busy.delete(agentId);
  }

  /** Simulated office chat: whoever you name answers (everyone for "team"; otherwise the lead). */
  private officeReplies(text: string) {
    const agents = this.cfg.agents;
    const named = chatAddressees(text, agents);
    let who = named === 'all' ? agents : agents.filter((x) => named.includes(x.id));
    if (!who.length) who = [agents.find((x) => x.isLead) ?? agents[Math.floor(Math.random() * agents.length)]];
    who.forEach((x, i) => setTimeout(() => this.say(x.id, 'office', this.replyFor(x.id, text)), 1500 + i * 1200 + Math.random() * 1500));
  }

  private replyFor(agentId: string, text: string): string {
    const s = this.agents.get(agentId)!;
    const task = s.taskId ? this.tasks.get(s.taskId) : undefined;
    const pct = Math.round((s.usage?.used ?? 0) * 100);
    if (/\b(how|status|progress|going|doing|update|up to)\b/i.test(text)) {
      if (task && s.state === 'reviewing') return `Reviewing "${task.title}" right now. Looking good so far!`;
      if (task) return `Busy on "${task.title}". Should have a PR up soon. (About ${pct}% of my 5-hour window used.)`;
      return `Free at the moment. Give me a task and I'll pick it up! (About ${pct}% of my window used.)`;
    }
    if (/\b(thanks|thank you|great|nice|good job|well done)\b/i.test(text)) return 'Thanks! Happy to help 😊';
    if (/\?\s*$/.test(text)) return "Good question. Add it as a task or call a meeting and we'll dig in properly.";
    return ["Got it 👍", 'Noted!', "Sounds good, I'll keep that in mind.", 'On it when I free up.'][Math.floor(Math.random() * 4)] + ' (Simulated reply: connect GitHub for the real team.)';
  }

  private tick() {
    this.usageTick();
    if (this.paused) return;
    for (const a of this.cfg.agents) {
      if (!this.free(a.id)) continue;
      if ((this.agents.get(a.id)!.usage?.used ?? 0) >= 1) { void this.rest(a.id); continue; }
      const tasks = [...this.tasks.values()];
      const fix = tasks.find((t) => t.status === 'changes_requested' && t.assignee === a.id);
      const review = tasks.find((t) => t.status === 'in_review' && !t.reviewer && t.assignee !== a.id);
      const todo = tasks.find((t) => t.status === 'todo' && !t.helper && (!t.assignee || t.assignee === a.id));
      if (fix) void this.work(a.id, fix, true);
      else if (review && a.canReview) void this.review(a.id, review);
      else if (todo && a.canImplement) void this.work(a.id, todo, false);
    }
  }

  private async work(agentId: string, t: Task, rework: boolean) {
    this.busy.add(agentId);
    this.patch(t, { status: 'in_progress', assignee: agentId });
    this.say(agentId, 'office', rework ? `Fixing the review notes on "${t.title}".` : `I'll take "${t.title}".`);
    for (const [st, d, ms] of [['thinking', 'Planning', 2500], ['reading', 'Reading src/', 3000], ['typing', 'Editing code', 5000], ['running', 'npm test', 3500]] as [AgentState, string, number][]) {
      this.set(agentId, st, d, t.id);
      this.log(agentId, d);
      await sleep(ms);
    }
    if (!rework && !t.helper && (this.proposed === 0 || Math.random() < 0.3) && this.proposed < 6) this.propose(agentId, t);
    this.patch(t, { status: 'in_review', reviewer: undefined, prUrl: t.prUrl ?? 'demo' });
    this.say(agentId, 'office', `PR ready for review: "${t.title}"`);
    this.set(agentId, 'idle');
    this.busy.delete(agentId);
  }

  // ------------------------------------------------------------------ helpers
  private emitHelpers() {
    this.emit({ type: 'helpers', helpers: [...this.helpers], proposals: [...this.proposals] });
  }
  private propose(agentId: string, t: Task) {
    const idea = HELPER_IDEAS[this.proposed++ % HELPER_IDEAS.length];
    this.proposals.push({ id: id(), parentId: agentId, ...idea, projectId: t.projectId, fromTaskId: t.id });
    this.say(agentId, 'office', `Could I get a helper? ${idea.name} (${idea.role}) could take: ${idea.task}`);
    this.emitHelpers();
  }
  private async runHelper(h: Helper) {
    const t = this.tasks.get(h.taskId)!;
    while (this.helpers.filter((x) => x.parentId === h.parentId && x.state === 'working').length >= DEFAULT_MAX_HELPERS) await sleep(1000);
    h.state = 'working';
    this.patch(t, { status: 'in_progress' });
    this.emitHelpers();
    this.say(h.parentId, 'office', `${h.name} is on it.`);
    this.log(h.parentId, `Helper ${h.name} started: ${t.title}`);
    await sleep(18000);
    this.patch(t, { status: 'in_review', prUrl: 'demo' });
    this.say(h.parentId, 'office', `${h.name} finished "${t.title}" — PR ready for review. Thanks ${h.name}!`);
    this.helpers = this.helpers.filter((x) => x !== h);
    this.emitHelpers();
  }

  private async review(agentId: string, t: Task) {
    this.busy.add(agentId);
    this.patch(t, { reviewer: agentId });
    this.say(agentId, 'office', `Reviewing "${t.title}".`);
    this.set(agentId, 'reviewing', 'Reading the diff', t.id);
    await sleep(5000);
    const ok = Math.random() > 0.35;
    this.patch(t, ok ? { status: 'ready_to_merge', reviewNotes: 'Looks good, small and focused.' } : { status: 'changes_requested', reviewNotes: 'Please add a test for the empty-deck case.', reviewer: undefined });
    this.say(agentId, 'office', ok ? `Approved "${t.title}" — ready for you to merge!` : `Requested changes on "${t.title}": add a test for the empty-deck case.`);
    this.set(agentId, 'idle');
    this.busy.delete(agentId);
  }

  private async meeting(m: Meeting) {
    const channel = `meeting:${m.id}`;
    // wait for everyone to finish what they're doing, then walk to the table
    const waiting = new Set(m.participants);
    while (waiting.size && m.status === 'running') {
      for (const p of [...waiting]) if (!this.busy.has(p)) { waiting.delete(p); this.busy.add(p); this.set(p, 'meeting', m.topic); }
      if (waiting.size) await sleep(500);
    }
    this.say('human', channel, m.topic);
    for (let r = 0; r < m.rounds && m.status === 'running'; r++) {
      for (const p of m.participants) {
        if (m.status !== 'running') break;
        await sleep(3500);
        this.say(p, channel, LINES[Math.floor(Math.random() * LINES.length)]);
      }
    }
    if (m.status === 'running') {
      await sleep(3000);
      const lead = this.cfg.agents.find((a) => a.isLead && m.participants.includes(a.id))?.id ?? m.participants[0];
      this.say(lead, channel, 'Summary: prototype the reward moment, keep PRs small. I added 2 proposed tasks to the backlog.');
      this.addTask(m.projectId ?? this.cfg.projects[0].id, 'Prototype rare-card reveal', 'Screen shake + glow for rare cards.', 'backlog');
      this.addTask(m.projectId ?? this.cfg.projects[0].id, 'Playtest notes template', 'Add docs/playtest.md.', 'backlog');
    }
    m.status = 'done';
    this.emit({ type: 'meeting', meeting: { ...m } });
    for (const p of m.participants) { this.busy.delete(p); this.set(p, 'idle'); }
  }

  async request(method: string, url: string, body: any = {}): Promise<unknown> {
    const [, , a, b, c] = url.split('?')[0].split('/').map(decodeURIComponent);
    if (a === 'tasks' && !b) return this.addTask(body.projectId, body.title, body.spec ?? '', body.status === 'backlog' ? 'backlog' : 'todo');
    if (a === 'tasks' && b) {
      const t = this.tasks.get(b);
      if (!t) throw new Error('No such task');
      if (method === 'DELETE') { this.tasks.delete(b); this.emit({ type: 'task_deleted', id: b }); return {}; }
      if (c === 'merge') { this.patch(t, { status: 'done' }); this.say('system', 'office', `Merged "${t.title}".`); return {}; }
      if (c === 'assign') { this.patch(t, { assignee: body.agentId, status: t.status === 'backlog' ? 'todo' : t.status }); return {}; }
      if (c === 'retry') { this.patch(t, { status: 'todo', assignee: undefined, reviewNotes: undefined }); return {}; }
      if (body.status) { this.patch(t, { status: body.status, reviewNotes: body.notes ?? t.reviewNotes }); return {}; }
    }
    if (a === 'helpers' && b) {
      const p = this.proposals.find((x) => x.id === b);
      if (!p) throw new Error('That request was already handled');
      this.proposals = this.proposals.filter((x) => x !== p);
      if (c === 'approve') {
        const t = this.addTask(p.projectId, `${p.name}: ${p.task.slice(0, 60)}`, p.task, 'todo');
        this.patch(t, { assignee: p.parentId, helper: { name: p.name, role: p.role } });
        const h: Helper = { id: t.id, name: p.name, role: p.role, parentId: p.parentId, taskId: t.id, state: 'waiting' };
        this.helpers.push(h);
        void this.runHelper(h);
      }
      this.emitHelpers();
      return {};
    }
    if (a === 'agents' && b) {
      const s = this.agents.get(b)!;
      if (c === 'pause') { s.paused = !!body.paused; this.emit({ type: 'agent', status: { ...s } }); }
      if (c === 'message') {
        this.say('human', `agent:${b}`, body.text);
        setTimeout(() => this.say(b, `agent:${b}`, 'On it! (This is a simulated reply — connect GitHub for the real team.)'), 2000);
      }
      return {};
    }
    if (a === 'office') { this.say('human', 'office', body.text); this.officeReplies(String(body.text)); return {}; }
    if (a === 'pause') { this.paused = !!body.paused; this.emit({ type: 'paused', paused: this.paused }); return {}; }
    if (a === 'meetings' && b === 'stop') { for (const m of this.meetings.values()) m.status = 'done'; return {}; }
    if (a === 'meetings') {
      if ([...this.meetings.values()].some((x) => x.status === 'running')) throw new Error('A meeting is already running');
      const participants = this.cfg.agents.filter((x) => !this.agents.get(x.id)!.paused).map((x) => x.id);
      if (participants.length < 2) throw new Error('Need at least two agents who are not paused');
      const m: Meeting = { id: id(), topic: body.topic, projectId: body.projectId, participants, rounds: Number(body.rounds) || 2, status: 'running', startedAt: Date.now() };
      this.meetings.set(m.id, m);
      this.emit({ type: 'meeting', meeting: m });
      void this.meeting(m);
      return m;
    }
    throw new Error('Not supported in demo');
  }
}
