# @ads/config

Zod schemas for 3 layers (`docs/design/10-config.md`):

1. `EnvSchema`: process env (secrets, URLs, KEK, `GLOBAL_KILL_SWITCH`). The process fails fast if it's invalid.
2. `OrgSettingsSchema`: per-org settings stored in the `settings` table (thresholds, allowed types, models, the kill switch).
3. `AccountOverridesSchema`: per ad account (customer_id, GA4 property, Meta currency offset, targets).

Default values come from `legacy/n8n/config-defaults.json`.
