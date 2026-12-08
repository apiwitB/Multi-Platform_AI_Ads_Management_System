'use client';

import Link from 'next/link';
import { Card, EmptyState, ErrorState, LoadingState, PageHeading, StatusBadge } from '../../components/ui';
import { TrendChart } from '../../components/trend-chart';
import { useApi } from '../../lib/use-api';
import { formatDate, formatMoney, formatNumber } from '../../lib/format';
import type { DashboardSummary, PageResult, Proposal } from '../../lib/api';

function Metric({ label, value, note, accent = false }: { label: string; value: string; note: string; accent?: boolean }) {
  return <Card className={accent ? 'bg-[#18342e] text-white' : ''}><p className={`text-sm ${accent ? 'text-emerald-50/65' : 'text-slate-500'}`}>{label}</p><p className="mt-3 text-2xl font-bold tracking-tight">{value}</p><p className={`mt-2 text-xs ${accent ? 'text-emerald-50/50' : 'text-slate-400'}`}>{note}</p></Card>;
}

const yesterdayIso = () => new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

/** A short list of proposals, linked to their detail pages. */
function ProposalBox({ title, note, path, empty, href }: { title: string; note: string; path: string; empty: string; href: string }) {
  const list = useApi<PageResult<Proposal>>(path);
  return <Card><div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">{title}</h2><p className="mt-1 text-xs text-slate-500">{note}</p></div><Link href={href} className="shrink-0 text-xs font-semibold text-emerald-800 hover:text-emerald-950">ดูทั้งหมด →</Link></div>
    {list.loading && <p className="py-5 text-sm text-slate-400">กำลังโหลด…</p>}
    {list.error && <p className="py-5 text-sm text-rose-700">โหลดรายการไม่ได้: {list.error}</p>}
    {list.data && !list.data.items.length && <p className="py-5 text-sm text-slate-400">{empty}</p>}
    {list.data?.items.map((p) => <Link key={p.id} href={`/proposals/${p.id}`} className="flex items-center justify-between gap-3 border-t border-[#edf1ed] py-3 first:mt-3 hover:bg-[#fbfcfb]"><div className="min-w-0"><p className="truncate text-sm font-semibold">{p.targetLabel || `${p.entityLevel} ${p.entityExternalId}`}</p><p className="mt-1 text-xs text-slate-400">{p.platform} · {p.source} · {formatDate(p.createdAt)}</p></div><StatusBadge value={p.status} /></Link>)}
  </Card>;
}

const PACING_LABEL = { ok: 'ตามแผน', over: 'คาดว่าเกินงบ', full: 'ใช้ครบงบเดือนแล้ว' } as const;
const PACING_STYLE = { ok: 'bg-emerald-600', over: 'bg-amber-500', full: 'bg-rose-600' } as const;

