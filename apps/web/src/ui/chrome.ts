import type { AgentUsage } from '@aihub/shared';
import { api, agentName, state, subscribe, emit } from '../state';
import { portrait } from '../office/sprites';
import { openAgent } from './agentPanel';
import { openBoard } from './board';
import { openMeeting } from './meetingPanel';
import { h, toast } from './dom';
import { isGitHub, openConnect, signOut, startDemo } from './connect';
import { openSetup } from './setup';
import { lockEnabled, lockNow } from './lock';
import { versionLabel, versionTitle, watchForUpdates } from '../version';

let newVersion: string | null = null;

export function renderTopbar(el: HTMLElement) {
  watchForUpdates((v) => { newVersion = v; render(); });
  const render = () => {
    const tasks = [...state.tasks.values()];
    const merge = tasks.filter((t) => t.status === 'ready_to_merge').length;
    const backlog = tasks.filter((t) => t.status === 'backlog').length;
    el.replaceChildren(...[
      h('div', { class: 'logo' }, 'AI', h('span', {}, 'HUB')),
      h('span', { class: 'version', title: versionTitle }, versionLabel),
      newVersion ? h('button', { class: 'badge warn', title: 'A newer version of AIHub has been deployed', onclick: () => location.reload() }, `v${newVersion} is out · reload`) : null,
      h('div', { class: 'chips' },
        h('button', { class: `chip${!state.projectFilter ? ' on' : ''}`, onclick: () => setFilter(null) }, 'All'),
        (state.config?.projects ?? []).map((p) => h('button', { class: `chip${state.projectFilter === p.id ? ' on' : ''}`, style: `--proj:${p.color}`, onclick: () => setFilter(p.id) }, p.name))),
      h('div', { class: 'spacer' }),
      state.config?.mock ? h('button', { class: 'badge warn', title: 'Simulated agents. Click to connect GitHub.', onclick: () => openConnect() }, 'DEMO · connect GitHub') : null,
      state.config && !state.connected ? h('span', { class: 'badge error' }, 'offline') : null,
      !state.config ? null : h('button', { class: 'btn', onclick: () => openBoard() }, '📋 Board', backlog ? h('span', { class: 'pill' }, `${backlog} new`) : null, merge ? h('span', { class: 'pill hot' }, `${merge} to merge`) : null),
      !state.config ? null : h('button', { class: 'btn', onclick: () => openMeeting() }, '💬 Meeting'),
      !state.config ? null : h('button', { class: `btn ${state.paused ? 'primary' : ''}`, title: 'The autopilot assigns tasks, opens PRs, requests reviews and runs meetings while this page is open.', onclick: () => api('POST', '/api/pause', { paused: !state.paused }).catch((e) => toast(e.message, true)) }, state.paused ? '▶ Resume autopilot' : '⏸ Pause autopilot'),
      isGitHub() ? h('button', { class: 'btn', onclick: () => openSetup(isGitHub()!) }, '⚙ Setup') : null,
      lockEnabled() ? h('button', { class: 'btn', title: 'Lock the dashboard', onclick: () => lockNow() }, '🔒') : null,
      isGitHub() ? h('button', { class: 'btn', title: 'Forget the GitHub token in this browser', onclick: () => confirm('Sign out and forget the GitHub token in this browser?') && signOut() }, '⎋') : null,
      !state.config ? h('button', { class: 'btn primary', onclick: () => openConnect() }, 'Connect') : null,
      !state.config ? h('button', { class: 'btn', onclick: () => void startDemo() }, 'Demo') : null,
    ].filter((x): x is HTMLElement => !!x));
  };
  const setFilter = (id: string | null) => {
    state.projectFilter = id;
    emit({ type: 'filter' });
  };
  render();
  subscribe((ev) => {
    if (['snapshot', 'task', 'task_deleted', 'paused', 'connection', 'filter'].includes(ev.type)) render();
  });
}

function usageRow(u?: AgentUsage) {
  if (!u) return null;
  const pct = Math.round(u.used * 100);
  const left = u.resetsAt ? Math.max(0, u.resetsAt - Date.now()) : 0;
  const reset = u.resetsAt ? `${Math.floor(left / 3600e3)}h${String(Math.floor((left % 3600e3) / 60e3)).padStart(2, '0')}` : '';
  const bar = h('div', { class: `usage-bar${u.used >= 0.85 ? ' doom' : u.used >= 0.5 ? ' warn' : ''}` }, h('i', { style: `width:${pct}%` }));
  return h('div', { class: 'usage', title: `Estimated 5-hour window: ${u.activeMinutes} of ~${u.budgetMinutes} active minutes${u.limitHit ? ' (the agent reported hitting its limit)' : ''}. Resets ${u.resetsAt ? 'in ' + reset : 'when the next job starts a new window'}.` },
    h('span', { class: 'small' }, u.used >= 0.85 ? '💀' : '⌛'), bar, h('span', { class: 'small muted' }, u.limitHit ? 'limit' : `${pct}%${reset ? ' · ' + reset : ''}`));
}

