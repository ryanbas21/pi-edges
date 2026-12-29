---
"pi-edges": minor
---

Reorder tool registrations and rewrite tool descriptions for when/why framing, so the planning tools (find_edges, trace_effect, impact_analysis, check_boundaries) advertise before export_graph. Add find_edges promptSnippet and promptGuidelines so the model sees "call before editing TS/JS" as a system-prompt rule. Append design notes to every find_edges result so the model is told which functions are pure/core candidates, where existing edges live, and what to keep pure. Add mutationAdvice to post-edit tool_result warnings, a "Design next step" footer to trace_effect, and a "Suggested owners" footer to check_boundaries so enforcement points back to the design step. Register before_agent_start to inject a one-line "run find_edges before designing the change" nudge only when the prompt looks like TS/JS implementation work. Bundle an edges-first-design skill (skills/edges-first-design/SKILL.md) that documents the full workflow with a worked oidc-client example.
