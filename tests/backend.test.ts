import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HubConfig, ServerEvent, Task } from '../packages/shared/src/index';
import cfgJson from '../aihub.config.json';

// ---- tiny in-memory GitHub
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };

type Repo = { issues: any[]; comments: any[]; pulls: any[]; runs: any[]; jobs: Record<number, any[]>; refs: string[]; reviews: Record<number, any[]>; merged: number[] };
let repos: Record<string, Repo>;
let seq = 1;
const now = () => new Date().toISOString();
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(input: string, init: RequestInit = {}) {
  const url = new URL(input);
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(String(init.body)) : {};
  const path = url.pathname;
  if (path === '/user') return json(200, { login: 'me' });
  const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
  if (!m) return json(404, { message: 'nope' });
  const r = repos[m[1]];
  const rest = m[2] ?? '';
  let x: RegExpExecArray | null;
  if (rest === '/issues' && method === 'GET') return json(200, [...r.issues].reverse());
  if (rest === '/issues' && method === 'POST') {
    const i = { number: seq++, title: body.title, body: body.body, state: 'open', html_url: `https://github.com/${m[1]}/issues/x`, labels: (body.labels ?? []).map((name: string) => ({ name })), created_at: now(), updated_at: now(), user: { login: 'me' } };
    r.issues.push(i);
    return json(201, i);
  }
  if ((x = /^\/issues\/(\d+)$/.exec(rest)) && method === 'PATCH') {
    const i = r.issues.find((y) => y.number === +x![1]);
    Object.assign(i, body, { updated_at: now() });
    return json(200, i);
  }
  if ((x = /^\/issues\/(\d+)\/comments$/.exec(rest)) && method === 'POST') {
    const c = { id: seq++, body: body.body, user: { login: 'me', type: 'User' }, created_at: now(), updated_at: now(), html_url: 'h', issue_url: `https://api.github.com/repos/${m[1]}/issues/${x[1]}` };
    r.comments.push(c);
    return json(201, c);
  }
  if ((x = /^\/issues\/(\d+)\/labels$/.exec(rest)) && method === 'POST') {
    const i = r.issues.find((y) => y.number === +x![1]);
    for (const l of body.labels) if (!i.labels.some((z: any) => z.name === l)) i.labels.push({ name: l });
    i.updated_at = now();
    return json(200, i.labels);
  }
  if ((x = /^\/issues\/(\d+)\/labels\/(.+)$/.exec(rest)) && method === 'DELETE') {
    const i = r.issues.find((y) => y.number === +x![1]);
    i.labels = i.labels.filter((z: any) => z.name !== decodeURIComponent(x![2]));
    return json(200, []);
  }
  if (rest === '/issues/comments') return json(200, [...r.comments].reverse());
  if (rest === '/pulls' && method === 'GET') return json(200, r.pulls);
  if (rest === '/pulls' && method === 'POST') {
    const pr = { number: seq++, title: body.title, body: body.body, state: 'open', merged_at: null, html_url: 'pr', head: { ref: body.head }, base: { ref: body.base }, user: { login: 'me' }, created_at: now(), updated_at: now() };
    r.pulls.push(pr);
    return json(201, pr);
  }
  if ((x = /^\/pulls\/(\d+)\/reviews$/.exec(rest))) return json(200, r.reviews[+x[1]] ?? []);
  if ((x = /^\/pulls\/(\d+)\/merge$/.exec(rest))) {
    const pr = r.pulls.find((y) => y.number === +x![1]);
    Object.assign(pr, { state: 'closed', merged_at: now() });
    r.merged.push(pr.number);
    return json(200, { merged: true });
  }
  if (/^\/actions\/workflows\/.*\/runs$/.test(rest)) return json(200, { workflow_runs: r.runs });
  if ((x = /^\/actions\/runs\/(\d+)\/jobs$/.exec(rest))) return json(200, { jobs: r.jobs[+x[1]] ?? [] });
  if (rest.startsWith('/git/matching-refs/heads/ai/')) return json(200, r.refs.map((ref) => ({ ref: `refs/heads/${ref}` })));
  if (rest.startsWith('/git/refs/heads/') && method === 'DELETE') return json(204);
  if (rest.startsWith('/labels')) return json(method === 'GET' ? 200 : 201, method === 'GET' ? [] : {});
  return json(404, { message: `unhandled ${method} ${rest}` });
}

