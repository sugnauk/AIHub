import path from 'node:path';
import type { AgentState } from '@aihub/shared';

/** Commands an agent may run (first word, or first two words for git). */
const ALLOWED_CMDS = new Set([
  'npm', 'npx', 'pnpm', 'yarn', 'node', 'tsc', 'vitest', 'jest', 'eslint', 'prettier',
  'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'echo', 'mkdir', 'touch', 'cp', 'mv',
  'python', 'python3',
]);
const ALLOWED_GIT = new Set(['status', 'diff', 'log', 'add', 'commit', 'show', 'restore', 'rm', 'mv', 'branch', 'stash', 'grep', 'ls-files']);
/** npm subcommands that could publish or alter global state. */
const BLOCKED_NPM = new Set(['publish', 'unpublish', 'login', 'logout', 'adduser', 'token', 'owner', 'deprecate']);

export function isBashAllowed(command: string): { ok: boolean; reason?: string } {
  if (/[`]|\$\(/.test(command)) return { ok: false, reason: 'command substitution is not allowed' };
  if (/(^|\s)sudo(\s|$)/.test(command)) return { ok: false, reason: 'sudo is not allowed' };
  const segments = command.split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    const words = seg.replace(/^(\w+=\S+\s+)+/, '').split(/\s+/); // strip leading VAR=val
    const [cmd, sub] = words;
    if (cmd === 'cd') continue;
    if (cmd === 'git') {
      if (!sub || !ALLOWED_GIT.has(sub)) return { ok: false, reason: `git ${sub ?? ''} is not allowed (the hub pushes and opens PRs for you)` };
      if (sub === 'branch' && words.some((w) => /^-[dDmM]$|^--delete$|^--move$/.test(w))) return { ok: false, reason: 'branch deletion/rename is not allowed' };
      continue;
    }
    if ((cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn') && sub && BLOCKED_NPM.has(sub)) {
      return { ok: false, reason: `${cmd} ${sub} is not allowed` };
    }
    if (cmd === 'rm') {
      if (words.some((w) => w === '/' || w.startsWith('/') || w.startsWith('~') || w.includes('..'))) return { ok: false, reason: 'rm outside the project is not allowed' };
      continue;
    }
    if (!ALLOWED_CMDS.has(cmd)) return { ok: false, reason: `\`${cmd}\` is not on the allowlist` };
  }
  return { ok: true };
}

export function isPathInside(root: string, p: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(root, p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Map a tool name (Claude or Codex item type) to an avatar state. */
export function toolState(tool: string): AgentState {
  const t = tool.toLowerCase();
  if (/^(read|glob|grep|ls|webfetch|websearch|web_search|notebookread)/.test(t)) return 'reading';
  if (/(edit|write|file_change|notebookedit|apply_patch)/.test(t)) return 'typing';
  if (/(bash|command|shell|exec)/.test(t)) return 'running';
  return 'thinking';
}
