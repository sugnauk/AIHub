import { describe, expect, it } from 'vitest';
import type { AgentConfig, ProjectConfig } from '../packages/shared/src/index';
import cfg from '../aihub.config.json';
import { agentForBranch, attribute, cleanBody, deriveStatus, issueToTask, linkPull, opResolved, type GhIssue, type GhPull, type Op } from '../apps/web/src/github/model';
import { OP_RE, reviewRequest, workRequest } from '../apps/web/src/github/requests';
import { workflowYaml } from '../apps/web/src/github/workflow';
import { sealSecret } from '../apps/web/src/github/setup';
import fs from 'node:fs';

const agents = cfg.agents as AgentConfig[];
const project = cfg.projects[0] as ProjectConfig;
const pull = (n: number, ref: string, body = '', state: 'open' | 'closed' = 'open', merged = false): GhPull => ({
  number: n, title: 'x', body, state, merged_at: merged ? '2026-01-01T00:00:00Z' : null, html_url: `u${n}`,
  head: { ref }, base: { ref: 'develop' }, user: { login: 'someone' }, created_at: '2026-01-01T00:00:00Z', updated_at: `2026-01-0${n % 9 + 1}T00:00:00Z`,
});
const issue = (n: number, labels: string[], state: 'open' | 'closed' = 'open'): GhIssue => ({
  number: n, title: `Issue ${n}`, body: 'spec <!-- hidden -->', state, html_url: `i${n}`, labels: labels.map((name) => ({ name })),
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', user: { login: 'me' },
});

describe('linking PRs to issues', () => {
  it('matches claude branch names and Closes #n', () => {
    expect(linkPull(12, [pull(40, 'ai/ada/issue-12-20261203-1200')])?.number).toBe(40);
    expect(linkPull(12, [pull(41, 'codex/feature', 'Closes #12')])?.number).toBe(41);
    expect(linkPull(12, [pull(42, 'ai/ada/issue-123-x', 'see #123')])).toBeUndefined();
  });
  it('maps branches to agents', () => {
    expect(agentForBranch('ai/bruno/issue-3-x', agents)).toBe('bruno');
    expect(agentForBranch('codex/fix-bug', agents)).toBe('codex');
    expect(agentForBranch('main', agents)).toBeUndefined();
  });
});

describe('task status from labels + PR', () => {
  it('derives every column', () => {
    expect(deriveStatus(['aihub', 'aihub:backlog'], 'open')).toBe('backlog');
    expect(deriveStatus(['aihub'], 'open')).toBe('todo');
    expect(deriveStatus(['aihub', 'aihub:in-progress'], 'open')).toBe('in_progress');
    expect(deriveStatus(['aihub'], 'open', pull(1, 'b'))).toBe('in_review');
    expect(deriveStatus(['aihub', 'aihub:changes'], 'open', pull(1, 'b'))).toBe('changes_requested');
    expect(deriveStatus(['aihub', 'aihub:ready'], 'open', pull(1, 'b'))).toBe('ready_to_merge');
    expect(deriveStatus(['aihub'], 'open', pull(1, 'b', '', 'closed', true))).toBe('done');
    expect(deriveStatus(['aihub'], 'closed')).toBe('done');
  });
  it('builds a task from an issue', () => {
    const t = issueToTask(project, issue(7, ['aihub', 'agent:bruno', 'reviewer:codex']), [pull(9, 'ai/bruno/issue-7-x')], agents);
    expect(t).toMatchObject({ id: 'boosterpackarmy#7', number: 7, assignee: 'bruno', reviewer: 'codex', prNumber: 9, status: 'in_review', spec: 'spec' });
  });
});

describe('comment attribution', () => {
  const runs = new Map([[555, 'bruno']]);
  it('uses the hidden marker, unique bot login, run link, then human', () => {
    expect(attribute({ body: '<!-- aihub:ada -->\n**Ada:** hi', user: { login: 'claude[bot]', type: 'Bot' } }, agents, runs, 'me')).toBe('ada');
    expect(attribute({ body: 'Codex Review: ok', user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } }, agents, runs, 'me')).toBe('codex');
    expect(attribute({ body: 'done [View job](https://github.com/o/r/actions/runs/555)', user: { login: 'claude[bot]', type: 'Bot' } }, agents, runs, 'me')).toBe('bruno');
    expect(attribute({ body: 'hmm', user: { login: 'claude[bot]', type: 'Bot' } }, agents, runs, 'me')).toBeNull();
    expect(attribute({ body: '/ada do it', user: { login: 'me', type: 'User' } }, agents, runs, 'me')).toBe('human');
  });
  it('cleans tracking comments', () => {
    expect(cleanBody('**Claude is working…** <img src="x" />', agents)).toBe('working on it…');
    expect(cleanBody('<!-- aihub:ada -->\n**Ada:** Done. See [PR](http://x).', agents)).toBe('Done. See PR.');
  });
});

