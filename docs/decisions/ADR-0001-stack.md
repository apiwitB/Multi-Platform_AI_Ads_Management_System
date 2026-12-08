# ADR-0001: Stack: a pnpm/turbo monorepo with Next.js, NestJS (Fastify), BullMQ, Drizzle and Postgres

**Status:** Accepted, 7 Dec 2569. Updated 8 Dec 2569: the project is completely separate from n8n, so no further approval is needed.

## Context
The n8n workflow (v6, 208 nodes) was hard to test and review, had 3 nodes per AI call, and kept state in static data. The team has 2 people who already maintain SmartBoss.

## Decision
Use the same stack as SmartBoss: TypeScript, pnpm + turbo, Next.js 16 (web), NestJS on Fastify (api), BullMQ on Redis (worker), Drizzle + Postgres 17, the OpenAI SDK with Zod structured output, and vitest.

## Consequences
- **Good:** one team can maintain both systems, there are unit tests for the rules, and we use git review instead of the canvas.
- **Costs:** we must build the scheduler, retries and the history page that n8n gave us for free.
- **Not used:** LangGraph or another agent framework, because the flow runs in a fixed order.
