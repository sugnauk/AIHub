#!/usr/bin/env node
// Log an AIHub agent into its own account.
//   npm run login:claude-a   -> Claude account #1 (stored in ~/.aihub/claude-a)
//   npm run login:claude-b   -> Claude account #2 (stored in ~/.aihub/claude-b)
//   npm run login:codex      -> ChatGPT account for the Codex CLI
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const id = process.argv[2];
const root = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(fs.readFileSync(process.env.AIHUB_CONFIG ?? path.join(root, 'aihub.config.json'), 'utf8'));
const agent = cfg.agents.find((a) => a.id === id);
if (!agent) {
  console.error(`No agent "${id}" in aihub.config.json. Agents: ${cfg.agents.map((a) => a.id).join(', ')}`);
  process.exit(1);
}
const expand = (p) => (p?.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const has = (bin) => spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' }).status === 0;
const env = { ...process.env };

if (agent.kind === 'claude') {
  const dir = expand(agent.configDir ?? `~/.aihub/${agent.id}`);
  fs.mkdirSync(dir, { recursive: true });
  env.CLAUDE_CONFIG_DIR = dir;
  delete env.ANTHROPIC_API_KEY;
  console.log(`\nLogging in ${agent.name} (${agent.role}). Credentials are kept in ${dir}`);
  console.log('Claude Code will open. Type  /login , sign in with the Claude account for this agent, then type  /exit\n');
  const [cmd, args] = has('claude') ? ['claude', []] : ['npx', ['-y', '@anthropic-ai/claude-code']];
  spawn(cmd, args, { stdio: 'inherit', env, shell: process.platform === 'win32' }).on('exit', (c) => process.exit(c ?? 0));
} else if (agent.kind === 'codex') {
  if (agent.configDir) {
    env.CODEX_HOME = expand(agent.configDir);
    fs.mkdirSync(env.CODEX_HOME, { recursive: true });
  }
  delete env.OPENAI_API_KEY;
  if (!has('codex')) {
    console.error('Codex CLI not found. Install it with:  npm i -g @openai/codex');
    process.exit(1);
  }
  console.log(`\nLogging in ${agent.name} with your ChatGPT account (choose "Sign in with ChatGPT").\n`);
  spawn('codex', ['login'], { stdio: 'inherit', env, shell: process.platform === 'win32' }).on('exit', (c) => process.exit(c ?? 0));
} else {
  console.log(`${agent.id} is a ${agent.kind} agent; nothing to log in.`);
}
