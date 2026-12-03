import { describe, expect, it } from 'vitest';
import { parseCodexLine } from '../apps/server/src/agents/codexParse';

describe('codex JSONL parser', () => {
  it('parses the thread/item schema', () => {
    expect(parseCodexLine('{"type":"thread.started","thread_id":"t1"}')).toEqual([{ kind: 'session', id: 't1' }]);
    expect(parseCodexLine('{"type":"item.started","item":{"id":"i","type":"command_execution","command":"npm test"}}')).toEqual([{ kind: 'tool', tool: 'command', detail: 'npm test' }]);
    expect(parseCodexLine('{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"done"}}')).toEqual([{ kind: 'text', text: 'done' }]);
    expect(parseCodexLine('{"type":"item.started","item":{"type":"file_change","changes":[{"path":"a.ts"},{"path":"b.ts"}]}}')).toEqual([{ kind: 'tool', tool: 'file_change', detail: 'a.ts, b.ts' }]);
    expect(parseCodexLine('{"type":"turn.failed","error":{"message":"boom"}}')).toEqual([{ kind: 'error', text: 'boom' }]);
  });
  it('parses the legacy msg schema', () => {
    expect(parseCodexLine('{"id":"0","msg":{"type":"agent_message","message":"hi"}}')).toEqual([{ kind: 'text', text: 'hi' }]);
    expect(parseCodexLine('{"id":"0","msg":{"type":"exec_command_begin","command":["bash","-lc","ls"]}}')).toEqual([{ kind: 'tool', tool: 'command', detail: 'bash -lc ls' }]);
  });
  it('ignores junk', () => {
    expect(parseCodexLine('not json')).toEqual([]);
    expect(parseCodexLine('{"type":"unknown"}')).toEqual([]);
  });
});
