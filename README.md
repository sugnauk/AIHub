# AIHub — a pixel-art office for your AI dev team

AIHub is a local dashboard that shows your AI developers working in an animated, isometric pixel-art office (built with Three.js). Two Claude accounts and a ChatGPT (Codex) account each get a desk and a role. They pick up tasks from a shared board, review each other's pull requests, and hold meetings at the conference table. You approve the plans and merge the PRs.

It starts out set up for **Booster Pack Army** (`sugnauk/BoosterPackArmy`) and **Rouletter** (`sugnauk/Rouletter`).

```
 ┌──────────── browser (Vite + Three.js) ────────────┐
 │  pixel office · task board · meetings · agent logs │
 └───────────────▲─────────────── WebSocket / REST ───┘
                 │
 ┌───────────────┴──── server (Node, 127.0.0.1 only) ─────────────────┐
 │ Hub scheduler ─ task board (JSON store) ─ meetings ─ review loop    │
 │   ├─ ClaudeAgent "Ada"   Agent SDK, CLAUDE_CONFIG_DIR=~/.aihub/claude-a │
 │   ├─ ClaudeAgent "Bruno" Agent SDK, CLAUDE_CONFIG_DIR=~/.aihub/claude-b │
 │   └─ CodexAgent  "Gus"   `codex exec --json` (ChatGPT login)        │
 │ Workspace: clone per repo + git worktree per task → push → gh PR   │
 └─────────────────────────────────────────────────────────────────────┘
```

## Quick start (mock mode, no accounts needed)

```bash
npm install
```

```bash
npm run dev:mock
```

Open http://127.0.0.1:5173. Three fake agents walk in, claim the sample tasks, type at their desks, review each other and wander off for coffee. Click the meeting table to call a meeting.

## Real setup (on your own computer)

You need **Node 20.11+**, **git**, and the **GitHub CLI**.

1. Log GitHub in, and let git use the same login for pushes:

   ```bash
   gh auth login
   ```

   ```bash
   gh auth setup-git
   ```

2. Log each Claude agent into **its own** Claude account. Each command opens Claude Code: type `/login`, sign in, then type `/exit`. Credentials are kept apart in `~/.aihub/claude-a` and `~/.aihub/claude-b`.

   ```bash
   npm run login:claude-a
   ```

   ```bash
   npm run login:claude-b
   ```

3. Install the Codex CLI and sign in with ChatGPT:

   ```bash
   npm i -g @openai/codex
   ```

   ```bash
   npm run login:codex
   ```

4. Start it:

   ```bash
   npm run dev
   ```

   Or, as a single process on http://127.0.0.1:8787:

   ```bash
   npm run build && npm start
   ```

If an agent can't start (for example, it isn't logged in), it appears greyed out in the sidebar with the reason, and the others keep working.

> Exported `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` values are removed from the agents' environment so they use your subscription logins. Check each provider's terms for automated use of a consumer plan.

## How the team works

| Agent | Account | Default role |
|---|---|---|
| **Ada** | Claude account A | Lead / architect: runs meetings, writes the summary and proposes tasks, reviews |
| **Bruno** | Claude account B | Engineer: implements and reviews |
| **Gus** | ChatGPT (Codex CLI) | Engineer and critical reviewer, with an eye on game design and balance |

Names, roles, looks, models and turn limits are all set in `aihub.config.json`.

**Task lifecycle**

```
backlog ──approve──▶ todo ──agent claims──▶ in_progress ──PR opened──▶ in_review
                                               ▲                         │
                                               └── changes_requested ◀───┤ reviewer agent
                                                                         ▼
                                    done ◀──you click Merge── ready_to_merge
```

- Tasks you add go straight to **To do**. Tasks proposed by agents (from meetings) land in **Backlog** and wait for you to approve them.
- An idle agent claims a task. The hub creates a **git worktree** on branch `ai/<agent>/<task>-<slug>`, based on the project's `develop` branch. The agent works and commits there.
- The hub, not the agent, pushes the branch and opens a PR into `develop`.
- A **different** agent reviews the diff. Its verdict is posted as a PR comment. If it asks for changes, the original author picks the task up again and continues the same session.
- When it's approved, you click **Merge** (squash merge). Promote `develop → main` yourself when you're happy.

**Recommended git workflow.** Stop committing straight to `main`. Each game repo gets a `develop` branch (AIHub creates it from your default branch the first time if it's missing). All AI work arrives as small PRs into `develop`. Your own manual work can keep going on `develop` or on feature branches too.

**Meetings.** Click the meeting table, or the 💬 button, and give a topic and a project. Every free agent walks to the table. They take turns for 1–3 rounds, can read the repo, and the conversation appears as speech bubbles. The lead then writes a summary and puts proposed tasks into the backlog.

**Direct messages.** Click an avatar to see its live activity log (tools, files, commands) and to chat with it. You can also pause it or stop its current job.

## Safety rails

- The server listens on `127.0.0.1` only.
- In work mode, Claude agents can only edit files inside their task worktree. Shell commands go through an allowlist in `apps/server/src/agents/policy.ts`: npm/npx/node/test tools, and git `add/commit/diff/status/log`. It blocks `git push`, `sudo`, `curl`, `npm publish` and command substitution.
- Codex runs with `--sandbox workspace-write` for work and `read-only` for reviews and meetings.
- Reviews, meetings and chat are read-only.
- Agents never push, never open PRs and never merge. Only the hub pushes, and only **you** merge.
- There's a daily turn budget per agent (`AIHUB_MAX_TURNS_PER_DAY`, default 400), a **Pause all** button, and pause/stop for each agent.
- Set `"dryRun": true` in `aihub.config.json` to keep everything local: no pushes, no PRs.

## Configuration

`aihub.config.json`:

- `projects[]`: `id`, `name`, `repo` (`owner/name`), `baseBranch` (the PR target, `develop`), `color`.
- `agents[]`: `id`, `name`, `kind` (`claude` | `codex` | `mock`), `role`, `roleBrief` (added to the agent's system prompt), `configDir`, `model`, `canImplement`, `canReview`, `isLead`, `maxTurns`, `look` (`skin`, `hair`, `shirt`, `pants`, `hairStyle`: `short|long|spiky|bun|bald`).
- `workspaceDir`: where clones and worktrees go (default `./workspaces`, gitignored).

Environment variables: `AIHUB_MOCK=1`, `AIHUB_PORT` (8787), `AIHUB_TICK_MS`, `AIHUB_MAX_TURNS_PER_DAY`, `AIHUB_MOCK_SPEED`, `AIHUB_CODEX_BIN`, `AIHUB_CONFIG`.

State (tasks, chat, meetings, session ids) is kept in `.aihub/state.json`.

## Project layout

```
apps/server/src
  agents/        Agent interface, ClaudeAgent (Agent SDK), CodexAgent (CLI), MockAgent, policy
  git/           Workspace: clone, worktrees, push, gh PR create/comment/merge
  orchestrator/  Hub (scheduler, work/review loop, meetings, DMs) and prompts
  store.ts       JSON-file store · index.ts  Express + WebSocket API
apps/web/src
  office/        Three.js pixel renderer, procedural sprites, furniture, layout, A* pathfinding
  ui/            top bar, sidebar, task board, agent and meeting windows
packages/shared  types shared by server and web
tests/           vitest unit tests
```

## Development

```bash
npm test
```

```bash
npm run typecheck
```

All art (avatars, furniture, posters) is drawn procedurally in code. The office is rendered at low resolution and scaled up with nearest-neighbour filtering for the pixel look. Scroll to change the pixel scale and drag to pan.
