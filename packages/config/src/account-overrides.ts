// Layer 3 of docs/design/10-config.md: per ad account overrides (ad_accounts.overrides).
import { z } from 'zod';

// Accepts "123-456-7890" or "1234567890"; stores digits only.
const googleCustomerId = z
  .string()
  .transform((v) => v.replace(/-/g, ''))
  .pipe(z.string().regex(/^\d{10}$/, 'Google customer id: 10 digits'));

export const AccountOverridesSchema = z.object({
  monthly_budget: z.number().min(0).default(0),
  ga4_property_id: z.string().regex(/^\d*$/).default(''),
  search_console_site: z.string().default(''),
  gtm_account_id: z.string().default(''),
  gtm_container_id: z.string().default(''),
  meta_currency_offset: z.number().int().positive().default(100),
  target_roas: z.number().min(0).optional(),
  meta_target_cpa: z.number().min(0).optional(),
  tiktok_target_cpa: z.number().min(0).optional(),
});

export type AccountOverrides = z.infer<typeof AccountOverridesSchema>;

/** Google accounts need a customer id; Meta/TikTok use external_id on the account row. */
export const GoogleAccountSchema = z.object({
  customer_id: googleCustomerId,
  login_customer_id: googleCustomerId.optional(),
});

/** Blocked live account from docs/design/11 (iron rule #9). Never touch it in demo. */
export const BLOCKED_GOOGLE_CUSTOMER_IDS = ['8969288097'] as const;