describe('requests and op resolution', () => {
  it('embeds an op marker that round-trips', () => {
    const m = OP_RE.exec(workRequest(agents[0], project, 3))!;
    expect([m[1], m[2]]).toEqual(['work', 'ada']);
    expect(reviewRequest(agents[2], 3).startsWith('@codex review')).toBe(true);
  });
  it('resolves claude ops by finished runs and codex ops by replies', () => {
    const op: Op = { id: 'o', agentId: 'ada', kind: 'work', projectId: project.id, number: 3, postedAt: 1_000_000 };
    const none = { runsInProgress: [], runsCompleted: [], replies: [], limitHits: [] };
    expect(opResolved(op, agents[0], none, 1_000_500)).toBe(false);
    expect(opResolved(op, agents[0], { ...none, runsInProgress: [{ runId: 1, projectId: project.id, title: '', url: '', startedAt: 1_000_100 }] }, 1_100_000)).toBe(false);
    expect(opResolved(op, agents[0], { ...none, runsCompleted: [{ runId: 1, projectId: project.id, startedAt: 1_000_100, finishedAt: 1_100_000, conclusion: 'success' }] }, 1_100_000)).toBe(true);
    const cop: Op = { ...op, agentId: 'codex' };
    expect(opResolved(cop, agents[2], { ...none, replies: [{ projectId: project.id, number: 3, at: 1_000_900, working: false }] }, 1_001_000)).toBe(true);
    expect(opResolved(cop, agents[2], none, 1_000_000 + 61 * 60e3)).toBe(true); // timeout
  });
});

describe('workflow file', () => {
  it('has one job per Claude agent with its own secret and trigger', () => {
    const y = workflowYaml(project, agents);
    expect(y).toContain('secrets.CLAUDE_TOKEN_ADA');
    expect(y).toContain('secrets.CLAUDE_TOKEN_BRUNO');
    expect(y).toContain('trigger_phrase: "/bruno"');
    expect(y).toContain('base_branch: develop');
    expect(y).not.toContain('codex:');
    expect(y.match(/--append-system-prompt "([^"]*)"/g)?.length).toBe(2); // no stray quotes inside
  });
  it('matches the committed template', () => {
    expect(fs.readFileSync('templates/aihub-agents.yml', 'utf8')).toBe(workflowYaml(project, agents));
  });
});

describe('secret sealing', () => {
  it('produces a 48-byte overhead sealed box', async () => {
    const nacl = (await import('tweetnacl')).default;
    const kp = nacl.box.keyPair();
    const pk = btoa(String.fromCharCode(...kp.publicKey));
    const sealed = Uint8Array.from(atob(sealSecret(pk, 'hello')), (c) => c.charCodeAt(0));
    expect(sealed.length).toBe(5 + 32 + 16);
    // open it: nonce = blake2b(epk || pk)
    const { blake2b } = await import('blakejs');
    const epk = sealed.slice(0, 32);
    const nonceIn = new Uint8Array(64); nonceIn.set(epk); nonceIn.set(kp.publicKey, 32);
    const opened = nacl.box.open(sealed.slice(32), blake2b(nonceIn, undefined, 24), epk, kp.secretKey);
    expect(new TextDecoder().decode(opened!)).toBe('hello');
  });
});

describe('GitHub permission errors', () => {
  it('names the missing permission and the repo', async () => {
    const { friendlyGitHubMessage, permissionFor } = await import('../apps/web/src/github/client');
    expect(permissionFor('/repos/o/r/issues/3/comments')).toBe('Issues');
    expect(permissionFor('/repos/o/r/pulls/2/merge')).toBe('Pull requests');
    expect(permissionFor('/repos/o/r/actions/secrets/X')).toBe('Secrets');
    const msg = friendlyGitHubMessage(403, 'Resource not accessible by personal access token', '/repos/o/r/issues');
    expect(msg).toContain('o/r');
    expect(msg).toContain('Issues');
    expect(msg).toMatch(/Read and write/);
    expect(friendlyGitHubMessage(422, 'Validation Failed', '/repos/o/r/issues')).toBe('Validation Failed');
  });
});

describe('office chat addressing', () => {
  it('finds who a message is for', async () => {
    const { chatAddressees } = await import('../packages/shared/src/index');
    expect(chatAddressees("Ada, how's it going?", agents)).toEqual(['ada']);
    expect(chatAddressees('@bruno and gus please check', agents)).toEqual(['bruno', 'codex']);
    expect(chatAddressees('everyone status?', agents)).toBe('all');
    expect(chatAddressees('Adam is here', agents)).toEqual([]);
    expect(chatAddressees('the codex thing', agents)).toEqual([]);
  });
});
