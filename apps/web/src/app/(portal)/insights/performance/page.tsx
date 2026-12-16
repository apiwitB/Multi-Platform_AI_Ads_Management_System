'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useApi } from '../../../../lib/use-api';
import { formatMoney, formatNumber } from '../../../../lib/format';
import type { AdAccount, PageResult, PerformanceLevel, PerformanceRow, PerformanceView } from '../../../../lib/api';
import { EmptyState, ErrorState, LoadingState, PageHeading } from '../../../../components/ui';
import { IconSort } from '../../../../components/icons';

const LEVELS: Array<{ id: PerformanceLevel; label: string }> = [
  { id: 'campaign', label: 'แคมเปญ' },
  { id: 'ad_group', label: 'Ad group' },
  { id: 'keyword', label: 'Keyword' },
  { id: 'search_term', label: 'Search term' },
];
const STATUS_LABEL: Record<string, string> = {
  ENABLED: 'เปิด', PAUSED: 'หยุด', REMOVED: 'ลบแล้ว', ENABLE: 'เปิด', DISABLE: 'หยุด', DELETE: 'ลบแล้ว',
  NONE: 'ยังไม่จัดการ', ADDED: 'เพิ่มเป็น keyword แล้ว', EXCLUDED: 'ตัดออกแล้ว', ADDED_EXCLUDED: 'เพิ่มและตัดออก',
};
const FILTER_KEYS = ['campaign_id', 'ad_group_id', 'status', 'match_type', 'q', 'waste'] as const;
const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];
type FilterKey = (typeof FILTER_KEYS)[number];
type Filters = Record<FilterKey, string>;
const emptyFilters = (): Filters => ({ campaign_id: '', ad_group_id: '', status: '', match_type: '', q: '', waste: '' });

const selectClass = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent';
const labelClass = 'grid gap-1.5 text-xs font-semibold text-muted';
const RENDER_STEP = 200;

type Column = { id: string; label: string; type: 'text' | 'number'; value: (r: PerformanceRow) => string | number | null; render: (r: PerformanceRow, cur: string) => React.ReactNode };

const pct = (v: number | null) => (v === null ? '—' : `${formatNumber(v * 100, 1)}%`);
const money = (v: number | null, cur: string) => (v === null ? '—' : formatMoney(v, cur));

function columnsFor(level: PerformanceLevel, tiktok: boolean): Column[] {
  const name: Column = {
    id: 'name', label: level === 'campaign' ? 'แคมเปญ' : level === 'ad_group' ? 'Ad group' : level === 'keyword' ? 'Keyword' : 'Search term', type: 'text', value: (r) => r.name,
    render: (r) => <><span className="block max-w-72 truncate font-medium text-fg" title={r.name}>{r.name}</span>
      {level !== 'campaign' && <span className="mt-0.5 block max-w-72 truncate text-xs text-faint" title={r.campaignName}>{r.campaignName}{r.adGroupName && level === 'keyword' ? ` · ${r.adGroupName}` : ''}</span>}</>,
  };
  const status: Column = { id: 'status', label: 'สถานะ', type: 'text', value: (r) => r.status, render: (r) => <span className="text-xs">{STATUS_LABEL[r.status] ?? (r.status || '—')}</span> };
  const n = (id: keyof PerformanceRow, label: string, fmt: (v: number | null, cur: string) => string): Column => ({
    id, label, type: 'number', value: (r) => r[id] as number | null, render: (r, cur) => fmt(r[id] as number | null, cur),
  });
  const count = (v: number | null) => (v === null ? '—' : formatNumber(v));
  const conv = (v: number | null) => (v === null ? '—' : formatNumber(v, 2));
  const cols: Column[] = [name, status];
  if (level === 'keyword') cols.push({ id: 'matchType', label: 'Match', type: 'text', value: (r) => r.matchType, render: (r) => <span className="text-xs">{r.matchType ?? '—'}</span> });
  if (level === 'campaign' || (tiktok && level === 'ad_group')) cols.push(n('budget', 'งบ', money));
  cols.push(n('cost', 'ค่าใช้จ่าย', money), n('impressions', 'Impr.', count), n('clicks', 'คลิก', count), n('ctr', 'CTR', pct), n('cpc', 'CPC', money),
    n('conversions', 'Conv.', conv), n('cvr', 'Conv. rate', pct), n('cpa', 'CPA', money));
  if (level === 'campaign') cols.push(n('roas', 'ROAS', (v) => (v === null ? '—' : `${formatNumber(v, 2)} เท่า`)));
  return cols;
}

function Tile({ label, value, note }: { label: string; value: string; note?: string | undefined }) {
  return <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-xl font-semibold text-fg">{value}</p>{note && <p className="mt-1 text-xs text-faint">{note}</p>}</div>;
}

