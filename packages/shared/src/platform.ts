// Interfaces from docs/design/04-platform-adapters.md §1.
// Implementations live in @ads/clients (read) and @ads/execute (write). Shared only defines the contract.

import type { ErrorCode, Platform } from './enums.js';

export type Result<T, E = PlatformError> = { ok: true; value: T } | { ok: false; error: E };

export class PlatformError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly platform: Platform,
    readonly status: number | null,
    readonly detail: string,
    readonly retriable: boolean,
  ) {
    super(`[${platform}] ${code}: ${detail}`);
    this.name = 'PlatformError';
  }
}

export interface AccountRef {
  platform: Platform;
  externalId: string;
  currency: string;
  timezone: string;
}

export interface DateRange {
  from: string; // YYYY-MM-DD, Asia/Bangkok
  to: string;
}

/** Target of a proposal, as stored in proposals.entity_* columns. */
export interface ProposalTarget {
  platform: Platform;
  entityLevel: 'campaign' | 'ad_group' | 'keyword' | 'account';
  campaignExternalId: string;
  adGroupExternalId?: string;
  entityExternalId: string;
}

/** Live state read from a platform. Values are in major units. */
export interface LiveState {
  exists: boolean;
  status?: string;
  amount?: number;
  bidAmount?: number;
  raw?: unknown;
}

export interface PlatformReader {
  readonly platform: Platform;
  readCurrent(target: ProposalTarget): Promise<Result<LiveState>>;
  testConnection(account: AccountRef): Promise<Result<{ ok: true }>>;
}

/** A built mutation, not yet sent. Discriminated per platform so policy can check it. */
export type Mutation =
  | { platform: 'google'; collection: string; operations: unknown[] }
  | { platform: 'meta'; objectId: string; body: Record<string, unknown> }
  | { platform: 'tiktok'; path: string; body: Record<string, unknown> };

export interface PlatformWriter {
  readonly platform: Platform;
  buildMutation(target: ProposalTarget, live: LiveState, after: Record<string, unknown>): Mutation;
  apply(mutation: Mutation): Promise<Result<unknown>>;
  readBack(target: ProposalTarget): Promise<Result<LiveState>>;
}
