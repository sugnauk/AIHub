# AIHub — a pixel-art office for your AI dev team

AIHub is a dashboard that shows your AI developers working in an animated, isometric pixel-art office (built with Three.js, Habbo-style, all original art). Two Claude accounts and a ChatGPT (Codex) account each get a desk and a role. They pick up tasks from a shared board, review each other's pull requests, and hold meetings at the conference table. You approve the plans and merge the PRs.

**Everything runs in the cloud.** You don't need to install anything on your PC.

- The dashboard is a static page on **GitHub Pages**: https://sugnauk.github.io/AIHub/
- The agents run on **GitHub Actions** (Claude) and **Codex cloud** (ChatGPT).
- **GitHub itself is the database.** Tasks are issues, work arrives as PRs, and conversations are comments.

It starts out set up for **Booster Pack Army** (`sugnauk/BoosterPackArmy`) and **Rouletter** (`sugnauk/Rouletter`).

```
 ┌──────── GitHub Pages (your browser) ────────┐
 │ pixel office · task board · meetings · logs  │
 │ "autopilot": assigns, opens PRs, cross-review│
 └──────────────┬───────────────────────────────┘
                │ GitHub REST API (your fine-grained token)
 ┌──────────────▼────── each game repo ────────────────────────────┐
 │ issues (label "aihub")  ← tasks, meetings, office chat          │
 │ comment "/ada …"  → GitHub Action → Claude Code (account A)     │
 │ comment "/bruno …"→ GitHub Action → Claude Code (account B)     │
 │ comment "@codex …"→ Codex cloud (your ChatGPT account)          │
 │ branches ai/<agent>/issue-N-…  →  PR into develop  →  you merge │
 └─────────────────────────────────────────────────────────────────┘
```

## Try it

Open https://sugnauk.github.io/AIHub/ and click **Try the demo**. Three agents walk in, claim the sample tasks, type at their desks, review each other and wander off for coffee. Click the meeting table to call a meeting. The demo runs entirely in your browser and touches nothing on GitHub.

## Set up (about 15 minutes, all in the browser plus one command)

1. **Install the Claude GitHub App** on `BoosterPackArmy` and `Rouletter`: https://github.com/apps/claude

