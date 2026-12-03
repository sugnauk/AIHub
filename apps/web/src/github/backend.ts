/**
 * GitHub-backed AIHub: everything lives in the game repos.
 *  - tasks      = issues labelled `aihub`
 *  - requests   = comments the dashboard posts with an agent trigger (/ada, /bruno, @codex)
 *  - progress   = GitHub Actions runs (Claude agents) and agent replies (comments / reviews)
 *  - meetings   = issues labelled `aihub:meeting`
 * The "autopilot" (runs while the dashboard is open) moves tasks along:
 * assign → open PR from the agent's branch → cross-review → fixes → ready for you to merge.
 */
import type { AgentConfig, AgentStatus, AgentUsage, Helper, HelperProposal, ChatMessage, HubConfig, LogEntry, Meeting, ProjectConfig, ServerEvent, Task } from '@aihub/shared';
import { chatAddressees, DEFAULT_MAX_HELPERS, DEFAULT_USAGE_BUDGET_MIN, LIMIT_RE, estimateUsage, parseHelperProposals, parseTaskList, parseVerdict } from '@aihub/shared';
import { GitHub } from './client';
import {
  DECLINED_RE, L, agentForBranch, helperMeta, agentState, attribute, cleanBody, issueNumberFromUrl, issueToTask, labelNames, linkPull, opResolved, taskId,
  type AgentActivity, type GhComment, type GhIssue, type GhPull, type GhReview, type GhRun, type Op, type OpKind,
} from './model';
import * as R from './requests';
import { WORKFLOW_PATH } from './workflow';
import { ensureLabels } from './setup';

const POLL_MS = 20_000;
const LS_AUTOPILOT = 'aihub.autopilot';
const LS_PAUSED = 'aihub.pausedAgents';

interface ProjectData {
  issues: GhIssue[];
  pulls: GhPull[];
  comments: GhComment[];
  reviews: Map<number, GhReview[]>; // by PR number
  runs: GhRun[];
  workflowMissing: boolean;
  branches: string[];
}

export class GitHubBackend {
  readonly gh: GitHub;
  me = '';
  private onEvent: (ev: ServerEvent) => void = () => {};
  private data = new Map<string, ProjectData>();
  private runAgent = new Map<number, string>(); // run id -> agent id ('' = none)
  private extraComments = new Map<string, GhComment[]>(); // just-posted, until the next poll sees them
  private timer?: ReturnType<typeof setTimeout>;
  private polling = false;
  private prev: { tasks: Map<string, string>; msgs: Map<string, string>; agents: Map<string, string>; meetings: Map<string, string>; logs: Set<string>; helpers: string } | null = null;
  autopilot = localStorage.getItem(LS_AUTOPILOT) !== 'off';
  pausedAgents = new Set<string>(JSON.parse(localStorage.getItem(LS_PAUSED) ?? '[]'));
  lastError: string | null = null;
  chatProject: string;

  // computed each poll
  tasks: Task[] = [];
  ops: (Op & { resolved: boolean })[] = [];
  activity = new Map<string, AgentActivity>();
  proposals: (HelperProposal & { sourceNumber: number })[] = [];

  constructor(token: string, readonly cfg: HubConfig) {
    this.gh = new GitHub(token);
    this.chatProject = cfg.projects[0].id;
  }

