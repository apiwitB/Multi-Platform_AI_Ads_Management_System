# ADR-0005: Split platform readers from writers; only the execute job can write

**Status:** Accepted, 7 Dec 2569

## Context
Iron rule #2 says there is a single place that can change ads. In n8n this was a "single write node" per platform, enforced by agreement only.

## Decision
- `@ads/clients` can only read and dry-run (validateOnly / validate_only).
- `@ads/execute` holds the `PlatformWriter`s and is the only package that can send a mutate.
- Only `apps/worker/src/jobs/execute/**` may import `@ads/execute`. This is enforced by ESLint `no-restricted-imports`, dependency-cruiser in CI, and CODEOWNERS.
- Every mutation must pass `policy.assertAllowed()`, an allow-list of resources and operations per platform that never permits remove/DELETE.

## Consequences
- AI and the api can't call a mutate even by mistake.
- Adding a new change type means editing writer + policy + compare, all of which review and tests cover.