2. **Make a Claude token for each Claude account.** `claude setup-token` prints a long-lived token tied to the subscription you sign in with. Run it once while signed in to account A (that's Ada) and once for account B (Bruno). Any machine with Claude Code works, including a borrowed one.

   ```bash
   claude setup-token
   ```

   Keep both tokens handy for step 5. They are only ever stored as encrypted GitHub Actions secrets.

3. **Connect Codex** to GitHub at https://chatgpt.com/codex and give it access to both game repos. (You've already done this.)

4. **Create a fine-grained GitHub token** for the dashboard: https://github.com/settings/personal-access-tokens/new
   - Repository access: *Only select repositories* → `BoosterPackArmy` and `Rouletter`.
   - Permissions (read and write): **Issues, Pull requests, Contents, Actions, Secrets, Workflows**. Metadata is read-only and selected automatically.

5. **Open the dashboard**, paste the token and click **Connect**. The **⚙ Setup** panel opens. It:
   - saves each Claude token as a repo secret (`CLAUDE_TOKEN_ADA`, `CLAUDE_TOKEN_BRUNO`) in both repos,
   - creates a `develop` branch from your default branch if it's missing,
   - installs `.github/workflows/aihub-agents.yml` (the Claude agents' workflow) on your default branch,
   - creates the `aihub*` labels.

   Every row turns green when it's done. **Re-check** runs the checks again.

The token stays in your browser's local storage and is only sent to `api.github.com`. Click ⎋ to sign out and forget it.

## Lock screen

The whole dashboard is behind a password. Only a PBKDF2 hash of it is stored (`lockSalt` and `lockHash` in `aihub.config.json`), never the password itself.
- Once you unlock, it stays unlocked until you close the browser, or until you click 🔒.
- Your GitHub token is stored in the browser encrypted with a key derived from the password.

To change the password, run this from the repo (it prints a new hash for the same salt) and paste the result into `lockHash`:

```bash
node -e "const c=require('crypto'),s=require('./aihub.config.json').lockSalt;console.log(c.pbkdf2Sync(process.argv[1],Buffer.from(s,'hex'),310000,64,'sha256').subarray(0,32).toString('hex'))" "NEW PASSWORD"
```

After changing it, connect GitHub once more. To remove the lock, delete both fields.

The site is public, so the lock keeps strangers out of the dashboard but isn't a vault. The Claude tokens are never in the website: they live only as encrypted Actions secrets in the game repos.

## How the team works

| Agent | Account | Summoned by | Default role |
|---|---|---|---|
| **Ada** | Claude account A | `/ada` | Lead / architect: runs meetings, writes the summary and proposes tasks, reviews |
| **Bruno** | Claude account B | `/bruno` | Engineer: implements and reviews |
| **Gus** | ChatGPT (Codex cloud) | `@codex` | Engineer and critical reviewer, with an eye on game design and balance |

Names, roles, triggers and looks are set in `aihub.config.json`. After changing agents, re-run Setup so the workflow is updated.

**Task lifecycle**

```
backlog ──approve──▶ todo ──assigned──▶ in_progress ──PR opened──▶ in_review
                                           ▲                         │
                                           └── changes_requested ◀───┤ another agent reviews
                                                                     ▼
                                done ◀──you click Merge── ready_to_merge
```

- A task is a GitHub issue labelled `aihub`. Its status is a label: `aihub:backlog`, `aihub:in-progress`, `aihub:ready`, `aihub:changes`, `aihub:blocked`. Who's on it: `agent:<id>` and `reviewer:<id>`. You can work entirely from GitHub if you like; the board just reads the issues.
- Tasks you add go straight to **To do**. Tasks proposed in meetings land in **Backlog** and wait for your approval.
- The **autopilot** picks a free agent and comments on the issue (`/bruno please implement…`).
  - A Claude agent works in a GitHub Action and pushes to `ai/<agent>/issue-N-…`, then AIHub opens a PR into `develop`.
  - Codex opens its own PR, and AIHub retargets it to `develop`.
- A **different** agent then reviews the PR. A Claude reviewer ends with `VERDICT: APPROVE` or `VERDICT: CHANGES`; Codex uses `@codex review`. If changes are requested, the author is asked to fix them on the same branch.
- When it's approved, you click **Merge** (squash merge into `develop`). Promote `develop → main` yourself when you're happy.

**Recommended git workflow.** Stop committing straight to `main`. All AI work arrives as small PRs into `develop`, and you merge `develop` into `main` when a batch is tested. Your own manual work can go on `develop` or on feature branches.

**Meetings.** Click the meeting table, or the 💬 button, and give a topic and a project. AIHub opens a meeting issue, and each agent replies in turn for 1–3 rounds; the replies appear as speech bubbles. The lead then writes a summary, and its proposed tasks become backlog issues.

**The grim reaper.** Each subscription has a rolling 5-hour usage window. AIHub estimates how much of it each agent has used, from its job time on GitHub. The reaper drifts in from the far corner towards whichever agent is closest to its limit. Near the limit it floats at their shoulder, beckoning, and it backs off when the window resets. Each sidebar card shows the estimate and the time until reset. Neither provider publishes usage, so it's only an estimate. Set `usageBudgetMinutes` per agent in `aihub.config.json` (default 120 active minutes per window) to match your plan. If an agent actually reports hitting its limit, it counts as 100%, and the autopilot stops giving it work until the reset.

**Helpers (temporary sub-agents).** While working on a task, an agent can ask for up to two helpers for separable parts of the job, such as tests, art, research or docs. The request appears under **Helpers** in the sidebar with **Approve** and **Decline**, and the agent shows 🙋.
- **Approve:** AIHub opens a helper task (label `aihub:helper`) that runs on the parent's own account under the helper's name.
  - A new character walks in, works at a spare desk, and leaves once its PR is up.
  - The PR is reviewed and merged like any other.
  - Helpers run alongside their parent, and their time counts toward the parent's 5-hour window.
  - `maxHelpers` in `aihub.config.json` sets how many can work at once per account (default 2).
- **Decline:** this is recorded on GitHub, so the request doesn't come back.

**Office chat.** Type in the sidebar to talk to the team. Name someone ("Ada, how's it going?" or "@bruno") and only they answer; say "everyone" or "team" and they all do; name nobody and the lead answers. Replies take a minute or two, because each one is a short GitHub Action job (or a Codex reply) on the "AIHub office chat" issue. Office chat is discussion only: agents don't change code from it.

If something fails because your GitHub token is missing a permission, AIHub says which one. **⚙ Setup** also checks that the token can create issues, which tasks, meetings and chat all need.

**Direct messages.** Click an avatar to see its activity (Action runs, comments) and send it a message. Messages go to the "AIHub office chat" issue. You can pause an agent or cancel its running job.

## Good to know

- **The autopilot only runs while the dashboard is open** in a browser tab. Agents keep working on jobs they've already started; nothing new is assigned until you come back. Use **Pause** to stop new assignments.
- Each Claude job uses that account's normal Claude Code usage limits. Each job is capped at 60 turns, and each agent works on one thing at a time.
- Codex cloud behaviour (when it opens a PR, how it reports back) is controlled by OpenAI. If Gus finishes without a PR, the task is marked **blocked**. Check the issue, then click **Retry** or **Assign to…** someone else.
- The custom triggers `/ada` and `/bruno` keep the two Claude accounts apart. If the first job doesn't start, open the repo's **Actions** tab to see why.
- Agents can only push `ai/…` branches. Only **you** merge.
- Check each provider's terms for automated use of a consumer subscription.

## Development

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run typecheck
```

The repository's default branch is deployed to Pages by `.github/workflows/pages.yml`.

The version next to the logo is `major.minor` from `package.json` plus the deploy number (hover it to see the commit and deploy time). An open dashboard checks for a newer deploy every 3 minutes and shows a **reload** badge when one is out.

```
apps/web/src
  office/   Three.js pixel renderer, procedural sprites, furniture, layout, A* pathfinding
  github/   REST client, issue/PR model, request comments, workflow generator, Setup checks, backend + autopilot
  ui/       top bar, sidebar, task board, agent/meeting/connect/setup windows
  demo.ts   in-browser simulator for Demo mode
packages/shared  shared types and parsers
templates/aihub-agents.yml  the generated agent workflow, for reference
tests/    vitest (including an end-to-end run against a fake GitHub)
```

All art (avatars, furniture, posters, the reaper) is drawn procedurally in code. Open the dashboard with `#sprites` on the end of the address to see every frame. The office is rendered at low resolution and scaled up with nearest-neighbour filtering for the pixel look. Scroll to change the pixel scale and drag to pan.
