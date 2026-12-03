import { api, agentName, state, subscribe } from '../state';
import { portrait } from '../office/sprites';
import { h, openModal, toast } from './dom';

export function openAgent(id: string) {
  const cfg = state.config?.agents.find((a) => a.id === id);
  if (!cfg) return;
  const header = h('div', { class: 'agent-head' });
  const log = h('div', { class: 'log' });
  const chat = h('div', { class: 'chat' });
  const input = h('input', { placeholder: `Message ${cfg.name}…` });

  const renderHead = () => {
    const st = state.agents.get(id);
    const task = st?.taskId ? state.tasks.get(st.taskId) : undefined;
    header.replaceChildren(
      portrait(cfg.look, 3),
      h('div', {},
        h('div', { class: 'agent-name' }, cfg.name, h('span', { class: `kind kind-${cfg.kind}` }, cfg.kind === 'codex' ? 'ChatGPT · Codex' : cfg.kind === 'claude' ? 'Claude' : 'Mock')),
        h('div', { class: 'muted' }, cfg.role),
        h('div', {}, h('span', { class: `state st-${st?.state ?? 'offline'}` }, st?.state ?? 'offline'), st?.detail ? h('span', { class: 'muted' }, ' ' + st.detail) : null),
        task ? h('div', {}, '📌 ', task.title) : null,
        h('div', { class: 'muted' }, `turns today: ${st?.turnsToday ?? 0}`)),
      h('div', { class: 'agent-actions' },
        h('button', { class: 'btn', onclick: () => api('POST', `/api/agents/${id}/pause`, { paused: !st?.paused }).catch((e) => toast(e.message, true)) }, st?.paused ? '▶ Resume' : '⏸ Pause'),
        h('button', { class: 'btn danger', onclick: () => api('POST', `/api/agents/${id}/stop`).then(() => toast(`Stopping ${cfg.name}`)) }, '■ Stop job')),
    );
  };
  const renderLog = () => {
    const entries = state.logs.get(id) ?? [];
    log.replaceChildren(...entries.slice(-150).map((e) => h('div', { class: `log-${e.kind}` }, h('span', { class: 'muted' }, new Date(e.ts).toLocaleTimeString() + ' '), e.text)));
    log.scrollTop = log.scrollHeight;
  };
  const renderChat = () => {
    const msgs = state.messages.filter((m) => m.channel === `agent:${id}`);
    chat.replaceChildren(
      ...(msgs.length ? msgs.map((m) => h('div', { class: `msg from-${m.from === 'human' ? 'me' : 'them'}` }, h('b', {}, agentName(m.from) + ': '), m.text)) : [h('div', { class: 'muted' }, 'Direct messages appear here.')]),
    );
    chat.scrollTop = chat.scrollHeight;
  };
  renderHead();
  renderLog();
  renderChat();
  const unsub = subscribe((ev) => {
    if (ev.type === 'agent' && ev.status.id === id) renderHead();
    if (ev.type === 'log' && ev.entry.agentId === id) renderLog();
    if (ev.type === 'message' && ev.message.channel === `agent:${id}`) renderChat();
  });
  const form = h('form', {
    class: 'row',
    onsubmit: (e: Event) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      api('POST', `/api/agents/${id}/message`, { text }).catch((err) => toast(err.message, true));
    },
  }, input, h('button', { class: 'btn primary' }, 'Send'));

  openModal(`🧑‍💻 ${cfg.name}`, h('div', { class: 'agent-panel' }, header, h('div', { class: 'split' },
    h('div', {}, h('h3', {}, 'Live activity'), log),
    h('div', {}, h('h3', {}, 'Chat'), chat, form))), { wide: true, onClose: () => unsub() });
}
