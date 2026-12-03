import type { Task, TaskStatus } from '@aihub/shared';
import { api, agentName, state, subscribe } from '../state';
import { closeModal, h, openModal, timeAgo, toast } from './dom';

const COLUMNS: { status: TaskStatus; label: string; hint: string }[] = [
  { status: 'backlog', label: 'Backlog', hint: 'Proposed — approve to start' },
  { status: 'todo', label: 'To do', hint: 'Autopilot assigns these' },
  { status: 'in_progress', label: 'In progress', hint: '' },
  { status: 'in_review', label: 'In review', hint: '' },
  { status: 'changes_requested', label: 'Changes', hint: '' },
  { status: 'ready_to_merge', label: 'Ready to merge', hint: 'Your call' },
  { status: 'done', label: 'Done', hint: '' },
];

const run = (p: Promise<unknown>) => p.catch((e) => toast(e.message, true));

function card(t: Task): HTMLElement {
  const project = state.config?.projects.find((p) => p.id === t.projectId);
  const actions: HTMLElement[] = [];
  const move = (status: TaskStatus, label: string, cls = '') =>
    actions.push(h('button', { class: `btn small ${cls}`, onclick: () => run(api('PATCH', `/api/tasks/${encodeURIComponent(t.id)}`, { status })) }, label));
  if (t.status === 'backlog') move('todo', 'Approve', 'primary');
  if (t.status === 'todo') move('backlog', 'Hold');
  if (t.status === 'ready_to_merge') {
    actions.push(h('button', { class: 'btn small primary', onclick: () => confirm(`Squash-merge "${t.title}" into ${project?.baseBranch ?? 'develop'}?`) && run(api('POST', `/api/tasks/${encodeURIComponent(t.id)}/merge`).then(() => toast('Merged!'))) }, 'Merge'));
    actions.push(h('button', {
      class: 'btn small',
      onclick: () => {
        const notes = prompt('What should be changed? (posted on the PR for the agent)');
        if (notes !== null) run(api('PATCH', `/api/tasks/${encodeURIComponent(t.id)}`, { status: 'changes_requested', notes }));
      },
    }, 'Request changes'));
  }
  if (t.status === 'todo' || t.status === 'backlog') {
    const sel = h('select', { class: 'small-select', onchange: () => sel.value && run(api('POST', `/api/tasks/${encodeURIComponent(t.id)}/assign`, { agentId: sel.value })) },
      h('option', { value: '' }, 'Assign to…'),
      (state.config?.agents ?? []).filter((a) => a.canImplement).map((a) => h('option', { value: a.id }, a.name)));
    actions.push(sel);
  }
  if (t.reviewNotes?.startsWith('Blocked')) {
    actions.push(h('button', { class: 'btn small', onclick: () => run(api('POST', `/api/tasks/${encodeURIComponent(t.id)}/retry`)) }, 'Retry'));
  }
  if (t.status === 'in_review') move('ready_to_merge', 'Approve');
  if (t.status === 'done' || t.status === 'backlog' || t.status === 'todo') {
    actions.push(h('button', { class: 'btn small danger', onclick: () => confirm(`Delete "${t.title}"?`) && run(api('DELETE', `/api/tasks/${encodeURIComponent(t.id)}`)) }, 'Delete'));
  }
  const pr = t.prUrl
    ? t.prUrl.startsWith('http')
      ? h('a', { href: t.prUrl, target: '_blank', rel: 'noreferrer' }, `PR #${t.prNumber ?? ''} ↗`)
      : h('span', { class: 'muted' }, 'PR (demo)')
    : null;
  const issue = t.url ? h('a', { href: t.url, target: '_blank', rel: 'noreferrer' }, `#${t.number} ↗`) : null;
  return h(
    'div',
    { class: 'card', style: `--proj:${project?.color ?? '#888'}` },
    h('div', { class: 'card-proj' }, project?.name ?? t.projectId),
    h('div', { class: 'card-title' }, t.title),
    t.spec ? h('div', { class: 'card-spec' }, t.spec.length > 160 ? t.spec.slice(0, 159) + '…' : t.spec) : null,
    h('div', { class: 'card-meta' },
      t.assignee ? h('span', {}, t.helper ? `🧑‍🔧 ${t.helper.name}, ${agentName(t.assignee)}'s helper` : `👷 ${agentName(t.assignee)}`) : null,
      t.reviewer ? h('span', {}, `🔍 ${agentName(t.reviewer)}`) : null,
      issue,
      pr,
      h('span', { class: 'muted' }, timeAgo(t.updatedAt))),
    t.reviewNotes && (t.status === 'changes_requested' || t.status === 'ready_to_merge' || t.reviewNotes.startsWith('Blocked'))
      ? h('details', {}, h('summary', {}, 'Review notes'), h('pre', {}, t.reviewNotes))
      : null,
    actions.length ? h('div', { class: 'card-actions' }, actions) : null,
  );
}

function newTaskForm(defaultProject?: string): HTMLElement {
  const projects = state.config?.projects ?? [];
  const sel = h('select', {}, projects.map((p) => h('option', { value: p.id, selected: p.id === defaultProject }, p.name)));
  const title = h('input', { placeholder: 'Task title, e.g. "Add card shuffle animation"' });
  const spec = h('textarea', { rows: 3, placeholder: 'Details / acceptance criteria (optional)' });
  const form = h('form', {
    class: 'new-task',
    onsubmit: (e: Event) => {
      e.preventDefault();
      if (!title.value.trim()) return;
      run(api('POST', '/api/tasks', { projectId: sel.value, title: title.value.trim(), spec: spec.value.trim() }).then(() => {
        title.value = '';
        spec.value = '';
      }));
    },
  }, sel, title, spec, h('button', { class: 'btn primary', type: 'submit' }, '+ Add task'));
  return form;
}

export function openBoard(projectId?: string) {
  if (projectId !== undefined) state.projectFilter = projectId;
  const grid = h('div', { class: 'kanban' });
  const render = () => {
    const tasks = [...state.tasks.values()].filter((t) => !state.projectFilter || t.projectId === state.projectFilter).sort((a, b) => b.updatedAt - a.updatedAt);
    grid.replaceChildren(
      ...COLUMNS.map((c) => {
        const list = tasks.filter((t) => t.status === c.status);
        return h('div', { class: `col col-${c.status}` },
          h('div', { class: 'col-head' }, h('span', {}, c.label), h('span', { class: 'count' }, String(list.length))),
          c.hint ? h('div', { class: 'col-hint' }, c.hint) : null,
          h('div', { class: 'col-body' }, list.map(card)));
      }),
    );
  };
  render();
  const unsub = subscribe((ev) => {
    if (ev.type === 'task' || ev.type === 'task_deleted' || ev.type === 'snapshot' || ev.type === 'filter') render();
  });
  const filter = h('div', { class: 'chips' },
    h('button', { class: `chip${!state.projectFilter ? ' on' : ''}`, onclick: () => { closeModal(); openBoard(''); } }, 'All projects'),
    (state.config?.projects ?? []).map((p) =>
      h('button', { class: `chip${state.projectFilter === p.id ? ' on' : ''}`, style: `--proj:${p.color}`, onclick: () => { closeModal(); openBoard(p.id); } }, p.name)));
  openModal('📋 Task board', h('div', {}, filter, newTaskForm(state.projectFilter || undefined), grid), { wide: true, onClose: () => unsub() });
}
