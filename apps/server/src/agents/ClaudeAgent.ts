import fs from 'node:fs';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { Agent, clip, type RunRequest, type RunResult } from './Agent.ts';
import { isBashAllowed, isPathInside, toolState } from './policy.ts';

const READ_TOOLS = ['Read', 'Glob', 'Grep'];
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * Runs Claude Code through the Agent SDK. Each ClaudeAgent has its own
 * CLAUDE_CONFIG_DIR so two different Claude subscriptions can be used side by side.
 */
export class ClaudeAgent extends Agent {
  private env(): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'aihub/0.1' };
    // Make sure the subscription login is used, not an API key that happens to be exported.
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    if (this.cfg.configDir) env.CLAUDE_CONFIG_DIR = this.cfg.configDir;
    return env;
  }

  async healthcheck(): Promise<string | null> {
    const dir = this.cfg.configDir;
    if (dir && !fs.existsSync(dir)) return `Not logged in: run \`npm run login:${this.cfg.id}\``;
    return null;
  }

  async run(req: RunRequest, signal: AbortSignal): Promise<RunResult> {
    const abortController = new AbortController();
    signal.addEventListener('abort', () => abortController.abort(), { once: true });
    const writable = req.mode === 'work';
    let text = '';
    let turns = 0;
    let sessionId: string | undefined;

    this.hooks.state('thinking');
    try {
      const q = query({
        prompt: req.prompt,
        options: {
          cwd: req.cwd,
          env: this.env(),
          model: this.cfg.model,
          maxTurns: this.cfg.maxTurns ?? 60,
          resume: req.resume,
          abortController,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: req.system },
          // Edits inside cwd are auto-accepted in work mode; everything else goes through canUseTool.
          permissionMode: writable ? 'acceptEdits' : 'default',
          allowedTools: READ_TOOLS,
          disallowedTools: writable ? ['WebSearch', 'WebFetch'] : ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'WebSearch', 'WebFetch'],
          canUseTool: async (tool, input) => {
            if (EDIT_TOOLS.has(tool)) {
              const p = String(input.file_path ?? input.notebook_path ?? '');
              if (writable && p && isPathInside(req.cwd, p)) return { behavior: 'allow', updatedInput: input };
              return { behavior: 'deny', message: 'You may only edit files inside the task worktree.' };
            }
            if (tool === 'Bash') {
              if (!writable) return { behavior: 'deny', message: 'Read-only run: shell commands are disabled.' };
              const verdict = isBashAllowed(String(input.command ?? ''));
              if (verdict.ok) return { behavior: 'allow', updatedInput: input };
              this.hooks.log('system', `Blocked command: ${clip(String(input.command), 120)} (${verdict.reason})`);
              return { behavior: 'deny', message: `Blocked by AIHub policy: ${verdict.reason}` };
            }
            return { behavior: 'deny', message: `${tool} is not enabled in AIHub.` };
          },
        },
      });

      for await (const msg of q as AsyncIterable<SDKMessage>) {
        if (msg.type === 'system' && msg.subtype === 'init') {
          sessionId = msg.session_id;
        } else if (msg.type === 'assistant') {
          turns++;
          for (const block of msg.message.content) {
            if (block.type === 'text' && block.text.trim()) {
              text = block.text;
              this.hooks.log('text', block.text);
              this.hooks.state(req.mode === 'review' ? 'reviewing' : 'thinking', clip(block.text, 80));
            } else if (block.type === 'tool_use') {
              const input = block.input as Record<string, unknown>;
              const detail = String(input.file_path ?? input.command ?? input.pattern ?? '');
              this.hooks.log('tool', `${block.name} ${clip(detail, 160)}`);
              this.hooks.state(req.mode === 'review' && toolState(block.name) === 'reading' ? 'reviewing' : toolState(block.name), `${block.name} ${clip(detail, 60)}`);
            }
          }
        } else if (msg.type === 'result') {
          if (msg.subtype === 'success') {
            text = msg.result || text;
            this.hooks.log('result', clip(text, 600));
            return { ok: true, text, turns, sessionId };
          }
          const err = `Run ended: ${msg.subtype}`;
          this.hooks.log('error', err);
          return { ok: false, text, turns, sessionId, error: err };
        }
      }
      return { ok: !!text, text, turns, sessionId };
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      this.hooks.log('error', err);
      return { ok: false, text, turns, sessionId, error: err };
    }
  }
}