  // ------------------------------------------------------------------ lifecycle
  async start(onEvent: (ev: ServerEvent) => void) {
    this.onEvent = onEvent;
    const user = await this.gh.get<{ login: string }>('/user');
    this.me = user.login;
    for (const p of this.cfg.projects) ensureLabels(this.gh, p.repo, this.cfg.agents).catch(() => {});
    await this.poll();
  }
  stop() {
    if (this.timer) clearTimeout(this.timer);
  }
  pollSoon(ms = 2500) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), ms);
  }

  private project(id: string): ProjectConfig {
    const p = this.cfg.projects.find((x) => x.id === id);
    if (!p) throw new Error(`Unknown project ${id}`);
    return p;
  }
  private agent(id: string): AgentConfig {
    const a = this.cfg.agents.find((x) => x.id === id);
    if (!a) throw new Error(`Unknown agent ${id}`);
    return a;
  }

  // ------------------------------------------------------------------ polling
  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      await Promise.all(this.cfg.projects.map((p) => this.fetchProject(p)));
      this.lastError = null;
      this.compute();
      if (this.autopilot) await this.autopilotTick();
      await this.driveMeetings();
    } catch (e) {
      this.lastError = (e as Error).message;
      console.error(e);
    } finally {
      this.polling = false;
      this.emitAll();
      this.pollSoon(POLL_MS);
    }
  }

  private async fetchProject(p: ProjectConfig) {
    const r = `/repos/${p.repo}`;
    const [issues, pulls, comments, runsRes, refs] = await Promise.all([
      this.gh.get<GhIssue[]>(`${r}/issues?state=all&sort=updated&direction=desc&per_page=100`),
      this.gh.get<GhPull[]>(`${r}/pulls?state=all&sort=updated&direction=desc&per_page=50`),
      this.gh.get<GhComment[]>(`${r}/issues/comments?sort=updated&direction=desc&per_page=100`),
      this.gh.maybe<{ workflow_runs: GhRun[] }>(`${r}/actions/workflows/${WORKFLOW_PATH.split('/').pop()}/runs?per_page=25`).catch(() => null),
      this.gh.get<{ ref: string }[]>(`${r}/git/matching-refs/heads/ai/`).catch(() => []),
    ]);
    const prev = this.data.get(p.id);
    const runs = runsRes?.workflow_runs ?? [];
    // which agent's job ran in each run (skipped jobs = the other agents)
    for (const run of runs) {
      const known = this.runAgent.get(run.id);
      if (known !== undefined && run.status === 'completed') continue;
      if (known && known !== '') continue;
      const jobs = await this.gh.get<{ jobs: { name: string; conclusion: string | null; status: string }[] }>(`${r}/actions/runs/${run.id}/jobs`).catch(() => null);
      const job = jobs?.jobs.find((j) => j.conclusion !== 'skipped' && this.cfg.agents.some((a) => a.id === j.name));
      if (job) this.runAgent.set(run.id, job.name);
      else if (run.status === 'completed') this.runAgent.set(run.id, '');
    }
    // reviews for open PRs that are linked to AIHub tasks
    const reviews = new Map<number, GhReview[]>(prev?.reviews ?? []);
    const taskIssues = issues.filter((i) => !i.pull_request && labelNames(i).includes(L.task));
    const openLinked = taskIssues.map((i) => linkPull(i.number, pulls)).filter((x): x is GhPull => !!x && x.state === 'open');
    await Promise.all(
      openLinked.slice(0, 12).map(async (pr) => {
        const list = await this.gh.get<GhReview[]>(`${r}/pulls/${pr.number}/reviews?per_page=50`).catch(() => []);
        reviews.set(pr.number, list);
      }),
    );
    // keep just-posted comments until the list endpoint includes them
    const extra = (this.extraComments.get(p.id) ?? []).filter((c) => !comments.some((x) => x.id === c.id));
    this.extraComments.set(p.id, extra);
    this.data.set(p.id, {
      issues,
      pulls,
      comments: [...extra, ...comments],
      reviews,
      runs,
      workflowMissing: runsRes === null,
      branches: refs.map((x) => x.ref.replace('refs/heads/', '')),
    });
  }

  // ------------------------------------------------------------------ derive state
  private compute() {
    const now = Date.now();
    const agents = this.cfg.agents;
    this.tasks = [];
    this.ops = [];
    const act = new Map<string, AgentActivity>(agents.map((a) => [a.id, { runsInProgress: [], runsCompleted: [], replies: [], limitHits: [] }]));

    for (const p of this.cfg.projects) {
      const d = this.data.get(p.id);
      if (!d) continue;
      for (const i of d.issues) {
        if (i.pull_request) continue;
        const labels = labelNames(i);
        if (labels.includes(L.task) && !labels.includes(L.meeting) && !labels.includes(L.chat)) this.tasks.push(issueToTask(p, i, d.pulls, agents));
      }
      for (const run of d.runs) {
        const who = this.runAgent.get(run.id);
        if (!who) continue;
        const startedAt = Date.parse(run.run_started_at ?? run.created_at);
        if (run.status === 'completed') act.get(who)?.runsCompleted.push({ runId: run.id, projectId: p.id, startedAt, finishedAt: Date.parse(run.updated_at), conclusion: run.conclusion, title: run.display_title });
        else act.get(who)?.runsInProgress.push({ runId: run.id, projectId: p.id, startedAt, title: run.display_title ?? '', url: run.html_url });
      }
      for (const c of d.comments) {
        const who = attribute(c, agents, this.runAgent, this.me);
        const number = issueNumberFromUrl(c.issue_url);
        if (who && who !== 'human') {
          const working = cleanBody(c.body, agents) === 'working on it…';
          act.get(who)?.replies.push({ projectId: p.id, number, at: Date.parse(c.updated_at), working });
          if (LIMIT_RE.test(cleanBody(c.body, agents))) act.get(who)?.limitHits.push(Date.parse(c.updated_at));
        }
        if (who === 'human') {
          for (const m of c.body.matchAll(R.OP_RE_ALL)) {
            if (!agents.some((a) => a.id === m[2])) continue;
            const pr = d.pulls.find((x) => x.number === number);
            const task = this.tasks.find((t) => t.projectId === p.id && (t.number === number || t.prNumber === number));
            this.ops.push({ id: `op${c.id}:${m[2]}`, agentId: m[2], kind: m[1] as OpKind, projectId: p.id, number, taskId: task?.id ?? (pr ? undefined : taskId(p, number)), postedAt: Date.parse(c.created_at), resolved: false });
          }
        }
      }
      for (const [prNumber, list] of d.reviews) {
        for (const rv of list) {
          const who = attribute({ body: rv.body ?? '', user: rv.user }, agents, this.runAgent, this.me);
          if (who && who !== 'human') {
            act.get(who)?.replies.push({ projectId: p.id, number: prNumber, at: Date.parse(rv.submitted_at), working: false });
            if (LIMIT_RE.test(rv.body ?? '')) act.get(who)?.limitHits.push(Date.parse(rv.submitted_at));
          }
        }
      }
    }
    for (const op of this.ops) {
      const d = this.data.get(op.projectId);
      op.title ??= d?.issues.find((i) => i.number === op.number)?.title ?? d?.pulls.find((x) => x.number === op.number)?.title;
    }
    for (const op of this.ops) op.resolved = opResolved(op, this.agent(op.agentId), act.get(op.agentId)!, now);
    this.activity = act;
    this.proposals = this.findProposals();
  }

  /** Open requests. Helper jobs run alongside their parent, so they don't count unless asked for. */
  private openOps(agentId?: string, includeHelpers = false) {
    return this.ops.filter((o) => !o.resolved && (!agentId || o.agentId === agentId) && (includeHelpers || o.kind !== 'helper'));
  }
  /** The agent's own running jobs (not its helpers'). */
  private ownRuns(a: AgentConfig) {
    const helperTitles = new Set(this.tasks.filter((t) => t.helper && t.assignee === a.id).map((t) => t.title));
    return (this.activity.get(a.id)?.runsInProgress ?? []).filter((r) => !helperTitles.has(r.title));
  }

  // ------------------------------------------------------------------ helpers (temporary sub-agents)
  /** Helper proposals in agents' comments that you haven't approved or declined yet. */
  private findProposals(): (HelperProposal & { sourceNumber: number })[] {
    const handled = new Set<string>();
    const out: (HelperProposal & { sourceNumber: number })[] = [];
    const cutoff = Date.now() - 7 * 86400e3;
    for (const p of this.cfg.projects) {
      const d = this.data.get(p.id);
      if (!d) continue;
      for (const i of d.issues) {
        const meta = helperMeta(i.body);
        if (meta?.source) handled.add(meta.source);
      }
      for (const c of d.comments) for (const m of c.body.matchAll(DECLINED_RE)) handled.add(m[1]);
    }
    for (const p of this.cfg.projects) {
      const d = this.data.get(p.id);
      if (!d) continue;
      const items: { id: string; body: string; at: number; number: number; url: string; user: GhComment['user'] }[] = d.comments.map((c) => ({ id: String(c.id), body: c.body, at: Date.parse(c.updated_at), number: issueNumberFromUrl(c.issue_url), url: c.html_url, user: c.user }));
      for (const [prNumber, list] of d.reviews) for (const rv of list) items.push({ id: `r${rv.id}`, body: rv.body ?? '', at: Date.parse(rv.submitted_at), number: prNumber, url: rv.html_url, user: rv.user });
      for (const it of items) {
        if (it.at < cutoff || !it.body.includes('aihub-helpers')) continue;
        const parent = attribute({ body: it.body, user: it.user }, this.cfg.agents, this.runAgent, this.me);
        if (!parent || parent === 'human' || parent === 'system') continue;
        const from = this.tasks.find((t) => t.projectId === p.id && (t.number === it.number || t.prNumber === it.number));
        if (from?.helper) continue; // helpers don't hire helpers
        parseHelperProposals(it.body).forEach((h, idx) => {
          const id = `${p.id}:${it.id}:${idx}`;
          if (handled.has(id)) return;
          out.push({ id, parentId: parent, ...h, projectId: p.id, fromTaskId: from?.id, url: it.url, sourceNumber: it.number });
        });
      }
    }
    return out;
  }

  private maxHelpers(a: AgentConfig) {
    return a.maxHelpers ?? DEFAULT_MAX_HELPERS;
  }
  /** Helpers on the board, for the office: they're shown while waiting for or doing their job. */
  helpers(): Helper[] {
    const out: Helper[] = [];
    for (const t of this.tasks) {
      if (!t.helper || !t.assignee) continue;
      const open = this.ops.some((o) => !o.resolved && o.kind === 'helper' && o.projectId === t.projectId && (o.number === t.number || o.number === t.prNumber));
      const state: Helper['state'] = open ? 'working' : t.status === 'todo' || (t.status === 'in_progress' && !t.prNumber) ? 'waiting' : 'done';
      if (state === 'done') continue;
      out.push({ id: t.id, name: t.helper.name, role: t.helper.role, parentId: t.assignee, taskId: t.id, state });
    }
    return out;
  }
  private activeHelpers(a: AgentConfig) {
    return this.helpers().filter((h) => h.parentId === a.id && h.state === 'working').length;
  }
  private canRunHelper(a: AgentConfig) {
    return this.online(a) && !this.pausedAgents.has(a.id) && this.activeHelpers(a) < this.maxHelpers(a);
  }

  private async approveHelper(id: string) {
    const pr = this.proposals.find((x) => x.id === id);
    if (!pr) throw new Error('That request was already handled');
    const parent = this.agent(pr.parentId);
    const p = this.project(pr.projectId);
    const from = pr.fromTaskId ? this.tasks.find((t) => t.id === pr.fromTaskId) : undefined;
    const meta = { name: pr.name, role: pr.role, parent: parent.id, source: pr.id, parentIssue: from?.number };
    const issue = await this.gh.post<GhIssue>(`/repos/${p.repo}/issues`, {
      title: `${pr.name}: ${pr.task.split('\n')[0].slice(0, 90)}`,
      body: `${pr.task}\n\n---\n_Temporary helper **${pr.name}** (${pr.role}) for ${parent.name}${from?.number ? `, part of #${from.number}` : ''}. Runs on ${parent.name}'s account; approved in AIHub._\n\n<!-- aihub-helper ${JSON.stringify(meta)} -->`,
      labels: [L.task, L.helper, L.agent(parent.id)],
    });
    this.proposals = this.proposals.filter((x) => x.id !== id);
    return issueToTask(p, issue, [], this.cfg.agents);
  }

  private async declineHelper(id: string) {
    const pr = this.proposals.find((x) => x.id === id);
    if (!pr) return { ok: true };
    const p = this.project(pr.projectId);
    await this.gh.post(`/repos/${p.repo}/issues/${pr.sourceNumber}/comments`, { body: `Declined helper **${pr.name}** (${pr.role}).\n\n<!-- aihub-helper-declined:${pr.id} -->` });
    this.proposals = this.proposals.filter((x) => x.id !== id);
    return { ok: true };
  }
  private busyTask(t: Task) {
    return this.ops.some((o) => !o.resolved && (o.taskId === t.id || (o.projectId === t.projectId && (o.number === t.number || o.number === t.prNumber))));
  }
  private online(a: AgentConfig) {
    if (a.kind !== 'claude') return true;
    return this.cfg.projects.some((p) => this.data.get(p.id) && !this.data.get(p.id)!.workflowMissing);
  }
  private free(a: AgentConfig) {
    const act = this.activity.get(a.id);
    if (act && this.usage(a, act).limitHit) return false; // out of credits until the window resets
    return this.online(a) && !this.pausedAgents.has(a.id) && this.openOps(a.id).length === 0 && this.ownRuns(a).length === 0;
  }

  // ------------------------------------------------------------------ actions on GitHub
  private async comment(p: ProjectConfig, number: number, body: string) {
    const c = await this.gh.post<GhComment>(`/repos/${p.repo}/issues/${number}/comments`, { body });
    this.extraComments.set(p.id, [c, ...(this.extraComments.get(p.id) ?? [])]);
    // reflect immediately so the same poll doesn't double-post
    for (const m of body.matchAll(R.OP_RE_ALL)) {
      const task = this.tasks.find((t) => t.projectId === p.id && (t.number === number || t.prNumber === number));
      this.ops.push({ id: `op${c.id}:${m[2]}`, agentId: m[2], kind: m[1] as OpKind, projectId: p.id, number, taskId: task?.id, postedAt: Date.now(), resolved: false });
    }
    return c;
  }
  private async addLabels(p: ProjectConfig, number: number, labels: string[]) {
    await this.gh.post(`/repos/${p.repo}/issues/${number}/labels`, { labels });
  }
  private async removeLabel(p: ProjectConfig, number: number, label: string) {
    await this.gh.del(`/repos/${p.repo}/issues/${number}/labels/${encodeURIComponent(label)}`).catch(() => {});
  }

  async assign(t: Task, a: AgentConfig) {
    const p = this.project(t.projectId);
    for (const other of this.cfg.agents) if (other.id !== a.id && t.assignee === other.id) await this.removeLabel(p, t.number!, L.agent(other.id));
    await this.addLabels(p, t.number!, [L.agent(a.id), L.progress]);
    await this.removeLabel(p, t.number!, L.backlog);
    await this.removeLabel(p, t.number!, L.blocked);
    await this.comment(p, t.number!, R.workRequest(a, p, t.number!));
  }

  private async requestReview(t: Task, reviewer: AgentConfig) {
    const p = this.project(t.projectId);
    await this.addLabels(p, t.number!, [L.reviewer(reviewer.id)]);
    await this.comment(p, t.prNumber!, R.reviewRequest(reviewer, t.number!));
  }

  private latestReply(p: ProjectConfig, agentId: string, number: number, after: number): string | null {
    const d = this.data.get(p.id)!;
    const items: { at: number; text: string }[] = [];
    for (const c of d.comments) {
      if (issueNumberFromUrl(c.issue_url) !== number) continue;
      if (attribute(c, this.cfg.agents, this.runAgent, this.me) !== agentId) continue;
      if (cleanBody(c.body, this.cfg.agents) === 'working on it…') continue;
      items.push({ at: Date.parse(c.updated_at), text: c.body });
    }
    for (const rv of d.reviews.get(number) ?? []) {
      if (attribute({ body: rv.body ?? '', user: rv.user }, this.cfg.agents, this.runAgent, this.me) === agentId) items.push({ at: Date.parse(rv.submitted_at), text: rv.body || rv.state });
    }
    const after2 = items.filter((x) => x.at > after).sort((a, b) => b.at - a.at);
    return after2[0]?.text ?? null;
  }

  // ------------------------------------------------------------------ autopilot
  private pick(candidates: AgentConfig[], exclude?: string): AgentConfig | undefined {
    const free = candidates.filter((a) => a.id !== exclude && this.free(a));
    // least busy today first, non-leads first for implementation
    const today = new Date().toDateString();
    const load = (a: AgentConfig) => this.ops.filter((o) => o.agentId === a.id && new Date(o.postedAt).toDateString() === today).length;
    return free.sort((a, b) => load(a) - load(b) || Number(!!a.isLead) - Number(!!b.isLead))[0];
  }

  private async autopilotTick() {
    const agents = this.cfg.agents;
    for (const t of [...this.tasks].sort((a, b) => a.createdAt - b.createdAt)) {
      const p = this.project(t.projectId);
      const d = this.data.get(p.id)!;
      const issue = d.issues.find((i) => i.number === t.number)!;
      const labels = labelNames(issue);
      const pr = t.prNumber ? d.pulls.find((x) => x.number === t.prNumber) : undefined;
      if (labels.includes(L.blocked) && pr?.state === 'open') await this.removeLabel(p, t.number!, L.blocked);
      else if (labels.includes(L.blocked)) continue;
      if (this.busyTask(t)) continue;

      if (t.status === 'done') {
        if (issue.state === 'open') await this.gh.patch(`/repos/${p.repo}/issues/${t.number}`, { state: 'closed', state_reason: 'completed' });
        continue;
      }
      if (t.helper && t.assignee && (t.status === 'todo' || t.status === 'in_progress')) {
        const parent = this.agent(t.assignee);
        const asked = this.ops.some((o) => o.kind === 'helper' && o.projectId === p.id && o.number === t.number);
        if (!asked && this.canRunHelper(parent)) {
          if (t.status === 'todo') await this.addLabels(p, t.number!, [L.progress]);
          await this.comment(p, t.number!, R.helperRequest(parent, t.helper, p, t.number!));
          continue;
        }
        if (!asked || t.status === 'todo') continue;
      }
      if (t.status === 'todo') {
        const want = t.assignee ? agents.find((a) => a.id === t.assignee) : undefined;
        const a = want ? (this.free(want) ? want : undefined) : this.pick(agents.filter((x) => x.canImplement));
        if (a) await this.assign(t, a);
        continue;
      }
      if (t.status === 'in_progress') {
        // the agent finished; open a PR from its branch (Claude) or mark blocked
        const a = t.assignee ? agents.find((x) => x.id === t.assignee) : undefined;
        if (!a) continue;
        const work = this.ops.filter((o) => o.agentId === a.id && o.projectId === p.id && o.number === t.number && o.kind === (t.helper ? 'helper' : 'work')).sort((x, y) => y.postedAt - x.postedAt)[0];
        if (!work) {
          // assigned on another device or by hand without a request: ask now
          if (this.free(a)) await this.comment(p, t.number!, R.workRequest(a, p, t.number!));
          continue;
        }
        const branch = d.branches.find((b) => b.startsWith(`ai/${a.id}/`) && new RegExp(`issue-${t.number}(-|$)`).test(b));
        if (branch) {
          const created = await this.gh.post<GhPull>(`/repos/${p.repo}/pulls`, {
            title: t.title,
            head: branch,
            base: p.baseBranch,
            body: `Closes #${t.number}\n\nImplemented by ${t.helper ? `**${t.helper.name}** (${t.helper.role}, ${a.name}'s helper)` : `**${a.name}** (${a.role})`}. Opened by AIHub.`,
          }).catch((e) => (console.warn(e), null));
          if (created) d.pulls.unshift(created);
        } else if (a.kind === 'claude' || Date.now() - work.postedAt > 10 * 60e3) {
          await this.addLabels(p, t.number!, [L.blocked]);
        }
        continue;
      }
      if (t.status === 'in_review' && pr) {
        if (pr.base.ref !== p.baseBranch && agentForBranch(pr.head.ref, agents) === 'codex') {
          await this.gh.patch(`/repos/${p.repo}/pulls/${pr.number}`, { base: p.baseBranch }).catch(() => {});
        }
        if (!t.reviewer) {
          const reviewer = this.pick(agents.filter((x) => x.canReview), t.assignee);
          if (reviewer) await this.requestReview(t, reviewer);
          continue;
        }
        const rop = this.ops.filter((o) => o.kind === 'review' && o.agentId === t.reviewer && o.projectId === p.id && o.number === pr.number).sort((x, y) => y.postedAt - x.postedAt)[0];
        if (!rop) {
          const reviewer = this.agent(t.reviewer);
          if (this.free(reviewer)) await this.comment(p, pr.number, R.reviewRequest(reviewer, t.number!));
          continue;
        }
        const reply = this.latestReply(p, t.reviewer, pr.number, rop.postedAt);
        if (!reply) {
          await this.removeLabel(p, t.number!, L.reviewer(t.reviewer)); // timed out: let someone else review
          continue;
        }
        const v = parseVerdict(reply);
        await this.addLabels(p, t.number!, [v.approve ? L.ready : L.changes]);
        continue;
      }
      if (t.status === 'changes_requested' && pr && t.assignee) {
        const author = this.agent(t.assignee);
        if (t.helper) {
          if (!this.canRunHelper(author)) continue;
          await this.comment(p, pr.number, R.fixRequest(author, t.helper).replace(R.opMarker('fix', author.id), R.opMarker('helper', author.id)));
        } else {
          if (!this.free(author)) continue;
          await this.comment(p, pr.number, R.fixRequest(author));
        }
        await this.removeLabel(p, t.number!, L.changes);
        if (t.reviewer) await this.removeLabel(p, t.number!, L.reviewer(t.reviewer));
      }
    }
  }

  // ------------------------------------------------------------------ meetings
  meetings(): Meeting[] {
    const out: Meeting[] = [];
    for (const p of this.cfg.projects) {
      for (const i of this.data.get(p.id)?.issues ?? []) {
        if (i.pull_request || !labelNames(i).includes(L.meeting)) continue;
        const meta = this.meetingMeta(i);
        out.push({
          id: taskId(p, i.number),
          topic: i.title.replace(/^Meeting:\s*/i, ''),
          projectId: p.id,
          participants: meta.participants,
          rounds: meta.rounds,
          status: i.state === 'open' ? 'running' : 'done',
          startedAt: Date.parse(i.created_at),
        });
      }
    }
    return out;
  }
  private meetingMeta(i: GhIssue): { participants: string[]; rounds: number } {
    try {
      const m = R.MEETING_RE.exec(i.body ?? '');
      if (m) {
        const j = JSON.parse(m[1]);
        return { participants: (j.participants as string[]).filter((id) => this.cfg.agents.some((a) => a.id === id)), rounds: Number(j.rounds) || 2 };
      }
    } catch { /* fallthrough */ }
    return { participants: this.cfg.agents.map((a) => a.id), rounds: 2 };
  }

  private async driveMeetings() {
    if (!this.autopilot) return;
    for (const p of this.cfg.projects) {
      const d = this.data.get(p.id);
      if (!d) continue;
      for (const i of d.issues) {
        if (i.pull_request || i.state !== 'open' || !labelNames(i).includes(L.meeting)) continue;
        const { participants, rounds } = this.meetingMeta(i);
        const ops = this.ops.filter((o) => o.projectId === p.id && o.number === i.number);
        if (ops.some((o) => !o.resolved)) continue;
        const turns = ops.filter((o) => o.kind === 'meeting').length;
        const active = participants.filter((id) => !this.pausedAgents.has(id));
        if (!active.length) continue;
        if (turns < rounds * active.length) {
          const a = this.agent(active[turns % active.length]);
          await this.comment(p, i.number, R.meetingTurnRequest(a, Math.floor(turns / active.length) + 1, rounds, turns === 0));
          continue;
        }
        const lead = this.cfg.agents.find((a) => a.isLead && active.includes(a.id)) ?? this.agent(active[0]);
        const summaryOp = ops.filter((o) => o.kind === 'summary').sort((x, y) => y.postedAt - x.postedAt)[0];
        if (!summaryOp) {
          await this.comment(p, i.number, R.summaryRequest(lead));
          continue;
        }
        const reply = this.latestReply(p, summaryOp.agentId, i.number, summaryOp.postedAt) ?? '';
        const proposed = parseTaskList(reply);
        const links: string[] = [];
        for (const t of proposed) {
          const created = await this.gh.post<GhIssue>(`/repos/${p.repo}/issues`, {
            title: t.title,
            body: `${t.spec}\n\n_Proposed in meeting #${i.number}._`,
            labels: [L.task, L.backlog],
          });
          links.push(`- #${created.number} ${t.title}`);
        }
        await this.gh.post(`/repos/${p.repo}/issues/${i.number}/comments`, {
          body: proposed.length ? `Meeting closed. Proposed tasks added to the backlog for approval:\n\n${links.join('\n')}` : 'Meeting closed. (No tasks were proposed.)',
        });
        await this.gh.patch(`/repos/${p.repo}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
      }
    }
  }

  // ------------------------------------------------------------------ events to the UI
  private messages(): ChatMessage[] {
    const out: ChatMessage[] = [];
    const agents = this.cfg.agents;
    for (const p of this.cfg.projects) {
      const d = this.data.get(p.id);
      if (!d) continue;
      const byNumber = new Map(d.issues.map((i) => [i.number, i]));
      const taskNums = new Set(this.tasks.filter((t) => t.projectId === p.id).flatMap((t) => [t.number, t.prNumber]));
      for (const i of d.issues) {
        if (!i.pull_request && labelNames(i).includes(L.meeting)) {
          out.push({ id: `m${p.id}${i.number}`, from: 'human', channel: `meeting:${taskId(p, i.number)}`, text: i.title.replace(/^Meeting:\s*/i, ''), ts: Date.parse(i.created_at), url: i.html_url });
        }
      }
      // in the chat issue, an agent's reply goes where it was asked: the office chat or a direct message
      const replyChannel = new Map<string, string>();
      const chronological = [...d.comments].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at));
      const channelOf = new Map<number, string>();
      for (const c of chronological) {
        const issue = byNumber.get(issueNumberFromUrl(c.issue_url));
        if (!issue || !labelNames(issue).includes(L.chat)) continue;
        const who = attribute(c, agents, this.runAgent, this.me);
        if (who === 'human') {
          const office = c.body.includes(R.OFFICE_MARK);
          for (const m of c.body.matchAll(R.OP_RE_ALL)) replyChannel.set(m[2], office ? 'office' : `agent:${m[2]}`);
          if (office) channelOf.set(c.id, 'office');
        } else if (who && who !== 'system') {
          channelOf.set(c.id, replyChannel.get(who) ?? `agent:${who}`);
        }
      }
      for (const c of d.comments) {
        const n = issueNumberFromUrl(c.issue_url);
        const issue = byNumber.get(n);
        const labels = issue ? labelNames(issue) : [];
        const who = attribute(c, agents, this.runAgent, this.me);
        if (!who) continue;
        let channel: string | null = null;
        if (labels.includes(L.meeting)) channel = `meeting:${taskId(p, n)}`;
        else if (labels.includes(L.chat) && channelOf.has(c.id)) channel = channelOf.get(c.id)!;
        else if (labels.includes(L.chat)) {
          const op = R.OP_RE.exec(c.body);
          const target = who !== 'human' ? who : op?.[2] ?? agents.find((a) => c.body.includes(a.trigger))?.id;
          channel = target ? `agent:${target}` : 'office';
        } else if (taskNums.has(n)) channel = 'office';
        if (!channel) continue;
        let text = cleanBody(c.body, agents);
        if (who === 'human' && c.body.includes(R.OFFICE_MARK)) text = R.officeChatText(c.body);
        else if (who === 'human') text = text.replace(/^([/@][\w-]+)\s*/, '');
        if (!text) continue;
        out.push({ id: `c${c.id}`, from: who, channel, text: text.length > 600 ? text.slice(0, 599) + '…' : text, ts: Date.parse(c.created_at), url: c.html_url });
      }
      for (const [, list] of d.reviews) {
        for (const rv of list) {
          const who = attribute({ body: rv.body ?? '', user: rv.user }, agents, this.runAgent, this.me);
          if (!who || who === 'human' || !rv.body) continue;
          out.push({ id: `r${rv.id}`, from: who, channel: 'office', text: cleanBody(rv.body, agents).slice(0, 600), ts: Date.parse(rv.submitted_at), url: rv.html_url });
        }
      }
    }
    return out.sort((a, b) => a.ts - b.ts).slice(-300);
  }

  private statuses(): AgentStatus[] {
    const today = new Date().toDateString();
    return this.cfg.agents.map((a) => {
      const act = this.activity.get(a.id) ?? { runsInProgress: [], runsCompleted: [], replies: [], limitHits: [] };
      const open = this.openOps(a.id).sort((x, y) => y.postedAt - x.postedAt);
      const s = this.online(a) ? agentState(a, open, { ...act, runsInProgress: this.ownRuns(a) }) : { state: 'offline' as const, detail: 'Workflow not installed — open Setup' };
      return {
        id: a.id,
        state: s.state,
        detail: s.detail,
        taskId: open[0]?.taskId,
        paused: this.pausedAgents.has(a.id),
        turnsToday: this.ops.filter((o) => o.agentId === a.id && new Date(o.postedAt).toDateString() === today).length,
        usage: this.usage(a, act),
      };
    });
  }

  /** Estimate the agent's 5-hour window from job time (Claude: Action runs; Codex: request → reply). */
  private usage(a: AgentConfig, act: AgentActivity): AgentUsage {
    const now = Date.now();
    const intervals: { start: number; end: number }[] = [];
    if (a.kind === 'claude') {
      for (const r of act.runsCompleted) intervals.push({ start: r.startedAt, end: r.finishedAt });
      for (const r of act.runsInProgress) intervals.push({ start: r.startedAt, end: now });
    } else {
      for (const o of this.ops.filter((x) => x.agentId === a.id)) {
        const reply = act.replies.filter((r) => r.projectId === o.projectId && r.number === o.number && r.at > o.postedAt && !r.working).sort((x, y) => x.at - y.at)[0];
        intervals.push({ start: o.postedAt, end: reply ? reply.at : o.resolved ? o.postedAt + 10 * 60e3 : now });
      }
    }
    return estimateUsage(intervals, now, a.usageBudgetMinutes ?? DEFAULT_USAGE_BUDGET_MIN, act.limitHits);
  }

  private logs(): LogEntry[] {
    const out: LogEntry[] = [];
    const verb: Record<OpKind, string> = { work: 'Asked to implement', review: 'Asked to review', fix: 'Asked to fix review notes on', meeting: 'Meeting turn in', summary: 'Asked to wrap up meeting', chat: 'Message in', helper: 'Helper job in' };
    for (const op of this.ops) {
      const p = this.project(op.projectId);
      const issue = this.data.get(p.id)?.issues.find((i) => i.number === op.number);
      out.push({ agentId: op.agentId, ts: op.postedAt, kind: 'system', text: `${verb[op.kind]} ${p.name} #${op.number} ${issue?.title ?? ''}${op.resolved ? ' ✓' : ' …'}` });
    }
    for (const [id, act] of this.activity) {
      for (const r of act.runsInProgress) out.push({ agentId: id, ts: r.startedAt, kind: 'tool', text: `▶ Job running: ${r.title} — ${r.url}` });
      for (const r of act.runsCompleted) out.push({ agentId: id, ts: r.finishedAt, kind: r.conclusion === 'success' ? 'result' : 'error', text: `■ Job ${r.conclusion ?? 'finished'} (${this.project(r.projectId).name}) — https://github.com/${this.project(r.projectId).repo}/actions/runs/${r.runId}` });
    }
    return out.sort((a, b) => a.ts - b.ts);
  }

  private emitAll() {
    const tasks = this.tasks;
    const messages = this.messages();
    const agents = this.statuses();
    const meetings = this.meetings();
    const logs = this.logs();
    const helpers = this.helpers();
    const proposals = this.proposals.map(({ sourceNumber: _n, ...x }) => x);
    const key = (x: unknown) => JSON.stringify(x);
    const helpersKey = key([helpers, proposals]);
    if (!this.prev) {
      this.onEvent({ type: 'snapshot', config: { projects: this.cfg.projects, agents: this.cfg.agents, mock: false }, tasks, agents, messages, meetings, paused: !this.autopilot, helpers, proposals });
      for (const l of logs) this.onEvent({ type: 'log', entry: l });
    } else {
      for (const t of tasks) if (this.prev.tasks.get(t.id) !== key(t)) this.onEvent({ type: 'task', task: t });
      for (const id of this.prev.tasks.keys()) if (!tasks.some((t) => t.id === id)) this.onEvent({ type: 'task_deleted', id });
      for (const a of agents) if (this.prev.agents.get(a.id) !== key(a)) this.onEvent({ type: 'agent', status: a });
      for (const m of messages) if (this.prev.msgs.get(m.id) !== m.text) this.onEvent({ type: 'message', message: m });
      for (const m of meetings) if (this.prev.meetings.get(m.id) !== key(m)) this.onEvent({ type: 'meeting', meeting: m });
      for (const l of logs) if (!this.prev.logs.has(key(l))) this.onEvent({ type: 'log', entry: l });
      if (this.prev.helpers !== helpersKey) this.onEvent({ type: 'helpers', helpers, proposals });
    }
    this.prev = {
      tasks: new Map(tasks.map((t) => [t.id, key(t)])),
      msgs: new Map(messages.map((m) => [m.id, m.text])),
      agents: new Map(agents.map((a) => [a.id, key(a)])),
      meetings: new Map(meetings.map((m) => [m.id, key(m)])),
      logs: new Set(logs.map(key)),
      helpers: helpersKey,
    };
  }

  private system(text: string) {
    this.onEvent({ type: 'message', message: { id: `sys${Date.now()}${Math.random()}`, from: 'system', channel: 'office', text, ts: Date.now() } });
  }

  /** Office chat: the agents you name reply (everyone for "team"/"everyone"; otherwise the lead). */
  private async officeMessage(text: string) {
    const agents = this.cfg.agents;
    const why = (x: AgentConfig) => (!this.online(x) ? `${x.name} can't reply yet: finish ⚙ Setup (the agents workflow isn't installed)` : this.pausedAgents.has(x.id) ? `${x.name} is paused` : null);
    const named = chatAddressees(text, agents);
    let wanted = named === 'all' ? agents : agents.filter((x) => named.includes(x.id));
    if (!wanted.length) {
      const lead = agents.find((x) => x.isLead);
      wanted = [lead && !why(lead) ? lead : agents.find((x) => !why(x) && this.free(x)) ?? agents.find((x) => !why(x)) ?? lead ?? agents[0]];
    }
    const ok = wanted.filter((x) => !why(x));
    for (const x of wanted) { const w = why(x); if (w) this.system(w); }
    const { p, n } = await this.chatIssue();
    if (!ok.length) return this.gh.post(`/repos/${p.repo}/issues/${n}/comments`, { body: text });
    const c = await this.comment(p, n, R.officeChatRequest(text, ok));
    this.system(`${ok.map((x) => x.name).join(' and ')} ${ok.length > 1 ? 'are' : 'is'} typing… (agents take a minute or two to start on GitHub)`);
    return c;
  }

  // ------------------------------------------------------------------ UI requests (same routes as before)
  async request(method: string, url: string, body: any = {}): Promise<unknown> {
    const path = url.split('?')[0].split('/').map(decodeURIComponent);
    // ['', 'api', ...]
    const [, , a, b, c] = path;
    const out = await this.route(method, a, b, c, body);
    this.pollSoon();
    return out;
  }

  private findTask(id: string) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) throw new Error('Task not found (it may still be loading)');
    return { t, p: this.project(t.projectId) };
  }

  private async route(method: string, a: string, b?: string, c?: string, body: any = {}): Promise<unknown> {
    if (a === 'tasks' && method === 'POST' && !b) {
      const p = this.project(body.projectId);
      const issue = await this.gh.post<GhIssue>(`/repos/${p.repo}/issues`, {
        title: String(body.title),
        body: String(body.spec ?? ''),
        labels: body.status === 'backlog' ? [L.task, L.backlog] : [L.task],
      });
      return issueToTask(p, issue, [], this.cfg.agents);
    }
    if (a === 'tasks' && b) {
      const { t, p } = this.findTask(b);
      const n = t.number!;
      if (method === 'DELETE') return this.gh.patch(`/repos/${p.repo}/issues/${n}`, { state: 'closed', state_reason: 'not_planned' });
      if (c === 'merge') {
        if (!t.prNumber) throw new Error('No pull request to merge');
        await this.gh.put(`/repos/${p.repo}/pulls/${t.prNumber}/merge`, { merge_method: 'squash', commit_title: `${t.title} (#${t.prNumber})` });
        if (t.branch) await this.gh.del(`/repos/${p.repo}/git/refs/heads/${t.branch}`).catch(() => {});
        await this.gh.patch(`/repos/${p.repo}/issues/${n}`, { state: 'closed', state_reason: 'completed' });
        return { ok: true };
      }
      if (c === 'assign') return this.assign(t, this.agent(body.agentId));
      if (c === 'retry') {
        await this.removeLabel(p, n, L.blocked);
        await this.removeLabel(p, n, L.progress);
        if (t.assignee) await this.removeLabel(p, n, L.agent(t.assignee));
        return { ok: true };
      }
      if (method === 'PATCH' && body.status) {
        const to = body.status as Task['status'];
        if (t.status === 'backlog' && to === 'todo') return this.removeLabel(p, n, L.backlog);
        if (t.status === 'todo' && to === 'backlog') return this.addLabels(p, n, [L.backlog]);
        if (t.status === 'in_review' && to === 'ready_to_merge') return this.addLabels(p, n, [L.ready]);
        if (t.status === 'ready_to_merge' && to === 'changes_requested') {
          if (body.notes && t.prNumber) await this.gh.post(`/repos/${p.repo}/issues/${t.prNumber}/comments`, { body: `Producer feedback:\n\n${body.notes}` });
          await this.removeLabel(p, n, L.ready);
          return this.addLabels(p, n, [L.changes]);
        }
        throw new Error(`Can't move a task from ${t.status} to ${to} here`);
      }
    }
    if (a === 'helpers' && b && c === 'approve') return this.approveHelper(b);
    if (a === 'helpers' && b && c === 'decline') return this.declineHelper(b);
    if (a === 'agents' && b) {
      const agent = this.agent(b);
      if (c === 'pause') {
        if (body.paused) this.pausedAgents.add(b);
        else this.pausedAgents.delete(b);
        localStorage.setItem(LS_PAUSED, JSON.stringify([...this.pausedAgents]));
        return { ok: true };
      }
      if (c === 'stop') {
        const act = this.activity.get(b);
        for (const r of act?.runsInProgress ?? []) await this.gh.post(`/repos/${this.project(r.projectId).repo}/actions/runs/${r.runId}/cancel`).catch(() => {});
        return { ok: true };
      }
      if (c === 'message') {
        const { p, n } = await this.chatIssue();
        return this.comment(p, n, R.chatRequest(agent, String(body.text)));
      }
    }
    if (a === 'office' && b === 'message') return this.officeMessage(String(body.text));
    if (a === 'pause') {
      this.autopilot = !body.paused;
      localStorage.setItem(LS_AUTOPILOT, this.autopilot ? 'on' : 'off');
      this.onEvent({ type: 'paused', paused: !this.autopilot });
      return { ok: true };
    }
    if (a === 'meetings' && !b && method === 'POST') {
      const p = this.project(body.projectId || this.cfg.projects[0].id);
      const participants = this.cfg.agents.filter((x) => !this.pausedAgents.has(x.id) && this.online(x)).map((x) => x.id);
      if (participants.length < 2) throw new Error('Need at least two available agents for a meeting');
      const rounds = Math.min(Math.max(Number(body.rounds) || 2, 1), 3);
      const issue = await this.gh.post<GhIssue>(`/repos/${p.repo}/issues`, {
        title: `Meeting: ${String(body.topic).slice(0, 200)}`,
        body: R.meetingBody(String(body.topic), participants, rounds),
        labels: [L.meeting],
      });
      if (!this.autopilot) this.onEvent({ type: 'message', message: { id: `sys${Date.now()}`, from: 'system', channel: 'office', text: 'Autopilot is paused: the meeting starts when you resume.', ts: Date.now() } });
      return { id: taskId(p, issue.number) };
    }
    if (a === 'meetings' && b === 'stop') {
      for (const m of this.meetings().filter((x) => x.status === 'running')) {
        const p = this.project(m.projectId!);
        const n = Number(m.id.split('#')[1]);
        await this.gh.post(`/repos/${p.repo}/issues/${n}/comments`, { body: 'Meeting ended by the producer.' });
        await this.gh.patch(`/repos/${p.repo}/issues/${n}`, { state: 'closed' });
      }
      return { ok: true };
    }
    throw new Error(`Not supported: ${method} ${a}/${b ?? ''}/${c ?? ''}`);
  }

  /** One open "AIHub office chat" issue per project, used for direct messages. */
  private async chatIssue(): Promise<{ p: ProjectConfig; n: number }> {
    const p = this.project(this.chatProject);
    const existing = this.data.get(p.id)?.issues.find((i) => !i.pull_request && i.state === 'open' && labelNames(i).includes(L.chat));
    if (existing) return { p, n: existing.number };
    const issue = await this.gh.post<GhIssue>(`/repos/${p.repo}/issues`, {
      title: 'AIHub office chat',
      body: 'Direct messages between the producer and the AI team, sent from the AIHub dashboard.',
      labels: [L.chat],
    });
    this.data.get(p.id)?.issues.unshift(issue);
    return { p, n: issue.number };
  }
}
