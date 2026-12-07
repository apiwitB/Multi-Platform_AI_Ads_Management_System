# @ads/execute: the single place that can change ads (iron rule #2)

A `PlatformWriter` per platform (`google`, `meta`, `tiktok`) implementing `buildMutation`, `apply` and `readBack`.

**Who may import it:** only `apps/worker/src/jobs/execute/**`. ESLint `no-restricted-imports` and dependency-cruiser in CI both enforce this.

**Every mutation must**
1. Pass `policy.assertAllowed()` (resource whitelist, no `remove`/DELETE, ±30% (Meta/TikTok 20%), no billing, conversion or access changes).
2. Be recorded in `platform_calls` before and after the call.
3. Never be retried automatically. Use `readBack` to settle the outcome.

Reference logic: `legacy/n8n/code/*check-current-value.js`, `*result-*.js`
