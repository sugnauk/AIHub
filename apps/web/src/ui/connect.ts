import { CONFIG } from '../config';
import { DemoBackend } from '../demo';
import { GitHub, GitHubError } from '../github/client';
import { GitHubBackend } from '../github/backend';
import { TOKEN_PERMISSIONS } from '../github/setup';
import { useTransport, currentTransport } from '../state';
import { closeModal, h, openModal, toast } from './dom';
import { openSetup } from './setup';

const LS_TOKEN = 'aihub.ghToken';
const LS_MODE = 'aihub.mode';

export async function startSaved(): Promise<boolean> {
  const mode = localStorage.getItem(LS_MODE);
  const token = localStorage.getItem(LS_TOKEN);
  if (mode === 'github' && token) {
    try {
      await connectGitHub(token, false);
      return true;
    } catch (e) {
      toast(`GitHub: ${(e as Error).message}`, true);
    }
  }
  if (mode === 'demo') {
    await startDemo();
    return true;
  }
  return false;
}

export async function startDemo() {
  localStorage.setItem(LS_MODE, 'demo');
  await useTransport(new DemoBackend(CONFIG));
}

async function connectGitHub(token: string, showSetup: boolean) {
  const backend = new GitHubBackend(token, CONFIG);
  await useTransport(backend);
  localStorage.setItem(LS_TOKEN, token);
  localStorage.setItem(LS_MODE, 'github');
  if (showSetup) openSetup(backend);
}

export function signOut() {
  localStorage.removeItem(LS_TOKEN);
  localStorage.removeItem(LS_MODE);
  location.reload();
}

export function isGitHub(): GitHubBackend | null {
  const t = currentTransport();
  return t instanceof GitHubBackend ? t : null;
}

export function openConnect() {
  const input = h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', style: 'flex:1' });
  const status = h('div', { class: 'muted small' });
  const repos = CONFIG.projects.map((p) => p.repo).join(', ');
  const connect = async (e: Event) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) return;
    status.textContent = 'Checking token…';
    try {
      const me = await new GitHub(token).get<{ login: string }>('/user');
      status.textContent = `Hi ${me.login}! Loading your team…`;
      closeModal();
      await connectGitHub(token, true);
    } catch (err) {
      status.textContent = err instanceof GitHubError && err.status === 401 ? 'That token was rejected by GitHub.' : `Couldn't connect: ${(err as Error).message}`;
    }
  };
  const body = h('div', { class: 'connect' },
    h('p', {}, 'AIHub runs entirely on GitHub: your agents work in GitHub Actions (Claude) and Codex cloud, tasks are issues, and this page is the office where you watch and direct them.'),
    h('div', { class: 'connect-grid' },
      h('section', {},
        h('h3', {}, '1 · Connect GitHub'),
        h('ol', {},
          h('li', {}, h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noreferrer' }, 'Create a fine-grained token ↗'), ` with access to ${repos}.`),
          h('li', {}, 'Repository permissions:', h('ul', {}, TOKEN_PERMISSIONS.map(([k, v]) => h('li', {}, `${k}: ${v}`)))),
          h('li', {}, 'Paste it here. It is stored only in this browser.')),
        h('form', { class: 'row', onsubmit: connect }, input, h('button', { class: 'btn primary' }, 'Connect')),
        status),
      h('section', {},
        h('h3', {}, 'or · Try the demo'),
        h('p', {}, 'Watch a simulated team work on the board, review each other and hold meetings.'),
        h('button', { class: 'btn', onclick: () => { closeModal(); void startDemo(); } }, '▶ Try the demo'))),
  );
  openModal('👋 Welcome to AIHub', body, { wide: false });
  setTimeout(() => input.focus(), 50);
}
