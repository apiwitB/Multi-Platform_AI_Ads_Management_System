// Enums from docs/design/01-data-model.md. Keep values in sync with the Postgres enums in @ads/db.

export const PLATFORMS = ['google', 'meta', 'tiktok'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const ENTITY_LEVELS = ['account', 'campaign', 'ad_group', 'keyword', 'search_term'] as const;
export type EntityLevel = (typeof ENTITY_LEVELS)[number];

export const PROPOSAL_STATUSES = [
  'draft',
  'pending',
  'approved',
  'executing',
  'applied',
  'failed',
  'stale',
  'rejected',
  'expired',
  'cancelled',
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_SOURCES = ['ai', 'guard', 'chat', 'undo'] as const;
export type ProposalSource = (typeof PROPOSAL_SOURCES)[number];

export const ACTOR_TYPES = ['system', 'auto', 'user', 'smartboss'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export const USER_ROLES = ['owner', 'admin', 'operator', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const AI_STAGES = ['analysis', 'optimization', 'manager', 'summary', 'chat'] as const;
export type AiStage = (typeof AI_STAGES)[number];

export const ERROR_CODES = [
  'KILL_SWITCH',
  'DEMO_LIVE_BLOCKED',
  'READ_FAILED',
  'STALE_VALUE',
  'POLICY_DENIED',
  'PLATFORM_REJECTED',
  'UNVERIFIED',
  'INTERRUPTED_BEFORE_SEND',
  'AUTH',
  'PERMISSION',
  'RATE_LIMIT',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const CANDIDATE_OUTCOMES = [
  'not_picked',
  'dropped_by_code',
  'manager_rejected',
  'manager_revise',
  'approved',
  'proposal',
] as const;
export type CandidateOutcome = (typeof CANDIDATE_OUTCOMES)[number];
