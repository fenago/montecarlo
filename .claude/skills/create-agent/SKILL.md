---
name: create-agent
description: Create a new Claude Code subagent file in .claude/agents with correct frontmatter, least-privilege tools and preloaded skills. Use when the team needs a new specialist.
---

# Create an agent
File: `.claude/agents/<kebab-name>.md`
```yaml
---
name: <kebab-name>            # unique, no ':'
description: <when to delegate to this agent — 1-2 sentences>
tools: Read, Grep, Glob       # least privilege; omit to inherit all
model: sonnet | opus | haiku | inherit
skills:                       # preloaded into context at startup
  - <skill-name>
color: blue                   # optional
---
<system prompt: role, responsibilities, files owned, rules, hand-off>
```
Other supported fields: `disallowedTools`, `permissionMode`, `maxTurns`, `mcpServers`, `hooks`, `memory` (user|project|local), `background`, `effort`, `isolation: worktree`, `initialPrompt`.
Checklist: description triggers routing · ≥2 skills that exist · tools minimal · added to orchestrator `Agent(...)` allowlist · ROSTER.md updated.
Docs: https://code.claude.com/docs/en/sub-agents
