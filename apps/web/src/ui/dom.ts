type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export function timeAgo(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function toast(msg: string, error = false) {
  const el = h('div', { class: `toast${error ? ' error' : ''}`, title: 'Click to dismiss', onclick: () => el.remove() }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), error ? Math.max(6000, msg.length * 60) : 4000);
}

let current: { el: HTMLElement; onClose?: () => void } | null = null;
export function openModal(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void } = {}) {
  closeModal();
  const root = document.getElementById('modal-root')!;
  const el = h(
    'div',
    { class: 'modal-backdrop', onmousedown: (e: Event) => e.target === el && closeModal() },
    h('div', { class: `window${opts.wide ? ' wide' : ''}` },
      h('div', { class: 'window-title' }, h('span', {}, title), h('button', { class: 'x', onclick: closeModal, title: 'Close' }, '✕')),
      h('div', { class: 'window-body' }, body)),
  );
  root.append(el);
  current = { el, onClose: opts.onClose };
}
export function closeModal() {
  if (!current) return;
  current.el.remove();
  current.onClose?.();
  current = null;
}
if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => e.key === 'Escape' && closeModal());
