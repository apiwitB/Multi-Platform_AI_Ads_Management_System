export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload && typeof payload === 'object' && 'message' in payload
      ? String((payload as { message: unknown }).message)
      : `คำขอไม่สำเร็จ (${response.status})`;
    throw new ApiError(detail, response.status);
  }
  return payload as T;
}

export function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const entry = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry?.slice(name.length + 1);
}

export interface User {
  id: string;
  org_id: string;
  email: string;
  name: string;
  role: 'viewer' | 'operator' | 'admin' | 'owner';
}

export interface PageResult<T> {
  items: T[];
  next_cursor: string | null;
}

export interface Proposal {
  id: string;
  platform: string;
  source: string;
  changeType: string;
  entityLevel: string;
  entityExternalId: string;
  targetLabel: string;
  before: unknown;
  after: unknown;
  changePct: string | number | null;
  reason: string;
  evidence: unknown[];
  confidence: number | null;
  managerReview: unknown;
  status: string;
  createdAt: string;
  expiresAt: string;
  events?: ProposalEvent[];
  measurements?: Measurement[];
  track_record?: TrGroup | null;
}

export interface MeasureKpi {
  spend: number;
  conversions: number;
  roas: number;
  cpa: number | null;
  daysWithData: number;
  from: string;
  to: string;
}

export interface Measurement {
  id: string;
  dayOffset: number;
  metric: 'roas' | 'cpa';
  verdict: 'improved' | 'neutral' | 'worse' | 'insufficient';
  baseline: MeasureKpi;
  after: MeasureKpi;
  delta: { spend: number | null; conversions: number | null; roas: number | null; cpa: number | null; confounded?: boolean };
  measuredAt: string;
}

export interface AppStatus {
  app_mode: 'demo' | 'production';
  kill_switch: { global: boolean; org: boolean };
}

export interface ProposalEvent {
  id: number | string;
  fromStatus: string | null;
  toStatus: string;
  actorType: string;
  actorName: string | null;
  note: string | null;
  at: string;
}

export interface AnalysisRun {
  id: string;
  adAccountId: string;
  platform: string;
  trigger: string;
  windowFrom: string;
  windowTo: string;
  status: string;
  skipReason: string | null;
  candidatesCount: number;
  proposalsCreated: number;
  picksRejected: number;
  error: string | null;
  summary: string | null;
  findings: unknown;
  aiCostUsd: string | number | null;
  startedAt: string;
  finishedAt: string | null;
  candidates?: TraceCandidate[];
  ai_calls?: Array<Record<string, unknown>>;
  funnel?: Funnel;
}

export interface TrGroup {
  total: number;
  statuses: Record<string, number>;
  applied: number;
  measured: number;
  improved: number;
  neutral: number;
  worse: number;
  insufficient: number;
  confounded: number;
  undone: number;
  improvedPct: number | null;
  worsePct: number | null;
}

export interface TrLatest {
  proposalId: string;
  targetLabel: string;
  platform: string;
  changeType: string;
  verdict: string;
  dayOffset: number;
  confounded: boolean;
  measuredAt: string;
}

export interface TrackRecord {
  totals: TrGroup;
  groups: Array<TrGroup & { platform: string; changeType: string }>;
  latest: TrLatest[];
  days: number;
  platform: string | null;
}

export interface Funnel {
  candidates: number;
  picked: number;
  droppedByCode: number;
  managerDropped: number;
  approved: number;
  proposals: number;
  hasTrace: boolean;
}

export interface TraceCandidate {
  id?: string | number;
  candidateKey?: string | null;
  kind?: string | null;
  numbers?: unknown;
  why?: string | null;
  outcome?: string | null;
  outcomeReason?: string | null;
  aiReason?: string | null;
  aiConfidence?: string | number | null;
  managerVerdict?: string | null;
  managerConfidence?: string | number | null;
  managerWhy?: string | null;
  proposalId?: string | null;
}

export interface AdAccount {
  id: string;
  platform: string;
  externalId: string;
  name: string;
  currency: string;
  timezone: string;
  isTest: boolean;
  enabled: boolean;
  createdAt: string;
}
export interface DashboardSummary {
  range: { from: string; to: string };
  accounts: Array<{
    account_id: string;
    account_name: string;
    platform: string;
    currency: string;
    spend: number;
    clicks: number;
    impressions: number;
    conversions: number;
    value: number;
    cpa: number | null;
    roas: number;
    ctr: number;
  }>;
  trend: Array<{ date: string; platform: string; currency: string; spend: number; conversions: number; value: number }>;
  campaigns: Array<{ account_id: string; campaign_id: string; campaign_name: string; currency: string; spend: number; conversions: number; value: number; cpa: number | null; roas: number; finding: string | null }>;
  pacing: Array<{ account_id: string; account_name: string; platform: string; currency: string; last_synced_at: string | null } & (
    | { status: 'not_set' }
    | { status: 'ok' | 'over' | 'full'; monthlyBudget: number; monthToDate: number; dailyBudget: number; projected: number }
  )>;
}
export type PerformanceLevel = 'campaign' | 'ad_group' | 'keyword' | 'search_term';
export interface PerformanceRow {
  key: string; name: string; campaignId: string; campaignName: string; adGroupId: string | null; adGroupName: string | null;
  matchType: string | null; status: string; channelType: string | null; budget: number | null; days: number | null;
  /** null = TikTok entity with no synced numbers in the range (shown as —). */
  cost: number | null; clicks: number | null; impressions: number | null; conversions: number | null; conversionsValue: number | null;
  ctr: number | null; cpc: number | null; cvr: number | null; cpa: number | null; roas: number | null;
}
export interface PerformanceView {
  level: PerformanceLevel;
  account: { id: string; name: string; externalId: string; platform: string; currency: string; isTest: boolean };
  range: 7 | 30 | 90;
  window: { from: string; to: string } | null;
  /** Campaign level only: days in the range that have synced data. */
  daysWithData: number | null;
  available: { from: string; to: string } | null;
  options: { campaigns: Array<{ id: string; name: string }>; adGroups: Array<{ id: string; name: string; campaignId: string }>; statuses: string[]; matchTypes: string[] };
  totals: { cost: number; clicks: number; impressions: number; conversions: number; conversionsValue: number | null; cpa: number | null; ctr: number | null };
  count: number;
  total: number;
  rows: PerformanceRow[];
}
