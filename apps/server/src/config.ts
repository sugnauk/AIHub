import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HubConfig, PublicConfig } from '@aihub/shared';

export const ROOT = path.resolve(import.meta.dirname, '../../..');
export const MOCK = process.env.AIHUB_MOCK === '1';
export const PORT = Number(process.env.AIHUB_PORT ?? 8787);
export const DATA_DIR = path.join(ROOT, '.aihub');

export function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

export function loadConfig(): HubConfig {
  const file = process.env.AIHUB_CONFIG ?? path.join(ROOT, 'aihub.config.json');
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as HubConfig;
  cfg.workspaceDir = path.resolve(ROOT, expandHome(cfg.workspaceDir ?? './workspaces'));
  for (const a of cfg.agents) {
    if (a.configDir) a.configDir = expandHome(a.configDir);
    if (MOCK) a.kind = 'mock';
  }
  const ids = new Set<string>();
  for (const a of cfg.agents) {
    if (ids.has(a.id)) throw new Error(`Duplicate agent id ${a.id}`);
    ids.add(a.id);
  }
  return cfg;
}

export function publicConfig(cfg: HubConfig): PublicConfig {
  return {
    projects: cfg.projects,
    agents: cfg.agents.map(({ configDir: _c, ...rest }) => rest),
    mock: MOCK,
  };
}