export function renderSidebar(el: HTMLElement) {
  const agentsBox = h('div', { class: 'agents' });
  const feed = h('div', { class: 'feed' });
  const input = h('input', { placeholder: 'Say something to the office…' });
  const portraits = new Map<string, HTMLCanvasElement>();

  const renderAgents = () => {
    agentsBox.replaceChildren(...(state.config?.agents ?? []).map((a) => {
      const st = state.agents.get(a.id);
      const task = st?.taskId ? state.tasks.get(st.taskId) : undefined;
      let pic = portraits.get(a.id);
      if (!pic) { pic = portrait(a.look, 2); portraits.set(a.id, pic); }
      return h('button', { class: `agent-card card-${st?.state ?? 'offline'}`, onclick: () => openAgent(a.id) },
        pic,
        h('div', { class: 'agent-info' },
          h('div', { class: 'agent-name' }, a.name, h('span', { class: `kind kind-${a.kind}` }, a.kind === 'codex' ? 'GPT' : a.kind === 'claude' ? 'Claude' : 'mock')),
          h('div', { class: 'muted small' }, a.role),
          h('div', { class: 'small' }, h('span', { class: `state st-${st?.state ?? 'offline'}` }, st?.state ?? 'offline'), st?.paused ? ' ⏸' : '', task ? ` · ${task.title}` : st?.state === 'offline' && st.detail ? ` · ${st.detail}` : ''),
          usageRow(st?.usage)));
    }));
  };
  const renderFeed = () => {
    const msgs = state.messages.filter((m) => m.channel === 'office' || m.channel.startsWith('meeting:')).slice(-80);
    feed.replaceChildren(...msgs.map((m) => h('div', { class: `msg from-${m.from === 'human' ? 'me' : m.from === 'system' ? 'sys' : 'them'}` },
      m.channel.startsWith('meeting:') ? h('span', { class: 'tagline' }, 'meeting') : null,
      h('b', {}, agentName(m.from) + ': '), m.text.length > 300 ? m.text.slice(0, 299) + '…' : m.text)));
    feed.scrollTop = feed.scrollHeight;
  };
  const requestsBox = h('div', { class: 'requests' });
  const renderRequests = () => {
    const list = state.proposals;
    const active = state.helpers;
    requestsBox.style.display = list.length || active.length ? '' : 'none';
    const decide = (id: string, what: 'approve' | 'decline') => (e: Event) => {
      (e.target as HTMLButtonElement).disabled = true;
      api('POST', `/api/helpers/${encodeURIComponent(id)}/${what}`)
        .then(() => toast(what === 'approve' ? 'Helper approved: they’ll start when there’s room' : 'Declined'))
        .catch((err) => toast(err.message, true));
    };
    requestsBox.replaceChildren(
      h('h3', {}, 'Helpers'),
      ...list.map((p) => h('div', { class: 'request' },
        h('div', {}, h('b', {}, agentName(p.parentId)), ' wants ', h('b', {}, p.name), h('span', { class: 'muted' }, ` (${p.role})`), p.url ? h('a', { href: p.url, target: '_blank', rel: 'noreferrer', class: 'muted small' }, ' ↗') : null),
        h('div', { class: 'small request-task' }, p.task.length > 160 ? p.task.slice(0, 159) + '…' : p.task),
        h('div', { class: 'row' },
          h('button', { class: 'btn small primary', onclick: decide(p.id, 'approve') }, '✔ Approve'),
          h('button', { class: 'btn small', onclick: decide(p.id, 'decline') }, '✖ Decline')))),
      ...active.map((x) => h('div', { class: 'small helper-row' }, `🧑‍🔧 ${x.name} (${x.role}) · ${agentName(x.parentId)}'s helper · `, h('span', { class: `state st-${x.state === 'working' ? 'typing' : 'idle'}` }, x.state))),
    );
  };
  renderAgents();
  renderFeed();
  renderRequests();
  subscribe((ev) => {
    if (ev.type === 'snapshot') { portraits.clear(); renderAgents(); renderFeed(); renderRequests(); }
    if (ev.type === 'helpers') renderRequests();
    if (ev.type === 'agent' || ev.type === 'task') renderAgents();
    if (ev.type === 'message') renderFeed();
  });
  el.replaceChildren(
    h('h3', {}, 'Team'), agentsBox, requestsBox,
    h('h3', {}, 'Office chat'), feed,
    h('form', { class: 'row', onsubmit: (e: Event) => { e.preventDefault(); const t = input.value.trim(); if (!t) return; input.value = ''; api('POST', '/api/office/message', { text: t }).catch((err) => { input.value = t; toast(err.message, true); }); } }, input, h('button', { class: 'btn' }, 'Say')),
    h('div', { class: 'muted small help' }, 'Click an agent, the whiteboard, a project poster or the meeting table. Drag to pan, scroll to zoom.'),
  );
}
