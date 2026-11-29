---
name: create-skill
description: Create a new skill folder with SKILL.md (frontmatter + instructions + optional scripts/references). Use when an agent needs reusable know-how.
---

# Create a skill
Folder: `.claude/skills/<kebab-name>/SKILL.md` (+ optional `references/`, `scripts/`).
```yaml
---
name: <kebab-name>
description: <what it does and when to use it — this is what triggers it>
# optional: allowed-tools, disable-model-invocation, user-invocable, context: fork, agent, model, paths
---
# Title
Steps, checklists, code patterns, pitfalls. Keep under ~500 lines; push detail into references/.
```
Then add it to the `skills:` list of each agent that should preload it, and to `docs/agents/SKILLS.md`.
Docs: https://code.claude.com/docs/en/skills