const collator = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });

function PerformanceTable({ view, level }: { view: PerformanceView; level: PerformanceLevel }) {
  const tiktok = view.account.platform === 'tiktok';
  const columns = useMemo(() => columnsFor(level, tiktok), [level, tiktok]);
  const [sort, setSort] = useState<{ id: string; dir: 'ascending' | 'descending' } | null>(null);
  const [limit, setLimit] = useState(RENDER_STEP);
  const [announce, setAnnounce] = useState('');
  useEffect(() => { setSort(null); setLimit(RENDER_STEP); }, [view]);

  const rows = useMemo(() => {
    if (!sort) return view.rows; // server order: highest cost first
    const col = columns.find((c) => c.id === sort.id);
    if (!col) return view.rows;
    const f = sort.dir === 'ascending' ? 1 : -1;
    return [...view.rows].sort((a, b) => {
      const va = col.value(a), vb = col.value(b);
      // Empty values (no denominator) always sink to the bottom, whatever the direction.
      if (va === null || va === '') return vb === null || vb === '' ? 0 : 1;
      if (vb === null || vb === '') return -1;
      return f * (col.type === 'number' ? Number(va) - Number(vb) : collator.compare(String(va), String(vb)));
    });
  }, [view.rows, sort, columns]);

  function sortBy(col: Column) {
    const dir = sort?.id === col.id && sort.dir === 'ascending' ? 'descending' : 'ascending';
    setSort({ id: col.id, dir });
    setAnnounce(`เรียงตาม ${col.label} ${dir === 'ascending' ? 'น้อยไปมาก' : 'มากไปน้อย'} ${rows.length} แถว`);
  }

  const cur = view.account.currency;
  const captionId = 'performance-caption';
  return <div className="overflow-hidden rounded-xl border border-line bg-surface">
    <div tabIndex={0} role="region" aria-labelledby={captionId} className="max-h-[70vh] overflow-auto focus-visible:outline-2 focus-visible:outline-accent">
      <table className="w-full min-w-[960px] border-separate border-spacing-0 text-left text-sm">
        <caption id={captionId} className="px-5 py-3 text-left text-sm font-semibold text-fg">
          {LEVELS.find((l) => l.id === level)?.label} · แสดง {formatNumber(Math.min(limit, rows.length))} จาก {formatNumber(view.count)} รายการ{view.count !== view.total ? ` (ทั้งหมด ${formatNumber(view.total)} ก่อนกรอง)` : ''}
        </caption>
        <thead className="sticky top-0 z-10 bg-subtle text-xs text-muted">
          <tr>{columns.map((c) => <th key={c.id} scope="col" aria-sort={sort?.id === c.id ? sort.dir : undefined} className={`group border-y border-line font-semibold ${c.type === 'number' ? 'text-right' : ''}`}>
            <button type="button" onClick={() => sortBy(c)} aria-description="เรียงได้"
              className={`flex min-h-6 w-full items-center gap-1 px-4 py-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent ${c.type === 'number' ? 'justify-end' : ''}`}>
              {c.label}<IconSort className="size-3.5 opacity-30 group-aria-[sort]:text-accent group-aria-[sort]:opacity-100 group-aria-[sort=descending]:rotate-180" />
            </button></th>)}</tr>
        </thead>
        <tbody>{rows.slice(0, limit).map((r) => <tr key={r.key} className="hover:bg-hover">
          {columns.map((c) => <td key={c.id} className={`border-b border-line px-4 py-2.5 ${c.type === 'number' ? 'whitespace-nowrap text-right tabular-nums' : ''} ${c.id === 'cost' ? 'font-medium text-fg' : ''}`}>{c.render(r, cur)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <span role="status" className="sr-only">{announce}</span>
    {rows.length > limit && <div className="border-t border-line p-3 text-center"><button type="button" onClick={() => setLimit((l) => l + RENDER_STEP)} className="rounded-lg border border-line-strong px-4 py-2 text-xs font-semibold text-fg-2 hover:bg-hover">แสดงเพิ่ม (เหลือ {formatNumber(rows.length - limit)})</button></div>}
  </div>;
}

function PerformanceContent() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const key = params.toString();
  const accounts = useApi<PageResult<AdAccount>>('/api/v1/accounts?enabled=true&limit=100');
  const accountId = params.get('account') || accounts.data?.items[0]?.id || '';
  const level = (LEVELS.some((l) => l.id === params.get('level')) ? params.get('level') : 'campaign') as PerformanceLevel;
  const range = (RANGES.find((r) => String(r) === params.get('range')) ?? 30) as Range;

  const applied = useMemo(() => {
    const f = emptyFilters();
    for (const k of FILTER_KEYS) f[k] = new URLSearchParams(key).get(k) ?? '';
    return f;
  }, [key]);
  const [draft, setDraft] = useState<Filters>(applied);
  useEffect(() => setDraft(applied), [applied]);

  const query = new URLSearchParams({ account_id: accountId, level, range: String(range) });
  for (const k of FILTER_KEYS) if (applied[k]) query.set(k, applied[k]);
  const view = useApi<PerformanceView>(accountId ? `/api/v1/insights/performance?${query.toString()}` : '');

  /** Build the page URL. Changing account or level resets the filters that belong to the old one. */
  const href = (next: { account?: string; level?: PerformanceLevel; range?: Range; filters?: Partial<Filters> }) => {
    const p = new URLSearchParams();
    const acc = next.account ?? accountId;
    if (acc) p.set('account', acc);
    p.set('level', next.level ?? level);
    p.set('range', String(next.range ?? range));
    if (next.filters) for (const k of FILTER_KEYS) if (next.filters[k]) p.set(k, next.filters[k]!);
    return `${pathname}?${p.toString()}`;
  };
  const keep = (lv: PerformanceLevel): Partial<Filters> => ({
    campaign_id: applied.campaign_id, q: applied.q, waste: applied.waste,
    ...(lv === 'keyword' || lv === 'ad_group' ? { ad_group_id: applied.ad_group_id } : {}),
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    router.replace(href({ filters: draft }));
  }
  const set = (k: FilterKey) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [k]: e.target instanceof HTMLInputElement && e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value }));

  const v = view.data;
  const opts = v?.options;
  const adGroups = (opts?.adGroups ?? []).filter((g) => !draft.campaign_id || g.campaignId === draft.campaign_id);
  const isGoogle = v?.account.platform === 'google';
  const isTikTok = v?.account.platform === 'tiktok';
  const levelUnsupported = !isGoogle && (isTikTok ? level === 'keyword' || level === 'search_term' : level !== 'campaign');

  if (accounts.loading) return <LoadingState label="กำลังโหลดบัญชี…" />;
  if (accounts.error) return <ErrorState message={accounts.error} onRetry={accounts.reload} />;
  if (!accounts.data?.items.length) return <EmptyState title="ยังไม่มีบัญชี" description="เพิ่มบัญชีโฆษณาก่อน แล้ว sync ข้อมูลจะมาแสดงที่นี่" href="/accounts" linkLabel="ไปที่บัญชี" />;

  return <>
    <PageHeading title="ข้อมูลโฆษณา" description="ตัวเลขจริงที่ sync จากแพลตฟอร์ม แยกดูตามแคมเปญ ad group keyword และ search term" />

    <div className="mb-4 flex flex-wrap items-end gap-4">
      <label className={`${labelClass} min-w-64`}>บัญชี
        <select value={accountId} onChange={(e) => router.replace(href({ account: e.target.value }))} className={selectClass}>
          {accounts.data.items.map((a) => <option key={a.id} value={a.id}>{a.name || a.externalId} · {a.platform}{a.isTest ? ' (ทดสอบ)' : ''}</option>)}
        </select>
      </label>
      <div className={labelClass}><span id="range-label">ช่วงเวลา</span>
        <div role="group" aria-labelledby="range-label" className="inline-flex rounded-lg border border-line-strong bg-surface p-0.5">
          {RANGES.map((r) => <Link key={r} href={href({ range: r, filters: applied })} aria-current={r === range ? 'true' : undefined} scroll={false}
            className={`rounded-md px-3.5 py-2 text-sm font-medium ${r === range ? 'bg-primary text-primary-fg' : 'text-fg-2 hover:bg-hover'}`}>{r} วัน</Link>)}
        </div>
      </div>
    </div>

    <nav aria-label="ระดับข้อมูล" className="mb-4 flex flex-wrap gap-1 border-b border-line">
      {LEVELS.map((l) => <Link key={l.id} href={href({ level: l.id, filters: keep(l.id) })} aria-current={l.id === level ? 'page' : undefined}
        className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium ${l.id === level ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg'}`}>{l.label}</Link>)}
    </nav>

    <form onSubmit={submit} className="mb-5 grid gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className={labelClass}>แคมเปญ
        <select value={draft.campaign_id} onChange={(e) => setDraft((d) => ({ ...d, campaign_id: e.target.value, ad_group_id: '' }))} className={selectClass}>
          <option value="">ทุกแคมเปญ</option>{opts?.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {(level === 'keyword' || level === 'ad_group') && <label className={labelClass}>Ad group
        <select value={draft.ad_group_id} onChange={set('ad_group_id')} className={selectClass}>
          <option value="">ทุก ad group</option>{adGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label>}
      <label className={labelClass}>สถานะ
        <select value={draft.status} onChange={set('status')} className={selectClass}>
          <option value="">ทุกสถานะ</option>{opts?.statuses.map((s) => <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>)}
        </select>
      </label>
      {level === 'keyword' && <label className={labelClass}>Match type
        <select value={draft.match_type} onChange={set('match_type')} className={selectClass}>
          <option value="">ทุกแบบ</option>{opts?.matchTypes.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>}
      <label className={labelClass}>ค้นหา
        <input type="search" value={draft.q} onChange={set('q')} placeholder="ชื่อ / คำค้น" maxLength={100} className={selectClass} />
      </label>
      <label className="flex items-center gap-2 self-end py-2.5 text-sm text-fg-2">
        <input type="checkbox" checked={draft.waste === '1'} onChange={set('waste')} className="size-4 accent-[var(--accent)]" />
        ใช้เงินแต่ไม่มี conversion
      </label>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-1 lg:col-start-4">
        <button type="submit" className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-fg hover:bg-primary-hover">ใช้ตัวกรอง</button>
        <button type="button" onClick={() => router.replace(href({}))} className="rounded-lg border border-line-strong px-4 py-2.5 text-xs font-semibold text-fg-2 hover:bg-hover">ล้าง</button>
      </div>
    </form>

    {view.loading && <LoadingState label="กำลังโหลดข้อมูล…" />}
    {view.error && <ErrorState message={view.error} onRetry={view.reload} />}
    {v && !view.loading && <>
      <p className="mb-3 text-xs text-muted">
        {v.window ? <>{v.range} วัน: {v.window.from} ถึง {v.window.to}</> : `ยังไม่มีข้อมูลช่วง ${v.range} วัน`}
        {level === 'campaign' && v.daysWithData !== null && ` · มีข้อมูล ${v.daysWithData} จาก ${v.range} วัน`}
        {level !== 'campaign' && v.window && ' · จากการ sync ครั้งล่าสุด'}
        {level === 'ad_group' && isGoogle && ' · รวมจาก keyword ในกลุ่ม'}
        {!v.account.isTest && ' · บัญชีนี้ไม่ใช่บัญชีทดสอบ: ดูได้อย่างเดียว ระบบไม่ apply การเปลี่ยนใน demo'}
      </p>
      <div className="mb-5 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
        {/* No metric rows at all (e.g. TikTok sandbox): show "—", never a made-up 0 (iron rule 6). */}
        <Tile label="ค่าใช้จ่าย" value={noNumbers ? '—' : formatMoney(v.totals.cost, v.account.currency)} />
        <Tile label="Impressions" value={noNumbers ? '—' : formatNumber(v.totals.impressions)} />
        <Tile label="คลิก" value={noNumbers ? '—' : formatNumber(v.totals.clicks)} note={noNumbers ? undefined : `CTR ${pct(v.totals.ctr)}`} />
        <Tile label="Conversions" value={noNumbers ? '—' : formatNumber(v.totals.conversions, 2)} />
        <Tile label="CPA" value={noNumbers ? '—' : money(v.totals.cpa, v.account.currency)} note="ค่าใช้จ่าย ÷ conversions" />
        <Tile label="มูลค่า conversion" value={noNumbers || v.totals.conversionsValue === null ? '—' : formatMoney(v.totals.conversionsValue, v.account.currency)} note={!noNumbers && v.totals.conversionsValue === null ? 'ไม่มีในระดับนี้' : undefined} />
      </div>
      {isTikTok && v.available === null && (level === 'campaign' || level === 'ad_group') && <p role="note" className="mb-4 rounded-lg border border-line bg-subtle px-4 py-3 text-sm text-fg-2">ยังไม่มีตัวเลขจาก TikTok ในช่วงนี้ (แสดงโครงสร้างจาก sync ล่าสุด)</p>}
      {levelUnsupported
        ? <EmptyState title="ยังไม่มีข้อมูลระดับนี้" description={isTikTok ? 'TikTok เก็บตัวเลขระดับแคมเปญและ ad group เท่านั้น' : 'ตอนนี้เก็บ keyword และ search term เฉพาะบัญชี Google'} />
        : v.count === 0
          ? <EmptyState title={v.total === 0 ? `ยังไม่มีข้อมูลช่วง ${v.range} วัน` : 'ไม่มีรายการที่ตรงกับตัวกรอง'} description={v.total === 0 ? 'ข้อมูลจะมาหลัง sync ครั้งถัดไป (กด "วิเคราะห์ตอนนี้" ที่หน้าประวัติการรัน) หรือลองเลือกช่วงเวลาอื่น' : 'ลองล้างตัวกรองบางตัว'} />
          : <PerformanceTable view={v} level={level} />}
    </>}
  </>;
}

export default function PerformancePage() {
  return <Suspense fallback={<LoadingState label="กำลังเปิดข้อมูลโฆษณา…" />}><PerformanceContent /></Suspense>;
}
