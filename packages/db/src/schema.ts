// M1 subset of docs/design/01-data-model.md: tenant/auth, accounts+credentials, settings,
// proposals and their events, audit, webhook dedupe, outbox. Analytics tables come in M3.
import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  customType,
} from 'drizzle-orm/pg-core';
import {
  ACTOR_TYPES,
  PROPOSAL_SOURCES,
  PROPOSAL_STATUSES,
  PLATFORMS,
  USER_ROLES,
} from '@ads/shared';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const platformEnum = pgEnum('platform', PLATFORMS);
export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const proposalStatusEnum = pgEnum('proposal_status', PROPOSAL_STATUSES);
export const proposalSourceEnum = pgEnum('proposal_source', PROPOSAL_SOURCES);
export const actorTypeEnum = pgEnum('actor_type', ACTOR_TYPES);

const id = uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const orgId = (name = 'org_id') => uuid(name).notNull();
const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const orgs = pgTable('orgs', {
  id,
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  timezone: text('timezone').notNull().default('Asia/Bangkok'),
  status: text('status').notNull().default('active'),
  ...timestamps,
});

export const users = pgTable(
  'users',
  {
    id,
    orgId: orgId(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: userRoleEnum('role').notNull().default('viewer'),
    passwordHash: text('password_hash').notNull(),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('users_org_email_uq').on(t.orgId, t.email)],
);

export const sessions = pgTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    orgId: orgId(),
    userId: uuid('user_id').notNull().references(() => users.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const adAccounts = pgTable(
  'ad_accounts',
  {
    id,
    orgId: orgId(),
    platform: platformEnum('platform').notNull(),
    externalId: text('external_id').notNull(),
    name: text('name').notNull().default(''),
    currency: text('currency').notNull().default('THB'),
    timezone: text('timezone').notNull().default('Asia/Bangkok'),
    /** Demo mode may only write to accounts with is_test=true (iron rule #9). */
    isTest: boolean('is_test').notNull().default(true),
    enabled: boolean('enabled').notNull().default(true),
    overrides: jsonb('overrides').notNull().default(sql`'{}'::jsonb`),
    ...timestamps,
  },
  (t) => [uniqueIndex('ad_accounts_platform_ext_uq').on(t.platform, t.externalId)],
);

/** Encrypted secrets (AES-256-GCM, see crypto.ts). One row per org+platform. */
export const platformCredentials = pgTable(
  'platform_credentials',
  {
    id,
    orgId: orgId(),
    platform: platformEnum('platform').notNull(),
    kind: text('kind').notNull(),
    payloadEnc: bytea('payload_enc').notNull(),
    iv: bytea('iv').notNull(),
    tag: bytea('tag').notNull(),
    keyVersion: integer('key_version').notNull(),
    lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
    lastTestOk: boolean('last_test_ok'),
    lastError: text('last_error'),
    ...timestamps,
  },
  (t) => [uniqueIndex('platform_credentials_org_platform_uq').on(t.orgId, t.platform)],
);

export const smartbossConnections = pgTable('smartboss_connections', {
  orgId: uuid('org_id').primaryKey(),
  baseUrl: text('base_url').notNull(),
  groupId: text('group_id').notNull().default(''),
  secretEnc: bytea('secret_enc').notNull(),
  iv: bytea('iv').notNull(),
  tag: bytea('tag').notNull(),
  keyVersion: integer('key_version').notNull(),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  lastHeartbeatOk: boolean('last_heartbeat_ok'),
  ...timestamps,
});

/** Settings rows: scope='org' (ad_account_id null) or scope='account'. */
export const settings = pgTable(
  'settings',
  {
    id,
    orgId: orgId(),
    scope: text('scope').notNull(),
    adAccountId: uuid('ad_account_id').references(() => adAccounts.id),
    values: jsonb('values').notNull(),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    ...timestamps,
  },
  (t) => [
    // NULL ad_account_id (org scope) must still be unique: coalesce to the zero uuid.
    uniqueIndex('settings_scope_uq').on(
      t.orgId,
      t.scope,
      sql`coalesce(${t.adAccountId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
  ],
);

export const proposals = pgTable(
  'proposals',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    platform: platformEnum('platform').notNull(),
    runId: uuid('run_id'),
    source: proposalSourceEnum('source').notNull(),
    changeType: text('change_type').notNull(),
    entityLevel: text('entity_level').notNull(),
    entityExternalId: text('entity_external_id').notNull(),
    /** Platform ids needed to read/write the entity, e.g. {customerId, campaignId, adGroupId, criterionId}. */
    target: jsonb('target').notNull().default(sql`'{}'::jsonb`),
    /** Used with the partial unique index below: one open proposal per entity. */
    entityKey: text('entity_key').notNull(),
    dedupeKey: text('dedupe_key'),
    targetLabel: text('target_label').notNull().default(''),
    before: jsonb('before').notNull(),
    after: jsonb('after').notNull(),
    changePct: numeric('change_pct', { precision: 7, scale: 2 }),
    reason: text('reason').notNull().default(''),
    evidence: jsonb('evidence').notNull().default(sql`'[]'::jsonb`),
    confidence: integer('confidence'),
    managerReview: jsonb('manager_review'),
    status: proposalStatusEnum('status').notNull().default('draft'),
    isAuto: boolean('is_auto').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    decidedById: text('decided_by_id'),
    decidedByName: text('decided_by_name'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rejectReason: text('reject_reason'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    mutationSentAt: timestamp('mutation_sent_at', { withTimezone: true }),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    result: jsonb('result'),
    errorCode: text('error_code'),
    error: text('error'),
    smartbossCardId: text('smartboss_card_id'),
    undoOf: uuid('undo_of'),
    version: integer('version').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('proposals_open_entity_uq')
      .on(t.orgId, t.entityKey)
      .where(sql`status in ('draft','pending','approved','executing')`),
    uniqueIndex('proposals_dedupe_uq').on(t.orgId, t.dedupeKey).where(sql`dedupe_key is not null`),
    index('proposals_status_expiry_idx').on(t.orgId, t.status, t.expiresAt),
  ],
);

export const proposalEvents = pgTable(
  'proposal_events',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    orgId: orgId(),
    proposalId: uuid('proposal_id').notNull().references(() => proposals.id),
    fromStatus: proposalStatusEnum('from_status'),
    toStatus: proposalStatusEnum('to_status').notNull(),
    actorType: actorTypeEnum('actor_type').notNull(),
    actorId: text('actor_id'),
    actorName: text('actor_name'),
    note: text('note'),
    payload: jsonb('payload'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('proposal_events_proposal_idx').on(t.proposalId, t.at)],
);

/** Evidence for every platform call the execute job makes (docs/design/01 §7). URL has no token; request is redacted; response is capped at 64KB. */
export const platformCalls = pgTable(
  'platform_calls',
  {
    id,
    orgId: orgId(),
    proposalId: uuid('proposal_id').references(() => proposals.id),
    runId: uuid('run_id'),
    platform: platformEnum('platform').notNull(),
    /** read | validate | mutate | read_back | sync */
    step: text('step').notNull(),
    method: text('method').notNull(),
    url: text('url').notNull(),
    request: jsonb('request'),
    response: jsonb('response'),
    httpStatus: integer('http_status'),
    ok: boolean('ok').notNull(),
    errorCode: text('error_code'),
    durationMs: integer('duration_ms').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('platform_calls_org_at_idx').on(t.orgId, t.at), index('platform_calls_proposal_idx').on(t.proposalId)],
);

/** Campaign / ad-group structure synced from the platform (TikTok today), so entities with no spend still show. Replaced on each sync. */
export const adEntities = pgTable(
  'ad_entities',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    platform: platformEnum('platform').notNull(),
    /** campaign | ad_group */
    level: text('level').notNull(),
    externalId: text('external_id').notNull(),
    /** Campaign id for ad groups, null for campaigns. */
    parentExternalId: text('parent_external_id'),
    name: text('name').notNull(),
    status: text('status').notNull(),
    budget: numeric('budget', { precision: 14, scale: 2 }),
    budgetMode: text('budget_mode').notNull().default(''),
    isSmartPlus: boolean('is_smart_plus').notNull().default(false),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('ad_entities_uq').on(t.orgId, t.adAccountId, t.level, t.externalId)],
);

/** Append-only. Enforced by a trigger in the custom migration (rls_audit). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    orgId: orgId(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorType: actorTypeEnum('actor_type').notNull(),
    actorId: text('actor_id'),
    actorName: text('actor_name'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: text('ip'),
  },
  (t) => [index('audit_log_org_at_idx').on(t.orgId, t.at)],
);

export const webhookEvents = pgTable('webhook_events', {
  id: bigserial('id', { mode: 'bigint' }).primaryKey(),
  orgId: uuid('org_id'),
  source: text('source').notNull(),
  eventType: text('event_type'),
  dedupeKey: text('dedupe_key').notNull().unique(),
  signatureOk: boolean('signature_ok').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  payload: jsonb('payload'),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  outcome: text('outcome'),
});

export const outbox = pgTable(
  'outbox',
  {
    id,
    orgId: orgId(),
    kind: text('kind').notNull(),
    proposalId: uuid('proposal_id'),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [index('outbox_status_next_idx').on(t.status, t.nextAttemptAt)],
);


/** Campaign-level daily metrics synced from the platform (docs/design/01 §3). THB, major units. */
export const dailyMetrics = pgTable(
  'daily_metrics',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    platform: platformEnum('platform').notNull(),
    entityExternalId: text('entity_external_id').notNull(),
    entityLevel: text('entity_level').notNull().default('campaign'),
    parentExternalId: text('parent_external_id').notNull().default(''),
    entityName: text('entity_name').notNull().default(''),
    date: text('date').notNull(), // YYYY-MM-DD, Asia/Bangkok
    cost: numeric('cost', { precision: 14, scale: 2 }).notNull().default('0'),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    conversions: numeric('conversions', { precision: 14, scale: 2 }).notNull().default('0'),
    conversionsValue: numeric('conversions_value', { precision: 14, scale: 2 }).notNull().default('0'),
    budgetAmount: numeric('budget_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    budgetResource: text('budget_resource').notNull().default(''),
    budgetShared: boolean('budget_shared').notNull().default(false),
    channelType: text('channel_type').notNull().default(''),
    status: text('status').notNull().default(''),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('daily_metrics_uq').on(t.orgId, t.adAccountId, t.entityExternalId, t.date)],
);

/**
 * Latest keyword performance per account and range (last 7 / 30 / 90 days), each range replaced as a whole on every sync.
 * Read-only insight data for the web; the rules still work from the in-memory sync rows.
 */
export const keywordStats = pgTable(
  'keyword_stats',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    platform: platformEnum('platform').notNull(),
    campaignId: text('campaign_id').notNull(),
    adGroupId: text('ad_group_id').notNull(),
    adGroupName: text('ad_group_name').notNull().default(''),
    criterionId: text('criterion_id').notNull(),
    text: text('text').notNull(),
    matchType: text('match_type').notNull().default(''),
    status: text('status').notNull().default(''),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    cost: numeric('cost', { precision: 14, scale: 2 }).notNull().default('0'),
    conversions: numeric('conversions', { precision: 14, scale: 2 }).notNull().default('0'),
    /** 7, 30 or 90: the window is the last range_days days up to window_to. */
    rangeDays: integer('range_days').notNull().default(7),
    windowFrom: text('window_from').notNull(),
    windowTo: text('window_to').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('keyword_stats_uq').on(t.orgId, t.adAccountId, t.rangeDays, t.adGroupId, t.criterionId)],
);

/** Latest search-term performance per account and range (summed per campaign + term), each range replaced on every sync. */
export const searchTermStats = pgTable(
  'search_term_stats',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    platform: platformEnum('platform').notNull(),
    campaignId: text('campaign_id').notNull(),
    term: text('term').notNull(),
    status: text('status').notNull().default(''),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
    cost: numeric('cost', { precision: 14, scale: 2 }).notNull().default('0'),
    conversions: numeric('conversions', { precision: 14, scale: 2 }).notNull().default('0'),
    rangeDays: integer('range_days').notNull().default(7),
    windowFrom: text('window_from').notNull(),
    windowTo: text('window_to').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('search_term_stats_uq').on(t.orgId, t.adAccountId, t.rangeDays, t.campaignId, t.term)],
);

export const analysisRuns = pgTable(
  'analysis_runs',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    platform: platformEnum('platform').notNull(),
    trigger: text('trigger').notNull(), // schedule | force | chat
    windowFrom: text('window_from').notNull(),
    windowTo: text('window_to').notNull(),
    status: text('status').notNull().default('running'), // running | completed | failed | skipped
    skipReason: text('skip_reason'),
    candidatesCount: integer('candidates_count').notNull().default(0),
    proposalsCreated: integer('proposals_created').notNull().default(0),
    picksRejected: integer('picks_rejected').notNull().default(0),
    error: text('error'),
    summary: text('summary'),
    findings: jsonb('findings'),
    picks: jsonb('picks'),
    protected: jsonb('protected'),
    /** Picks whose candidate_id was not in the list (no candidate row to carry the outcome). Null: run predates the feature. */
    droppedUnknown: jsonb('dropped_unknown'),
    aiCostUsd: numeric('ai_cost_usd', { precision: 12, scale: 6 }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('analysis_runs_account_idx').on(t.orgId, t.adAccountId, t.startedAt)],
);

export const candidates = pgTable(
  'candidates',
  {
    id,
    orgId: orgId(),
    runId: uuid('run_id').notNull().references(() => analysisRuns.id),
    candidateKey: text('candidate_key').notNull(),
    kind: text('kind').notNull(),
    numbers: jsonb('numbers').notNull(),
    why: text('why').notNull().default(''),
    /** One of CANDIDATE_OUTCOMES (@ads/shared). Plain text so a new value needs no enum migration. */
    outcome: text('outcome').notNull().default('not_picked'),
    outcomeReason: text('outcome_reason'),
    aiReason: text('ai_reason'),
    aiConfidence: integer('ai_confidence'),
    managerVerdict: text('manager_verdict'),
    managerConfidence: integer('manager_confidence'),
    managerWhy: text('manager_why'),
    /** No FK on purpose: proposals may be created later or pruned. */
    proposalId: uuid('proposal_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('candidates_run_idx').on(t.runId), index('candidates_proposal_idx').on(t.proposalId)],
);

/** Every AI call: model, token use, and whether the schema held. Cost per day comes from here later. */
export const aiCalls = pgTable(
  'ai_calls',
  {
    id,
    orgId: orgId(),
    runId: uuid('run_id'),
    stage: text('stage').notNull(),
    model: text('model').notNull(),
    promptHash: text('prompt_hash').notNull(),
    attempts: integer('attempts').notNull().default(1),
    schemaOk: boolean('schema_ok').notNull(),
    error: text('error'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
    /** Raw AI answer (parsed JSON), kept for the decision trace. */
    output: jsonb('output'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_calls_run_idx').on(t.runId)],
);

/** One chat alert per account, Bangkok day and kind (docs/design/01). */
export const guardAlerts = pgTable(
  'guard_alerts',
  {
    id,
    orgId: orgId(),
    adAccountId: uuid('ad_account_id').notNull().references(() => adAccounts.id),
    date: text('date').notNull(), // YYYY-MM-DD, Asia/Bangkok
    kind: text('kind').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('guard_alerts_uq').on(t.adAccountId, t.date, t.kind)],
);

/** Day 7/14 result of an applied proposal (docs/design/01). One row per proposal and day. */
export const measurements = pgTable(
  'measurements',
  {
    id,
    orgId: orgId(),
    proposalId: uuid('proposal_id').notNull().references(() => proposals.id),
    dayOffset: integer('day_offset').notNull(), // 7 | 14
    metric: text('metric').notNull(), // roas | cpa
    baseline: jsonb('baseline').notNull(),
    after: jsonb('after').notNull(),
    delta: jsonb('delta').notNull(),
    verdict: text('verdict').notNull(), // improved | neutral | worse | insufficient
    measuredAt: timestamp('measured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('measurements_uq').on(t.proposalId, t.dayOffset)],
);

export const schema = {
  orgs,
  users,
  sessions,
  adAccounts,
  platformCredentials,
  smartbossConnections,
  settings,
  proposals,
  proposalEvents,
  auditLog,
  webhookEvents,
  outbox,
  dailyMetrics,
  analysisRuns,
  candidates,
  aiCalls,
  guardAlerts,
  measurements,
};

export type Proposal = typeof proposals.$inferSelect;
export type NewProposal = typeof proposals.$inferInsert;
export type ProposalEvent = typeof proposalEvents.$inferInsert;
export type AuditEntry = typeof auditLog.$inferInsert;
