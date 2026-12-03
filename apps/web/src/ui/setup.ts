import { CONFIG } from '../config';
import type { GitHubBackend } from '../github/backend';
import { projectChecks, secretError, setSecret, type Check } from '../github/setup';
import { h, openModal, toast } from './dom';

const LS_DONE = 'aihub.setupDone';
const done = (): Record<string, boolean> => JSON.parse(localStorage.getItem(LS_DONE) ?? '{}');
const mark = (k: string, v: boolean) => localStorage.setItem(LS_DONE, JSON.stringify({ ...done(), [k]: v }));

const ICON: Record<Check['state'], string> = { ok: '✅', missing: '❌', outdated: '⚠️', unknown: '❔', error: '❌' };

export function openSetup(b: GitHubBackend) {
  const root = h('div', { class: 'setup' });
  const render = async () => {
    root.replaceChildren(h('p', { class: 'muted' }, 'Checking your repositories…'));
    const results = await Promise.all(CONFIG.projects.map(async (p) => ({ p, checks: await projectChecks(b.gh, p, CONFIG.agents).catch((e): Check[] => [{ id: 'err', label: p.repo, state: 'error', detail: String(e) }]) })));
    const manual = (key: string, label: string, ...body: (Node | string)[]) =>
      h('div', { class: 'check' },
        h('label', {}, h('input', { type: 'checkbox', checked: !!done()[key], onchange: (e: Event) => mark(key, (e.target as HTMLInputElement).checked) }), ' ', h('b', {}, label)),
        h('div', { class: 'muted small' }, ...body));
    const claudeAgents = CONFIG.agents.filter((a) => a.kind === 'claude');
    const tokenRows = claudeAgents.map((a) => {
      const input = h('input', { type: 'password', placeholder: `${a.name}'s token (sk-ant-oat…)`, autocomplete: 'off' });
      const states = results.map(({ p, checks }) => `${p.name}: ${ICON[checks.find((c) => c.id === `secret:${a.id}`)?.state ?? 'unknown']}`).join('  ');
      return h('form', {
        class: 'token-row',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          const v = input.value.trim();
          if (!v) return;
          if (!/^sk-ant-/.test(v)) { toast('That doesn’t look like a Claude token — it should start with sk-ant-oat…', true); return; }
          const failed: string[] = [];
          for (const p of CONFIG.projects) {
            try { await setSecret(b.gh, p.repo, a.secretName!, v); } catch (err) { failed.push(secretError(err, p.repo)); }
          }
          if (failed.length) toast(`Couldn't save ${a.name}'s token. ${failed.join(' ')}`, true);
          else toast(`Saved ${a.name}'s token to ${CONFIG.projects.length} repos`);
          if (failed.length < CONFIG.projects.length) input.value = '';
          void render();
        },
      }, h('b', {}, `${a.name} (${a.role})`), h('span', { class: 'muted small' }, states), input, h('button', { class: 'btn primary' }, 'Save to all repos'));
    });

    root.replaceChildren(
      h('h3', {}, 'Accounts'),
      manual('claudeApp', 'Install the Claude GitHub App on your game repos',
        h('a', { href: 'https://github.com/apps/claude/installations/new', target: '_blank', rel: 'noreferrer' }, 'Install ↗'), ' — choose ', CONFIG.projects.map((p) => p.repo).join(' and '), '.'),
      manual('codex', 'Codex is connected to GitHub (ChatGPT)',
        'In ', h('a', { href: 'https://chatgpt.com/codex', target: '_blank', rel: 'noreferrer' }, 'chatgpt.com/codex ↗'), ' make sure both repos have an environment and turn on code review, so @codex and @codex review work.'),
      h('h3', {}, 'Claude subscription tokens'),
      h('p', { class: 'muted small' },
        'Each Claude agent uses its own Claude account. On any computer with Claude Code, run ', h('code', {}, 'claude setup-token'),
        ', sign in with that agent’s Claude account in the browser, and paste the token below. It is encrypted in your browser and stored as a GitHub Actions secret; this page never keeps it.'),
      ...tokenRows,
      ...results.map(({ p, checks }) =>
        h('div', {},
          h('h3', {}, p.name, ' ', h('span', { class: 'muted small' }, p.repo)),
          ...checks.map((c) =>
            h('div', { class: 'check' },
              h('span', {}, ICON[c.state], ' ', c.label, c.detail ? h('span', { class: 'muted small' }, ` — ${c.detail}`) : null),
              h('span', { class: 'check-actions' },
                c.fix ? h('button', {
                  class: 'btn small primary',
                  onclick: async () => {
                    try {
                      await c.fix!();
                      toast('Done');
                      void render();
                    } catch (err) {
                      toast(`${(err as Error).message}${c.link ? ' — use the GitHub link instead' : ''}`, true);
                    }
                  },
                }, c.state === 'outdated' ? 'Update' : 'Fix') : null,
                c.link && c.state !== 'ok' ? h('a', { class: 'btn small', href: c.link, target: '_blank', rel: 'noreferrer' }, c.linkLabel ?? 'Open') : null)))),
      ),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn', onclick: () => void render() }, '↻ Re-check'),
        h('span', { class: 'muted small' }, 'When everything is ✅, add a task on the board — the autopilot assigns it to a free agent.')),
    );
  };
  void render();
  openModal('⚙ Setup', root, { wide: true });
}
