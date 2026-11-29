---
name: agent-audit
description: Audit the agent team for overlap, missing skills, over-broad tools and weak descriptions. Use periodically or when delegation goes to the wrong agent.
---

# Agent audit
For each `.claude/agents/*.md`:
- Frontmatter parses; `name` unique; `description` says *when*.
- Every `skills:` entry exists in `.claude/skills/`.
- Tools are least-privilege (reviewers read-only; only ui-designer has Artifact).
- Responsibilities don't overlap another agent's files.
Then: orchestrator allowlist == roster; ROSTER.md and SKILLS.md match disk. Report a table of findings + proposed edits.
