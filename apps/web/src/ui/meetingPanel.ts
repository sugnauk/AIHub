import { api, agentName, state, subscribe } from '../state';
import { h, openModal, timeAgo, toast } from './dom';

export function openMeeting() {
  const projects = state.config?.projects ?? [];
  const topic = h('textarea', { rows: 2, placeholder: 'Topic, e.g. "Plan the next milestone for Booster Pack Army: what makes opening packs feel great?"' });
  const proj = h('select', {}, projects.map((p) => h('option', { value: p.id, selected: state.projectFilter === p.id }, p.name)));
  const rounds = h('select', {}, [1, 2, 3].map((n) => h('option', { value: String(n), selected: n === 2 }, `${n} round${n > 1 ? 's' : ''}`)));
  const transcript = h('div', { class: 'chat transcript' });
  const list = h('div', { class: 'meeting-list' });
  let selected: string | undefined;

  const render = () => {
    const meetings = [...state.meetings.values()].sort((a, b) => b.startedAt - a.startedAt);
    selected ??= meetings[0]?.id;
    list.replaceChildren(...meetings.map((m) =>
      h('button', { class: `chip${m.id === selected ? ' on' : ''}`, onclick: () => { selected = m.id; render(); } },
        `${m.status === 'running' ? '🔴 ' : ''}${m.topic.slice(0, 40)} · ${timeAgo(m.startedAt)}`)));
    const msgs = selected ? state.messages.filter((x) => x.channel === `meeting:${selected}`) : [];
    transcript.replaceChildren(...(msgs.length ? msgs.map((m) => h('div', { class: `msg from-${m.from === 'human' ? 'me' : 'them'}` }, h('b', {}, (m.from === 'human' ? 'Topic' : agentName(m.from)) + ': '), m.text)) : [h('div', { class: 'muted' }, 'No meeting yet. Start one above: agents walk to the table and take turns (each turn is a comment on a meeting issue in the project repo); the lead then proposes tasks into the backlog.')]));
    transcript.scrollTop = transcript.scrollHeight;
  };
  render();
  const unsub = subscribe((ev) => {
    if (ev.type === 'meeting' || (ev.type === 'message' && ev.message.channel.startsWith('meeting:'))) render();
  });
  const form = h('form', {
    class: 'meeting-form',
    onsubmit: (e: Event) => {
      e.preventDefault();
      if (!topic.value.trim()) return;
      api<{ id: string }>('POST', '/api/meetings', { topic: topic.value.trim(), projectId: proj.value || undefined, rounds: Number(rounds.value) })
        .then((m) => { selected = m.id; topic.value = ''; render(); })
        .catch((err) => toast(err.message, true));
    },
  }, topic, h('div', { class: 'row' }, proj, rounds, h('button', { class: 'btn primary' }, '📣 Call meeting'),
    h('button', { class: 'btn danger', type: 'button', onclick: () => api('POST', '/api/meetings/stop').catch((e) => toast(e.message, true)) }, 'End')));
  openModal('💬 Meeting room', h('div', {}, form, list, transcript), { wide: true, onClose: () => unsub() });
}
