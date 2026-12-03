import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AgentConfig, HubConfig, ProjectConfig, Task } from '@aihub/shared';
import { slugify } from '@aihub/shared';

const exec = promisify(execFile);

async function run(cmd: string, args: string[], cwd?: string): Promise<string> {
  const { stdout } = await exec(cmd, args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout.trim();
}

export function branchName(agentId: string, task: Pick<Task, 'id' | 'title'>): string {
  return `ai/${agentId}/${task.id}-${slugify(task.title, 32)}`;
}

/**
 * Manages one clone per project plus one git worktree per task.
 * Agents never push: the hub pushes the task branch and opens a PR into the
 * project's base (integration) branch, e.g. `develop`.
 */
export class Workspace {
  constructor(private cfg: HubConfig) {}

  repoDir(p: ProjectConfig) {
    return path.join(this.cfg.workspaceDir, p.id, '_repo');
  }
  worktreeDir(p: ProjectConfig, taskId: string) {
    return path.join(this.cfg.workspaceDir, p.id, taskId);
  }

  /** Clone (once), fetch, and make sure the base branch exists on the remote. */
  async ensureRepo(p: ProjectConfig): Promise<string> {
    const dir = this.repoDir(p);
    if (!fs.existsSync(path.join(dir, '.git'))) {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      await run('gh', ['repo', 'clone', p.repo, dir]);
    }
    await run('git', ['fetch', 'origin', '--prune'], dir);
    const remoteBase = await run('git', ['ls-remote', '--heads', 'origin', p.baseBranch], dir);
    if (!remoteBase) {
      const def = (await run('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], dir).catch(() => 'origin/main')).replace(/^origin\//, '');
      if (this.cfg.dryRun) throw new Error(`Base branch ${p.baseBranch} missing on ${p.repo} (dryRun: not creating it)`);
      await run('git', ['push', 'origin', `refs/remotes/origin/${def}:refs/heads/${p.baseBranch}`], dir);
      await run('git', ['fetch', 'origin'], dir);
    }
    return dir;
  }

  /** Create (or reuse) the worktree for a task. Returns its path and branch. */
  async prepareTask(p: ProjectConfig, task: Task, agent: AgentConfig): Promise<{ cwd: string; branch: string }> {
    const repo = await this.ensureRepo(p);
    const cwd = this.worktreeDir(p, task.id);
    const branch = task.branch ?? branchName(agent.id, task);
    if (!fs.existsSync(cwd)) {
      const localExists = await run('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], repo).then(() => true, () => false);
      const remoteExists = await run('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], repo).then(() => true, () => false);
      if (localExists) await run('git', ['worktree', 'add', cwd, branch], repo);
      else if (remoteExists) await run('git', ['worktree', 'add', '-b', branch, cwd, `origin/${branch}`], repo);
      else await run('git', ['worktree', 'add', '-b', branch, cwd, `origin/${p.baseBranch}`], repo);
    }
    return { cwd, branch };
  }

  /** Commit anything the agent left uncommitted, attributed to that agent. */
  async commitAll(cwd: string, agent: AgentConfig, message: string): Promise<void> {
    const status = await run('git', ['status', '--porcelain'], cwd);
    if (!status) return;
    await run('git', ['add', '-A'], cwd);
    await run('git', ['-c', `user.name=${agent.name} (AIHub)`, '-c', `user.email=aihub+${agent.id}@users.noreply.github.com`, 'commit', '-m', message], cwd);
  }

  async commitsAhead(p: ProjectConfig, cwd: string): Promise<number> {
    return Number(await run('git', ['rev-list', '--count', `origin/${p.baseBranch}..HEAD`], cwd));
  }

  async diff(p: ProjectConfig, cwd: string, maxChars = 60_000): Promise<string> {
    const stat = await run('git', ['diff', '--stat', `origin/${p.baseBranch}...HEAD`], cwd);
    const body = await run('git', ['diff', `origin/${p.baseBranch}...HEAD`], cwd);
    const clipped = body.length > maxChars ? body.slice(0, maxChars) + `\n… (diff truncated, ${body.length - maxChars} more chars; read the files directly)` : body;
    return `${stat}\n\n${clipped}`;
  }

  /** Push the branch and open a PR (or return the existing one). */
  async pushAndOpenPR(p: ProjectConfig, task: Task, cwd: string, branch: string, agent: AgentConfig, summary: string): Promise<string> {
    if (this.cfg.dryRun) return `(dry run) ${branch}`;
    await run('git', ['push', '-u', 'origin', branch], cwd);
    const existing = await run('gh', ['pr', 'list', '--repo', p.repo, '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url'], cwd).catch(() => '');
    if (existing) return existing;
    const body = `${task.spec}\n\n---\n**Agent summary (${agent.name}, ${agent.role}):**\n\n${summary}\n\n_Opened by AIHub · task ${task.id}_`;
    return run('gh', ['pr', 'create', '--repo', p.repo, '--base', p.baseBranch, '--head', branch, '--title', task.title, '--body', body], cwd);
  }

  async commentPR(p: ProjectConfig, prUrl: string, body: string): Promise<void> {
    if (this.cfg.dryRun || !prUrl.startsWith('http')) return;
    await run('gh', ['pr', 'comment', prUrl, '--repo', p.repo, '--body', body]);
  }

  async mergePR(p: ProjectConfig, prUrl: string): Promise<void> {
    if (this.cfg.dryRun || !prUrl.startsWith('http')) return;
    await run('gh', ['pr', 'merge', prUrl, '--repo', p.repo, '--squash', '--delete-branch']);
  }

  async removeWorktree(p: ProjectConfig, taskId: string): Promise<void> {
    const cwd = this.worktreeDir(p, taskId);
    if (!fs.existsSync(cwd)) return;
    await run('git', ['worktree', 'remove', '--force', cwd], this.repoDir(p)).catch(() => fs.rmSync(cwd, { recursive: true, force: true }));
  }
}