function PacingCard({ pacing }: { pacing: DashboardSummary['pacing'] }) {
  return <Card><h2 className="font-semibold">งบเดือนนี้</h2><p className="mt-1 text-xs text-slate-500">ใช้ไป · คาดการณ์ทั้งเดือน · งบ (คำนวณแบบเดียวกับ Budget Guard)</p>
    <div className="mt-4 space-y-5">{pacing.map((a) => <div key={a.account_id}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-sm font-semibold">{a.account_name || a.platform}</p>
        <p className="text-xs text-slate-400">sync ล่าสุด {formatDate(a.last_synced_at)}</p></div>
      {a.status === 'not_set' ? <p className="mt-2 text-sm text-slate-500">ยังไม่ได้ตั้งงบเดือน</p> : <>
        <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-[#edf1ed]" role="img" aria-label={`ใช้ไป ${formatMoney(a.monthToDate, a.currency)} จาก ${formatMoney(a.monthlyBudget, a.currency)}`}>
          <div className={PACING_STYLE[a.status]} style={{ width: `${Math.min(100, (a.monthToDate / a.monthlyBudget) * 100)}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs"><span className={`font-semibold ${a.status === 'ok' ? 'text-emerald-800' : a.status === 'over' ? 'text-amber-800' : 'text-rose-800'}`}>{PACING_LABEL[a.status]}</span>
          <span className="text-slate-500">ใช้ไป {formatMoney(a.monthToDate, a.currency)} · คาดการณ์ {formatMoney(a.projected, a.currency)} · งบ {formatMoney(a.monthlyBudget, a.currency)}</span></div>
      </>}
    </div>)}</div>
  </Card>;
}

export default function DashboardPage() {
  const summary = useApi<DashboardSummary>('/api/v1/dashboard/summary');
  const accounts = summary.data?.accounts ?? [];
  const totalSpend = accounts.reduce((sum, row) => sum + Number(row.spend || 0), 0);
  const totalConversions = accounts.reduce((sum, row) => sum + Number(row.conversions || 0), 0);
  const totalValue = accounts.reduce((sum, row) => sum + Number(row.value || 0), 0);
  const roas = totalSpend > 0 ? totalValue / totalSpend : 0;
  const cpa = totalConversions > 0 ? totalSpend / totalConversions : null;
  const currency = accounts[0]?.currency ?? 'THB';

  return <>
    <PageHeading eyebrow="Workspace overview" title="ภาพรวม" description={summary.data ? `ข้อมูลช่วง ${summary.data.range.from} ถึง ${summary.data.range.to}` : 'ภาพรวมประสิทธิภาพและรายการที่ต้องติดตาม'} />
    {summary.loading && <LoadingState label="กำลังโหลดภาพรวม…" />}
    {summary.error && <ErrorState message={summary.error} onRetry={summary.reload} />}
    {summary.data && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="ค่าใช้จ่าย" value={formatMoney(totalSpend, currency)} note="รวมทุกบัญชีในช่วงที่เลือก" accent />
        <Metric label="Conversions" value={formatNumber(totalConversions, 1)} note="ผลลัพธ์จากข้อมูลที่ sync แล้ว" />
        <Metric label="CPA" value={cpa === null ? '—' : formatMoney(cpa, currency)} note="ค่าใช้จ่าย ÷ conversions" />
        <Metric label="ROAS" value={`${formatNumber(roas, 2)}×`} note="มูลค่าผลลัพธ์ ÷ ค่าใช้จ่าย" />
      </div>
      {!accounts.length && <div className="mt-5"><EmptyState title="ยังไม่มีข้อมูล performance" description="ยังไม่มี daily metrics จากบัญชีโฆษณา เมื่อ sync ข้อมูลแล้ว การ์ดและกราฟจะแสดงที่นี่" href="/runs" linkLabel="ดูประวัติการรัน" /></div>}
      {accounts.length > 0 && <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Card><h2 className="font-semibold">ค่าใช้จ่ายรายวัน</h2><p className="mt-1 text-xs text-slate-500">แยกตามแพลตฟอร์ม</p><TrendChart points={summary.data.trend} currency={currency} /></Card>
        <PacingCard pacing={summary.data.pacing} />
      </div>}
      {summary.data.campaigns.length > 0 && <Card className="mt-5"><h2 className="font-semibold">แคมเปญที่ใช้เงินมากสุด</h2><p className="mt-1 text-xs text-slate-500">พร้อมข้อสังเกตจากรอบวิเคราะห์ล่าสุด</p>
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-[#f7f9f7] text-xs text-slate-500"><tr><th className="px-3 py-2">แคมเปญ</th><th className="px-3 py-2 text-right">ค่าใช้จ่าย</th><th className="px-3 py-2 text-right">Conversions</th><th className="px-3 py-2 text-right">CPA</th><th className="px-3 py-2 text-right">ROAS</th><th className="px-3 py-2">ข้อสังเกต</th></tr></thead>
          <tbody className="divide-y divide-[#edf1ed]">{summary.data.campaigns.map((c) => <tr key={`${c.account_id}:${c.campaign_id}`}><td className="px-3 py-3 font-semibold">{c.campaign_name || c.campaign_id}</td><td className="px-3 py-3 text-right">{formatMoney(c.spend, c.currency)}</td><td className="px-3 py-3 text-right">{formatNumber(c.conversions, 1)}</td><td className="px-3 py-3 text-right">{c.cpa === null ? '—' : formatMoney(c.cpa, c.currency)}</td><td className="px-3 py-3 text-right">{formatNumber(c.roas, 2)}×</td><td className="px-3 py-3 text-xs text-slate-600">{c.finding ?? '—'}</td></tr>)}</tbody></table></div></Card>}
      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <ProposalBox title="รอการตัดสินใจ" note="รอคนกดใน SmartBoss" path="/api/v1/proposals?status=pending&limit=5" empty="ไม่มีข้อเสนอที่รอตัดสินใจ" href="/proposals?status=pending" />
        <ProposalBox title="ล่าสุดที่นำไปใช้" note="แก้โฆษณาสำเร็จแล้ว" path="/api/v1/proposals?status=applied&limit=5" empty="ยังไม่มีรายการที่นำไปใช้" href="/proposals?status=applied" />
        <ProposalBox title="ผิดพลาด 24 ชม." note="แก้ไม่สำเร็จ ตั้งแต่เมื่อวาน" path={`/api/v1/proposals?status=failed&from=${yesterdayIso()}&limit=5`} empty="ไม่มีรายการผิดพลาด" href="/proposals?status=failed" />
      </div>
    </>}
  </>;
}