const cfg = cfgJson as HubConfig;
const A = cfg.projects[0].repo;

beforeEach(() => {
  seq = 1;
  store.clear();
  repos = Object.fromEntries(cfg.projects.map((p) => [p.repo, { issues: [], comments: [], pulls: [], runs: [], jobs: {}, refs: [], reviews: {}, merged: [] }]));
  vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => Promise.resolve(fakeFetch(u, i))));
});

/** Simulate a Claude Action job: run created + completed, branch pushed, reply comment. */
function claudeJob(agentId: string, number: number, reply: string, branch?: string) {
  const r = repos[A];
  const id = seq++;
  const t = new Date(Date.now() + 1000).toISOString();
  const s0 = new Date(Date.now() - 20e3).toISOString(); // a short job that just finished
  const title = r.issues.find((i) => i.number === number)?.title ?? r.pulls.find((x) => x.number === number)?.title ?? 'x';
  r.runs.unshift({ id, status: 'completed', conclusion: 'success', display_title: title, event: 'issue_comment', html_url: `https://github.com/${A}/actions/runs/${id}`, created_at: s0, updated_at: t, run_started_at: s0 });
  r.jobs[id] = cfg.agents.filter((a) => a.kind === 'claude').map((a) => ({ name: a.id, status: 'completed', conclusion: a.id === agentId ? 'success' : 'skipped' }));
  if (branch) r.refs.push(branch);
  r.comments.push({ id: seq++, body: `<!-- aihub:${agentId} -->\n${reply}\n[View job](https://github.com/${A}/actions/runs/${id})`, user: { login: 'claude[bot]', type: 'Bot' }, created_at: t, updated_at: t, html_url: 'h', issue_url: `https://api.github.com/repos/${A}/issues/${number}` });
}

