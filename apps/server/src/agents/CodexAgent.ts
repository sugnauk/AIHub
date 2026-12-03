import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { Agent, clip, type RunRequest, type RunResult } from './Agent.ts';
import { parseCodexLine } from './codexParse.ts';
import { toolState } from './policy.ts';

/**
 * Runs the OpenAI Codex CLI (`codex exec --json`) logged in with a ChatGPT
 * account. Sandbox: workspace-write for work runs, read-only otherwise.
 */
export class CodexAgent extends Agent {
  private bin = process.env.AIHUB_CODEX_BIN ?? 'codex';

  async healthcheck(): Promise<string | null> {
    return new Promise((resolve) => {
      const p = spawn(this.bin, ['--version'], { stdio: 'ignore' });
      p.on('error', () => resolve('Codex CLI not found: `npm i -g @openai/codex` then `npm run login:codex`'));
      p.on('exit', (code) => resolve(code === 0 ? null : 'Codex CLI failed to start'));
    });
  }

  run(req: RunRequest, signal: AbortSignal): Promise<RunResult> {
    const sandbox = req.mode === 'work' ? 'workspace-write' : 'read-only';
    const prompt = `${req.system}\n\n${req.prompt}`;
    const common = ['--json', '--skip-git-repo-check', '--sandbox', sandbox];
    if (this.cfg.model) common.push('--model', this.cfg.model);
    // Each run starts a fresh Codex thread; rework prompts already include the reviewer's notes.
    const args = ['exec', ...common, '-C', req.cwd, prompt];

    const env = { ...process.env };
    delete env.OPENAI_API_KEY; // use the ChatGPT login, not an API key
    if (this.cfg.configDir) env.CODEX_HOME = this.cfg.configDir;

    this.hooks.state('thinking');
    return new Promise((resolve) => {
      let text = '';
      let turns = 0;
      let sessionId: string | undefined;
      let error: string | undefined;
      const child = spawn(this.bin, args, { cwd: req.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
      const onAbort = () => child.kill('SIGTERM');
      signal.addEventListener('abort', onAbort, { once: true });

      let stderr = '';
      child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-2000)));
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        for (const ev of parseCodexLine(line)) {
          switch (ev.kind) {
            case 'session':
              sessionId = ev.id;
              break;
            case 'text':
              text = ev.text;
              turns++;
              this.hooks.log('text', ev.text);
              this.hooks.state(req.mode === 'review' ? 'reviewing' : 'thinking', clip(ev.text, 80));
              break;
            case 'reasoning':
              this.hooks.state(req.mode === 'review' ? 'reviewing' : 'thinking', clip(ev.text, 80));
              break;
            case 'tool':
              turns++;
              this.hooks.log('tool', `${ev.tool} ${clip(ev.detail, 160)}`);
              this.hooks.state(toolState(ev.tool), `${ev.tool} ${clip(ev.detail, 60)}`);
              break;
            case 'error':
              error = ev.text;
              this.hooks.log('error', ev.text);
              break;
          }
        }
      });
      child.on('error', (e) => {
        error = e.message;
      });
      child.on('close', (code) => {
        signal.removeEventListener('abort', onAbort);
        if (code !== 0 && !error) error = `codex exited with ${code}: ${clip(stderr, 300)}`;
        if (error) this.hooks.log('error', error);
        else this.hooks.log('result', clip(text, 600));
        resolve({ ok: !error && code === 0, text, turns, sessionId, error });
      });
    });
  }
}
