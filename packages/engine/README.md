# @ads/engine: the system's "thinking"

```
src/rules/    pure functions: KPI, findings, candidates, proposal validation (no I/O)
src/ai/       runStage() + prompts/{platform}/{stage}.md + Zod schemas
src/policy/   assertAllowed(): ceilings, no remove, last ad group, learning, recent changes
```

**Rules**
- **AI never sets numbers.** It picks a `candidate_id` and writes the reason. Every number comes from `rules/`.
- If an AI output fails its schema, retry once, then drop it and log it. Never guess.
- `rules/` must not import db, clients or execute (dependency-cruiser enforces this).

Port sources: `legacy/n8n/code/*.js`, `legacy/n8n/prompts/*.md`, `legacy/n8n/schemas/*.json`