describe('GitHub backend end to end (fake GitHub)', () => {
  it('assigns, opens the PR, gets a review and merges', async () => {
    const { GitHubBackend } = await import('../apps/web/src/github/backend');
    const events: ServerEvent[] = [];
    const b = new GitHubBackend('tok', cfg);
    await b.start((e) => events.push(e));
    b.stop();
    const task = (await b.request('POST', '/api/tasks', { projectId: cfg.projects[0].id, title: 'Shuffle', spec: 'shuffle the deck' })) as Task;
    b.stop();

    // 1. autopilot assigns a free implementer (non-lead first) and posts a work request
    await b.poll(); b.stop();
    await b.poll(); b.stop();
    expect(b.lastError).toBeNull();
    let t = b.tasks.find((x) => x.number === task.number)!;
    expect(t.status).toBe('in_progress');
    const implementer = t.assignee!;
    expect(implementer).not.toBe('ada');
    expect(repos[A].comments.at(-1).body).toContain(cfg.agents.find((a) => a.id === implementer)!.trigger);

    // 2. agent finishes (Claude: branch pushed; Codex: reply) -> AIHub opens a PR
    if (implementer === 'codex') {
      repos[A].pulls.push({ number: seq++, title: 'Shuffle', body: `Closes #${task.number}`, state: 'open', merged_at: null, html_url: 'pr', head: { ref: 'codex/shuffle' }, base: { ref: 'main' }, user: { login: 'chatgpt-codex-connector[bot]' }, created_at: now(), updated_at: now() });
    } else {
      claudeJob(implementer, task.number!, 'Done.', `ai/${implementer}/issue-${task.number}-20261203`);
    }
    for (let i = 0; i < 3; i++) { await b.poll(); b.stop(); }
    t = b.tasks.find((x) => x.number === task.number)!;
    expect(t.status).toBe('in_review');
    expect(t.prNumber).toBeTruthy();
    // 3. a different agent was asked to review on the PR
    expect(t.reviewer).toBeTruthy();
    expect(t.reviewer).not.toBe(implementer);
    const reviewer = t.reviewer!;
    const reviewReq = repos[A].comments.at(-1);
    expect(reviewReq.issue_url.endsWith(`/${t.prNumber}`)).toBe(true);

    // 4. reviewer approves -> ready to merge
    if (reviewer === 'codex') {
      repos[A].reviews[t.prNumber!] = [{ id: 1, body: "Codex Review: Didn't find any major issues.", user: { login: 'chatgpt-codex-connector[bot]' }, state: 'COMMENTED', submitted_at: new Date(Date.now() + 2000).toISOString(), html_url: 'r' }];
    } else {
      claudeJob(reviewer, t.prNumber!, 'VERDICT: APPROVE\nLooks good');
    }
    for (let i = 0; i < 3; i++) { await b.poll(); b.stop(); }
    t = b.tasks.find((x) => x.number === task.number)!;
    expect(t.status).toBe('ready_to_merge');

    // 5. producer merges
    await b.request('POST', `/api/tasks/${encodeURIComponent(t.id)}/merge`); b.stop();
    await b.poll(); b.stop();
    expect(repos[A].merged).toContain(t.prNumber);
    expect(b.tasks.find((x) => x.number === task.number)!.status).toBe('done');
    expect(events.some((e) => e.type === 'snapshot')).toBe(true);
    // the implementer's job opened a 5-hour usage window (Claude: from its Action run)
    if (implementer !== 'codex') {
      const st = [...events].reverse().find((e): e is Extract<ServerEvent, { type: 'agent' }> => e.type === 'agent' && e.status.id === implementer);
      expect(st?.status.usage?.windowStart).toBeTruthy();
    }
  });

  it('runs a meeting and turns the summary into backlog issues', async () => {
    const { GitHubBackend } = await import('../apps/web/src/github/backend');
    const b = new GitHubBackend('tok', cfg);
    // pretend the workflow is installed
    await b.start(() => {}); b.stop();
    const m = (await b.request('POST', '/api/meetings', { topic: 'Pack opening', projectId: cfg.projects[0].id, rounds: 1 })) as { id: string };
    b.stop();
    const n = Number(m.id.split('#')[1]);
    const turnsNeeded = cfg.agents.length;
    for (let i = 0; i < turnsNeeded + 1; i++) {
      await b.poll(); b.stop();
      const last = repos[A].comments.at(-1);
      const op = /aihub-op:(\w+):([\w-]+)/.exec(last.body)!;
      expect(op).toBeTruthy();
      const [, kind, agent] = op;
      const reply = kind === 'summary' ? 'We agreed.\n```json\n[{"title":"Rare reveal","spec":"glow"}]\n```' : 'My view.';
      if (cfg.agents.find((a) => a.id === agent)!.kind === 'claude') claudeJob(agent, n, reply);
      else repos[A].comments.push({ id: seq++, body: reply, user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' }, created_at: new Date(Date.now() + 1000).toISOString(), updated_at: new Date(Date.now() + 1000).toISOString(), html_url: 'h', issue_url: `https://api.github.com/repos/${A}/issues/${n}` });
      if (kind === 'summary') break;
    }
    await b.poll(); b.stop();
    const created = repos[A].issues.find((i) => i.title === 'Rare reveal');
    expect(created?.labels.map((l: any) => l.name)).toEqual(['aihub', 'aihub:backlog']);
    expect(repos[A].issues.find((i) => i.number === n).state).toBe('closed');
  });

  it('turns an approved helper proposal into a helper that works alongside its parent', async () => {
    const { GitHubBackend } = await import('../apps/web/src/github/backend');
    const events: ServerEvent[] = [];
    const b = new GitHubBackend('tok', cfg);
    await b.start((e) => events.push(e)); b.stop();
    const task = (await b.request('POST', '/api/tasks', { projectId: cfg.projects[0].id, title: 'Shuffle', spec: 'shuffle' })) as Task;
    b.stop();
    for (let i = 0; i < 2; i++) { await b.poll(); b.stop(); }
    const parent = b.tasks.find((x) => x.number === task.number)!.assignee!;
    const parentCfg = cfg.agents.find((a) => a.id === parent)!;
    // the parent proposes a helper while still working (job "running": no completed run yet)
    const proposal = 'Working on it.\n```aihub-helpers\n[{"name":"Tess","role":"Tester","task":"Write shuffle tests"}]\n```';
    const t = new Date(Date.now() + 1000).toISOString();
    repos[A].comments.push({ id: seq++, body: `<!-- aihub:${parent} -->\n${proposal}`, user: { login: parentCfg.githubLogin, type: 'Bot' }, created_at: t, updated_at: t, html_url: 'h', issue_url: `https://api.github.com/repos/${A}/issues/${task.number}` });
    await b.poll(); b.stop();
    expect(b.proposals).toHaveLength(1);
    const prop = b.proposals[0];
    expect(prop).toMatchObject({ parentId: parent, name: 'Tess', role: 'Tester', fromTaskId: task.id });
    expect(events.some((e) => e.type === 'helpers' && e.proposals.length === 1)).toBe(true);

    // approve -> helper issue with labels + hidden meta
    await b.request('POST', `/api/helpers/${encodeURIComponent(prop.id)}/approve`); b.stop();
    const hi = repos[A].issues.find((i) => i.title.startsWith('Tess:'))!;
    expect(hi.labels.map((l: any) => l.name)).toEqual(['aihub', 'aihub:helper', `agent:${parent}`]);
    expect(hi.body).toContain('"source":"' + prop.id + '"');

    // the parent is still busy, but the helper job starts anyway, on the parent's trigger
    await b.poll(); b.stop();
    expect(b.proposals).toHaveLength(0);
    const req = repos[A].comments.filter((c) => c.issue_url.endsWith(`/${hi.number}`)).at(-1);
    expect(req.body).toContain(parentCfg.trigger);
    expect(req.body).toContain('acting as **Tess**');
    expect(req.body).toContain(`aihub-op:helper:${parent}`);
    await b.poll(); b.stop();
    const helpers = b.helpers();
    expect(helpers).toEqual([expect.objectContaining({ name: 'Tess', parentId: parent, state: 'working' })]);
    // the parent's own status isn't taken over by its helper
    const parentTask = b.tasks.find((x) => x.number === task.number)!;
    expect(parentTask.status).toBe('in_progress');
    // the parent's own job finishing doesn't end the helper's job on the same account
    if (parentCfg.kind === 'claude') {
      claudeJob(parent, task.number!, 'Done.', `ai/${parent}/issue-${task.number}-1`);
      await b.poll(); b.stop();
      expect(b.helpers()).toEqual([expect.objectContaining({ name: 'Tess', state: 'working' })]);
    }

    // helper finishes -> PR opened -> helper leaves the office
    if (parentCfg.kind === 'claude') claudeJob(parent, hi.number, 'Tess (helper): done', `ai/${parent}/issue-${hi.number}-1`);
    else repos[A].pulls.push({ number: seq++, title: 'Tess', body: `Closes #${hi.number}`, state: 'open', merged_at: null, html_url: 'pr', head: { ref: 'codex/tess' }, base: { ref: 'develop' }, user: { login: parentCfg.githubLogin }, created_at: now(), updated_at: now() });
    for (let i = 0; i < 3; i++) { await b.poll(); b.stop(); }
    const ht = b.tasks.find((x) => x.number === hi.number)!;
    expect(ht.helper).toMatchObject({ name: 'Tess' });
    expect(ht.prNumber).toBeTruthy();
    expect(b.helpers()).toEqual([]);
  });

  it('records a declined proposal so it does not come back', async () => {
    const { GitHubBackend } = await import('../apps/web/src/github/backend');
    const b = new GitHubBackend('tok', cfg);
    await b.start(() => {}); b.stop();
    const issue = { number: seq++, title: 'Big task', body: '', state: 'open', html_url: 'x', labels: [{ name: 'aihub' }, { name: 'agent:ada' }, { name: 'aihub:in-progress' }], created_at: now(), updated_at: now(), user: { login: 'me' } };
    repos[A].issues.push(issue);
    const body = '<!-- aihub:ada -->\n```aihub-helpers\n[{"name":"Pip","role":"Artist","task":"draw"},{"name":"Rory","role":"Researcher","task":"read"}]\n```';
    repos[A].comments.push({ id: seq++, body, user: { login: 'claude[bot]', type: 'Bot' }, created_at: now(), updated_at: now(), html_url: 'h', issue_url: `https://api.github.com/repos/${A}/issues/${issue.number}` });
    await b.poll(); b.stop();
    expect(b.proposals.map((p) => p.name)).toEqual(['Pip', 'Rory']);
    await b.request('POST', `/api/helpers/${encodeURIComponent(b.proposals[0].id)}/decline`); b.stop();
    await b.poll(); b.stop();
    expect(b.proposals.map((p) => p.name)).toEqual(['Rory']);
    expect(repos[A].comments.at(-1).body).toMatch(/aihub-helper-declined:/);
  });

  it('office chat summons only the agents you name, and their replies land in the office feed', async () => {
    const { GitHubBackend } = await import('../apps/web/src/github/backend');
    const events: ServerEvent[] = [];
    const b = new GitHubBackend('tok', cfg);
    await b.start((e) => events.push(e)); b.stop();
    b.autopilot = false;
    await b.request('POST', '/api/office/message', { text: 'Bruno, how is the shuffle going?' }); b.stop();
    const req = repos[A].comments.at(-1);
    expect(req.body).toContain('/bruno');
    expect(req.body).not.toContain('/ada');
    expect([...req.body.matchAll(/aihub-op:chat:([\w-]+)/g)].map((m: any) => m[1])).toEqual(['bruno']);
    const n = Number(req.issue_url.split('/').pop());

    claudeJob('bruno', n, 'Nearly there, PR this afternoon.');
    await b.poll(); b.stop();
    const msgs = events.filter((e): e is Extract<ServerEvent, { type: 'message' }> => e.type === 'message').map((e) => e.message);
    expect(msgs).toContainEqual(expect.objectContaining({ from: 'human', channel: 'office', text: 'Bruno, how is the shuffle going?' }));
    expect(msgs).toContainEqual(expect.objectContaining({ from: 'bruno', channel: 'office' }));

    // nobody named -> the lead answers
    await b.request('POST', '/api/office/message', { text: 'morning all' }); b.stop();
    const lead = cfg.agents.find((a) => a.isLead)!;
    expect([...repos[A].comments.at(-1).body.matchAll(/aihub-op:chat:([\w-]+)/g)].map((m: any) => m[1])).toEqual([lead.id]);
    // "everyone" -> every agent, in one comment
    await b.request('POST', '/api/office/message', { text: 'everyone: status?' }); b.stop();
    expect([...repos[A].comments.at(-1).body.matchAll(/aihub-op:chat:([\w-]+)/g)].map((m: any) => m[1])).toEqual(cfg.agents.map((a) => a.id));
  });

  it('explains a missing token permission instead of the raw GitHub error', async () => {
    const { GitHubBackend } = await import('../apps/web/src/github/backend');
    const b = new GitHubBackend('tok', cfg);
    await b.start(() => {}); b.stop();
    vi.stubGlobal('fetch', vi.fn((u: string, i?: RequestInit) => Promise.resolve(
      (i?.method ?? 'GET') === 'POST' ? json(403, { message: 'Resource not accessible by personal access token' }) : fakeFetch(u, i))));
    await expect(b.request('POST', '/api/meetings', { topic: 'x', projectId: cfg.projects[0].id, rounds: 1 })).rejects.toThrow(/Issues.*Read and write/s);
    b.stop();
  });
});
