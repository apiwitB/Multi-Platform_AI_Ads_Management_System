// Layer 2 of docs/design/10-config.md: org settings stored in `settings` (scope=org).
// Defaults mirror legacy/n8n/config-defaults.json, except where the design changed them (noted inline).
import { z } from 'zod';
import { PLATFORMS } from '@ads/shared';

const pct = z.number().min(0).max(100);

export const OrgSettingsSchema = z.object({
  kill_switch: z.boolean().default(false),

  enable_google_ads: z.boolean().default(true),
  enable_meta: z.boolean().default(false),
  enable_tiktok: z.boolean().default(false),

  confidence_threshold: pct.default(80),
  max_budget_change_pct: z.number().min(1).max(30).default(30), // hard ceiling 30 also in code (iron rule #4)
  /** Empty = auto-apply off. Conflicts with TOR, see docs/design/14. */
  auto_apply_types: z.array(z.string()).default([]),
  proposal_ttl_hours: z.number().int().min(1).max(168).default(48),
  max_cards_per_day: z.number().int().min(0).default(20),

  min_days: z.number().int().min(0).default(7),
  min_conversions: z.number().min(0).default(15),
  supported_channel_types: z.array(z.string()).default(['SEARCH', 'PERFORMANCE_MAX', 'SHOPPING', 'DISPLAY']),

  kw_min_clicks: z.number().min(0).default(30),
  kw_min_cost: z.number().min(0).default(1000),
  st_min_clicks: z.number().min(0).default(30),
  st_min_cost: z.number().min(0).default(1000),
  brand_terms: z.array(z.string()).default(['ซีบรีซ', 'seabreeze']),
  negative_match_type: z.enum(['EXACT', 'PHRASE', 'BROAD']).default('EXACT'),
  max_negatives_per_proposal: z.number().int().min(0).default(10),
  kw_max_pauses_per_campaign: z.number().int().min(0).default(2),
  google_manager_max_revisions: z.number().int().min(0).max(3).default(1),

  cycle_days: z.number().int().min(1).max(30).default(7),
  meta_cycle_days: z.number().int().min(1).max(30).default(7),
  tiktok_cycle_days: z.number().int().min(1).max(30).default(7),
  target_roas: z.number().min(0).default(4),
  conversion_diff_max_pct: pct.default(30),
  session_ratio_min_pct: pct.default(70),

  enable_ga4: z.boolean().default(true),
  enable_search_console: z.boolean().default(true),
  enable_gtm: z.boolean().default(true),

  enable_budget_guard: z.boolean().default(true),
  guard_auto_apply: z.boolean().default(false),
  guard_fast_pct: z.number().min(0).default(50),
  /** Hours after this system changed a budget before the guard may propose another cut on it. */
  guard_cooldown_hours: z.number().int().min(0).max(168).default(24),

  meta_result_action_types: z
    .array(z.string())
    .default(['purchase', 'lead', 'onsite_conversion.messaging_conversation_started_7d']),
  meta_value_action_types: z.array(z.string()).default(['purchase']),
  meta_target_cpa: z.number().min(0).default(0),
  meta_min_results: z.number().min(0).default(10),
  meta_min_age_days: z.number().int().min(0).default(7),
  meta_pause_min_spend: z.number().min(0).default(1000),
  meta_budget_step_pct: z.number().min(0).max(30).default(20),
  meta_max_cards_per_run: z.number().int().min(0).default(5),
  meta_manager_max_revisions: z.number().int().min(0).max(3).default(1),
  meta_analysis_min_days: z.number().int().min(0).default(3),

  tiktok_result_metric: z.string().default('conversion'),
  /** Config value looks like a rate, not a value. Verify before use (docs/design/14). */
  tiktok_value_metric: z.string().default('total_complete_payment_rate'),
  tiktok_target_cpa: z.number().min(0).default(0),
  tiktok_min_results: z.number().min(0).default(10),
  tiktok_min_age_days: z.number().int().min(0).default(7),
  tiktok_learning_conversions: z.number().min(0).default(50),
  tiktok_pause_min_spend: z.number().min(0).default(1000),
  tiktok_budget_step_pct: z.number().min(0).max(30).default(20),
  tiktok_max_cards_per_run: z.number().int().min(0).default(5),
  tiktok_manager_max_revisions: z.number().int().min(0).max(3).default(1),
  tiktok_analysis_min_days: z.number().int().min(0).default(3),

  ai_models: z
    .object({
      analysis: z.string().default('gpt-6.1-sol'),
      optimization: z.string().default('gpt-6.1-sol'),
      manager: z.string().default('gpt-6-astra'),
      summary: z.string().default('gpt-6-luna'),
      chat: z.string().default('gpt-6-luna'),
    })
    .prefault({}),
  ai_daily_budget_usd: z.number().min(0).default(20),
});

export type OrgSettings = z.infer<typeof OrgSettingsSchema>;

/** Partial update from the API: only known keys, validated. */
export const OrgSettingsPatchSchema = OrgSettingsSchema.partial();

export const PLATFORM_ENABLE_KEY = {
  google: 'enable_google_ads',
  meta: 'enable_meta',
  tiktok: 'enable_tiktok',
} as const satisfies Record<(typeof PLATFORMS)[number], keyof OrgSettings>;
