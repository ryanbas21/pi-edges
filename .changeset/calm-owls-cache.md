---
"pi-edges": patch
---

Stop appending a nudge to the system prompt on turns that look like implementation work, which changed the prompt between turns and likely defeated prompt caching. The same guidance is already in `find_edges`' static prompt guidelines.
