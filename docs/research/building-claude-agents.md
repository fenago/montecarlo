# Turning the experts into Claude agents — what it takes

Owner: research-librarian · Last checked: 2026-11-29 (against code.claude.com docs)

## Building blocks
**Subagents** — Markdown files with YAML frontmatter in `.claude/agents/` (project) or `~/.claude/agents/` (user). Required: `name`, `description` (routing reads this to decide when to delegate). Useful optional fields: `tools` / `disallowedTools` (least privilege), `model` (`opus`, `sonnet`, `haiku`, full id, or `inherit`), `skills` (skills preloaded into the agent's context at startup), `permissionMode`, `maxTurns`, `mcpServers`, `hooks`, `memory` (`user|project|local`), `background`, `effort`, `isolation: worktree`, `color`, `initialPrompt`. Unknown keys are silently ignored, so typos fail quietly.

**Skills** — a folder `.claude/skills/<name>/SKILL.md` with frontmatter (`name`, `description`, optional `allowed-tools`, `disable-model-invocation`, `user-invocable`, `context: fork`, `agent`, `model`, `paths`, …) plus instructions and optional scripts/references. Claude loads a skill when its description matches the task; a subagent's `skills:` list preloads full skill content.

**Orchestrator pattern** — run the orchestrator as the *main thread*: `claude --agent orchestrator`, or `"agent": "orchestrator"` in `.claude/settings.json` (this repo does). Its prompt replaces the default system prompt and its `tools` apply. `Agent(architect, ux-designer, …)` in `tools` is an allowlist of spawnable subagents — honoured only when running as the main thread. Subagents can spawn subagents up to 3 levels deep by default (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`); remove `Agent` from a specialist's tools to prevent that (we do).

**Hot reload** — Claude Code watches `.claude/agents/`; new or edited files are used on the next delegation, *except* when the directory didn't exist at session start (restart once).

## Same team in the Claude Agent SDK
Pass `agents: { name: AgentDefinition{ description, prompt, tools, model, skills, … } }` to `query()` and include `"Agent"` in `allowedTools` for the orchestrator. Limits: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (default 20), `maxBudgetUsd`. This lets the same roster run headless in CI or as a service later.

## Design rules we applied
1. Every agent has ≥ 2 skills; every skill exists (checked by `agent-audit`).
2. Least-privilege tools: only ui-designer can publish Claude Design artifacts; reviewers don't get deployment powers; no specialist can spawn agents.
3. One owner per file (see `docs/architecture/contract.md`) so parallel agents never collide.
4. Opus for judgement-heavy roles (orchestrator, architect, statistician, AI proposer, UX/UI); Sonnet for well-specified build roles.

## Sources
- Subagents — https://code.claude.com/docs/en/sub-agents
- Skills — https://code.claude.com/docs/en/skills
- Agent SDK subagents — https://code.claude.com/docs/en/agent-sdk/subagents
- Environment variables — https://code.claude.com/docs/en/env-vars
