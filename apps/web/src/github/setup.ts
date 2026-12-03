import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';
import type { AgentConfig, ProjectConfig } from '@aihub/shared';
import { GitHub, GitHubError, TOKEN_SETTINGS_URL } from './client';
import { LABEL_COLORS } from './model';
import { WORKFLOW_PATH, workflowYaml } from './workflow';

export type CheckState = 'ok' | 'missing' | 'outdated' | 'unknown' | 'error';
export interface Check {
  id: string;
  label: string;
  state: CheckState;
  detail?: string;
  /** automatic fix (needs the right token permission) */
  fix?: () => Promise<void>;
  /** manual fallback link */
  link?: string;
  linkLabel?: string;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const utf8b64 = (s: string) => b64(new TextEncoder().encode(s));
const fromUtf8b64 = (s: string) => new TextDecoder().decode(fromB64(s.replace(/\n/g, '')));

/** libsodium crypto_box_seal, as required by GitHub's secrets API. */
export function sealSecret(publicKeyB64: string, value: string): string {
  const pk = fromB64(publicKeyB64);
  const eph = nacl.box.keyPair();
  const nonceIn = new Uint8Array(eph.publicKey.length + pk.length);
  nonceIn.set(eph.publicKey);
  nonceIn.set(pk, eph.publicKey.length);
  const nonce = blake2b(nonceIn, undefined, nacl.box.nonceLength);
  const boxed = nacl.box(new TextEncoder().encode(value), nonce, pk, eph.secretKey);
  const out = new Uint8Array(eph.publicKey.length + boxed.length);
  out.set(eph.publicKey);
  out.set(boxed, eph.publicKey.length);
  return b64(out);
}

export async function setSecret(gh: GitHub, repo: string, name: string, value: string) {
  const key = await gh.get<{ key: string; key_id: string }>(`/repos/${repo}/actions/secrets/public-key`);
  await gh.put(`/repos/${repo}/actions/secrets/${name}`, { encrypted_value: sealSecret(key.key, value), key_id: key.key_id });
}

/** Turn a failed secret save into an instruction the user can act on. */
export function secretError(e: unknown, repo: string): string {
  const status = e instanceof GitHubError ? e.status : 0;
  if (status === 403 || status === 404)
    return `${repo}: your GitHub token needs "Secrets: Read and write" on this repository. Edit it at ${TOKEN_SETTINGS_URL} (check the repository is selected), then try again, or use "Add manually".`;
  if (status === 422) return `${repo}: GitHub refused the value (${(e as GitHubError).raw}). Check you pasted the whole sk-ant-oat… token.`;
  return `${repo}: ${e instanceof Error ? e.message : String(e)}`;
}

export async function ensureLabels(gh: GitHub, repo: string, agents: AgentConfig[]) {
  const wanted: Record<string, string> = { ...LABEL_COLORS };
  for (const a of agents) {
    wanted[`agent:${a.id}`] = a.look.shirt.replace('#', '');
    wanted[`reviewer:${a.id}`] = 'c026d3';
  }
  const have = new Set((await gh.get<{ name: string }[]>(`/repos/${repo}/labels?per_page=100`)).map((l) => l.name));
  for (const [name, color] of Object.entries(wanted)) {
    if (have.has(name)) continue;
    await gh.post(`/repos/${repo}/labels`, { name, color }).catch(() => {});
  }
}

const why = (e: unknown) => (e instanceof GitHubError ? `${e.status}: ${e.message}` : String(e));

export async function projectChecks(gh: GitHub, p: ProjectConfig, agents: AgentConfig[]): Promise<Check[]> {
  const checks: Check[] = [];
  const repo = await gh.get<{ default_branch: string; permissions?: { admin?: boolean; push?: boolean } }>(`/repos/${p.repo}`).catch((e) => e as Error);
  if (repo instanceof Error) return [{ id: 'repo', label: `Access ${p.repo}`, state: 'error', detail: `${why(repo)}. Give the token access to this repository.` }];
  const def = repo.default_branch;
  checks.push({ id: 'repo', label: `Access ${p.repo}`, state: 'ok', detail: `default branch ${def}` });

  // tasks, meetings and chat are issues: the token must be able to write them
  const labels = await gh.get<{ name: string }[]>(`/repos/${p.repo}/labels?per_page=100`).catch(() => [] as { name: string }[]);
  let write: Check = { id: 'issues', label: 'Can create issues and labels (tasks, meetings, chat)', state: 'ok' };
  if (!labels.some((l) => l.name === 'aihub')) {
    try {
      await gh.post(`/repos/${p.repo}/labels`, { name: 'aihub', color: LABEL_COLORS.aihub ?? 'f2b84b' });
      await ensureLabels(gh, p.repo, agents);
    } catch (e) {
      write = { ...write, state: 'error', detail: why(e), link: TOKEN_SETTINGS_URL, linkLabel: 'Edit token' };
    }
  }
  checks.push(write);

  // base branch
  const base = await gh.maybe(`/repos/${p.repo}/branches/${encodeURIComponent(p.baseBranch)}`).catch(() => null);
  checks.push({
    id: 'base',
    label: `\`${p.baseBranch}\` branch (where agent PRs go)`,
    state: base ? 'ok' : 'missing',
    fix: base ? undefined : async () => {
      const ref = await gh.get<{ object: { sha: string } }>(`/repos/${p.repo}/git/ref/heads/${encodeURIComponent(def)}`);
      await gh.post(`/repos/${p.repo}/git/refs`, { ref: `refs/heads/${p.baseBranch}`, sha: ref.object.sha });
    },
  });

  // workflow on the default branch (issue_comment workflows only run from there)
  const want = workflowYaml(p, agents);
  const file = await gh.maybe<{ content: string; sha: string }>(`/repos/${p.repo}/contents/${WORKFLOW_PATH}?ref=${encodeURIComponent(def)}`).catch(() => null);
  const current = file ? fromUtf8b64(file.content) : null;
  const wfState: CheckState = !file ? 'missing' : current?.trim() === want.trim() ? 'ok' : 'outdated';
  checks.push({
    id: 'workflow',
    label: 'Claude agents workflow',
    state: wfState,
    detail: wfState === 'outdated' ? 'differs from this dashboard’s agent settings' : undefined,
    fix: wfState === 'ok' ? undefined : async () => {
      await gh.put(`/repos/${p.repo}/contents/${WORKFLOW_PATH}`, {
        message: `${file ? 'Update' : 'Add'} AIHub agents workflow`,
        content: utf8b64(want),
        branch: def,
        sha: file?.sha,
      });
    },
    link: file
      ? `https://github.com/${p.repo}/edit/${def}/${WORKFLOW_PATH}`
      : `https://github.com/${p.repo}/new/${def}?filename=${encodeURIComponent(WORKFLOW_PATH)}&value=${encodeURIComponent(want)}`,
    linkLabel: file ? 'Edit on GitHub' : 'Create on GitHub',
  });

  // secrets for each Claude agent
  for (const a of agents.filter((x) => x.kind === 'claude' && x.secretName)) {
    let state: CheckState = 'unknown';
    let detail: string | undefined;
    try {
      state = (await gh.maybe(`/repos/${p.repo}/actions/secrets/${a.secretName}`)) ? 'ok' : 'missing';
    } catch (e) {
      detail = `can't check (${why(e)})`;
    }
    checks.push({
      id: `secret:${a.id}`,
      label: `${a.name}'s Claude token (${a.secretName})`,
      state,
      detail,
      link: `https://github.com/${p.repo}/settings/secrets/actions/new`,
      linkLabel: 'Add manually',
    });
  }
  return checks;
}

export const TOKEN_PERMISSIONS = [
  ['Issues', 'Read and write'],
  ['Pull requests', 'Read and write'],
  ['Contents', 'Read and write'],
  ['Actions', 'Read and write'],
  ['Secrets', 'Read and write'],
  ['Workflows', 'Read and write'],
  ['Metadata', 'Read-only (automatic)'],
] as const;
