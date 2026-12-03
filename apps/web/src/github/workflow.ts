import type { AgentConfig, ProjectConfig } from '@aihub/shared';
import { marker } from './model';

export const WORKFLOW_PATH = '.github/workflows/aihub-agents.yml';

/** System-prompt addition for a Claude agent (no double quotes: it goes inside a quoted CLI arg). */
export function agentBrief(a: AgentConfig, team: AgentConfig[]): string {
  const mates = team.filter((t) => t.id !== a.id).map((t) => `${t.name} (${t.role})`).join(', ');
  return [
    `You are ${a.name}, ${a.role} at AIHub, a small studio of AI developers building games together.`,
    `Teammates: ${mates}. A human producer approves plans and merges pull requests.`,
    a.roleBrief,
    `Begin every comment you write with ${marker(a.id)} on its own line, then **${a.name}:** and your message.`,
    'When asked to review, start your reply with a line VERDICT: APPROVE or VERDICT: CHANGES, then concise actionable notes.',
    'When asked to implement an issue, commit your work to the branch; AIHub opens the pull request. If you cannot do it, say BLOCKED and why.',
    'In meetings, discussion only: reply briefly and do not change code.',
    'When implementing, you may propose temporary helpers for separable parts of the work using the aihub-helpers block format described in the request; the producer approves them.',
    'If a request says you are acting as a named helper, take on that persona for the whole job and sign comments with the helper name as instructed.',
  ]
    .join(' ')
    .replace(/"/g, "'");
}

/** The workflow installed in each game repo: one job per Claude agent, each with its own subscription token. */
export function workflowYaml(project: Pick<ProjectConfig, 'baseBranch'>, agents: AgentConfig[]): string {
  const claude = agents.filter((a) => a.kind === 'claude');
  const jobs = claude.map((a) => {
    const t = a.trigger;
    return `  ${a.id}:
    # ${a.name} (${a.role}). Summon with "${t}" in an issue, PR comment or review.
    if: >-
      github.event.sender.type != 'Bot' && (
        (github.event_name == 'issues' && contains(github.event.issue.body, '${t}')) ||
        (github.event_name == 'issue_comment' && contains(github.event.comment.body, '${t}')) ||
        (github.event_name == 'pull_request_review_comment' && contains(github.event.comment.body, '${t}')) ||
        (github.event_name == 'pull_request_review' && contains(github.event.review.body, '${t}'))
      )
    runs-on: ubuntu-latest
    timeout-minutes: 60
    concurrency:
      group: aihub-${a.id}-\${{ github.event.issue.number || github.event.pull_request.number }}
    permissions:
      contents: write
      pull-requests: write
      issues: write
      id-token: write
      actions: read
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: \${{ secrets.${a.secretName} }}
          trigger_phrase: "${t}"
          base_branch: ${project.baseBranch}
          branch_prefix: ai/${a.id}/
          claude_args: |
            --max-turns 60
            --append-system-prompt "${agentBrief(a, agents)}"
`;
  });
  return `# Installed by AIHub — https://github.com/sugnauk/AIHub
# Each job is one Claude agent running on its own Claude subscription token
# (create with \`claude setup-token\`, store as the repo secret named below).
name: AIHub agents

on:
  issues:
    types: [opened]
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
  pull_request_review:
    types: [submitted]

jobs:
${jobs.join('\n')}`;
}
