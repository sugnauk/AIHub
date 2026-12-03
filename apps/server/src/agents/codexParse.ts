/**
 * Parser for `codex exec --json` JSONL output. Codex has changed its event
 * schema over time, so this is deliberately tolerant: it understands the
 * thread/turn/item schema and falls back to the older {msg:{type}} schema.
 */
export type CodexEvent =
  | { kind: 'session'; id: string }
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string }
  | { kind: 'tool'; tool: string; detail: string }
  | { kind: 'turn_done' }
  | { kind: 'error'; text: string };

export function parseCodexLine(line: string): CodexEvent[] {
  line = line.trim();
  if (!line.startsWith('{')) return [];
  let ev: any;
  try {
    ev = JSON.parse(line);
  } catch {
    return [];
  }
  const type: string = ev.type ?? ev.msg?.type ?? '';
  switch (type) {
    case 'thread.started':
      return ev.thread_id ? [{ kind: 'session', id: ev.thread_id }] : [];
    case 'session_configured':
      return ev.msg?.session_id ? [{ kind: 'session', id: ev.msg.session_id }] : [];
    case 'turn.completed':
    case 'task_complete':
      return [{ kind: 'turn_done' }];
    case 'turn.failed':
      return [{ kind: 'error', text: ev.error?.message ?? 'turn failed' }];
    case 'error':
      return [{ kind: 'error', text: ev.message ?? ev.msg?.message ?? 'error' }];
    case 'agent_message':
      return [{ kind: 'text', text: ev.msg?.message ?? '' }];
    case 'agent_reasoning':
      return [{ kind: 'reasoning', text: ev.msg?.text ?? '' }];
    case 'exec_command_begin':
      return [{ kind: 'tool', tool: 'command', detail: [].concat(ev.msg?.command ?? []).join(' ') }];
    case 'patch_apply_begin':
      return [{ kind: 'tool', tool: 'file_change', detail: Object.keys(ev.msg?.changes ?? {}).join(', ') }];
    case 'item.started':
    case 'item.updated':
    case 'item.completed': {
      const item = ev.item ?? {};
      const itype: string = item.type ?? item.item_type ?? '';
      if (itype === 'agent_message' || itype === 'assistant_message') {
        return type === 'item.completed' && item.text ? [{ kind: 'text', text: item.text }] : [];
      }
      if (itype === 'reasoning') return type === 'item.completed' && item.text ? [{ kind: 'reasoning', text: item.text }] : [];
      if (type !== 'item.started') return [];
      if (itype === 'command_execution') return [{ kind: 'tool', tool: 'command', detail: String(item.command ?? '') }];
      if (itype === 'file_change') {
        const files = (item.changes ?? []).map((c: any) => c.path).join(', ');
        return [{ kind: 'tool', tool: 'file_change', detail: files }];
      }
      if (itype === 'mcp_tool_call') return [{ kind: 'tool', tool: String(item.tool ?? 'mcp'), detail: String(item.server ?? '') }];
      if (itype === 'web_search') return [{ kind: 'tool', tool: 'web_search', detail: String(item.query ?? '') }];
      return [];
    }
    default:
      return [];
  }
}
