---
name: delegate-task
description: Write a self-contained brief for a specialist subagent. Use every time the orchestrator hands work to another agent.
---

# Delegation brief template
```
ROLE: You are the <agent>. Follow .claude/agents/<agent>.md and your preloaded skills.
GOAL: <one sentence, outcome-focused>
CONTEXT: <what exists, links to files/docs, decisions already made>
CONTRACT: src/engine/types.ts (do not change without the architect)
FILES YOU OWN: <paths>   FILES YOU MAY READ: <paths>
DONE WHEN: <observable criteria>
VERIFY WITH: <commands, e.g. npm run typecheck && npm test>
RETURN: summary of changes, commands run with results, open questions.
```
Keep scope narrow. Say what was ruled out. Never paste secrets.
