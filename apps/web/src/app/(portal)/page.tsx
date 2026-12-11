'use client';

import Link from 'next/link';
import { Card, CardHeader, EmptyState, ErrorState, LoadingState, PageHeading, StatusBadge } from '../../components/ui';
import { IconArrowRight } from '../../components/icons';
import { TrendChart } from '../../components/trend-chart';
import { useApi } from '../../lib/use-api';
import { formatDate, formatMoney, formatNumber } from '../../lib/format';
import type { DashboardSummary, PageResult, Proposal } from '../../lib/api';

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="bg-surface px-5 py-4"><p className="text-xs font-medium text-muted">{label}</p><p className="num mt-2 text-[26px] font-semibold leading-none tracking-tight text-fg">{value}</p><p className="mt-2 text-xs text-faint">{note}</p></div>;
}

const yesterdayIso = () => new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

/** A short list of proposals, linked to their detail pages. */
function ProposalBox({ title, note, path, empty, href }: { title: string; note: string; path: string; empty: string; href: string }) {
  const list = useApi<PageResult<Proposal>>(path);
  return <Card className="flex flex-col p-0">
    <div className="px-5 pt-4 pb-3"><CardHeader title={title} note={note} action={<Link href={href} className="inline-flex shrink-0 items-center gap-1 rounded-md text-xs font-medium text-muted transition-colors hover:text-fg">ดูทั้งหมด<IconArrowRight className="size-3.5" /></Link>} /></div>
    {list.loading && <div className="space-y-2 px-5 pb-4">{[0, 1, 2].map((i) => <div key={i} className="h-9 rounded-md bg-subtle motion-safe:animate-pulse" />)}</div>}
    {list.error && <p className="px-5 pb-4 text-sm text-danger">โหลดรายการไม่ได้: {list.error}</p>}
    {list.data && !list.data.items.length && <p className="px-5 pb-5 text-sm text-faint">{empty}</p>}
    {!!list.data?.items.length && <ul className="divide-y divide-line border-t border-line">{list.data.items.map((p) => <li key={p.id}><Link href={`/proposals/${p.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5 transition-colors hover:bg-hover"><div className="min-w-0"><p className="truncate text-sm font-medium text-fg">{p.targetLabel || `${p.entityLevel} ${p.entityExternalId}`}</p><p className="mt-0.5 text-xs text-faint">{p.platform} · {p.source} · {formatDate(p.createdAt)}</p></div><StatusBadge value={p.status} /></Link></li>)}</ul>}
  </Card>;
}

const PACING_LABEL = { ok: 'ตามแผน', over: 'คาดว่าเกินงบ', full: 'ใช้ครบงบเดือนแล้ว' } as const;
const PACING_STYLE = { ok: 'bg-success', over: 'bg-warning', full: 'bg-danger' } as const;
const PACING_TEXT = { ok: 'text-success', over: 'text-warning', full: 'text-danger' } as const;

function PacingCard({ pacing }: { pacing: DashboardSummary['pacing'] }) {
  return <Card><CardHeader title="งบเดือนนี้" note="ใช้ไปเทียบกับงบ คำนวณแบบเดียวกับ Budget Guard" />
    <div className="mt-5 space-y-6">{pacing.map((a) => {
      if (a.status === 'not_set') return <div key={a.account_id}><p className="text-sm font-medium text-fg">{a.account_name || a.platform}</p><p className="mt-1.5 text-sm text-muted">ยังไม่ได้ตั้งงบเดือน</p></div>;
      const used = Math.min(100, (a.monthToDate / a.monthlyBudget) * 100);
      const projected = Math.min(100, (a.projected / a.monthlyBudget) * 100);
      return <div key={a.account_id}>
        <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-sm font-medium text-fg">{a.account_name || a.platform}</p><span className={`text-xs font-medium ${PACING_TEXT[a.status]}`}>{PACING_LABEL[a.status]}</span></div>
        <p className="num mt-2 text-xl font-semibold tracking-tight text-fg">{formatMoney(a.monthToDate, a.currency)}<span className="ml-1.5 text-sm font-normal text-faint">/ {formatMoney(a.monthlyBudget, a.currency)}</span></p>
        <div className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-subtle ring-1 ring-inset ring-line" role="img" aria-label={`ใช้ไป ${formatMoney(a.monthToDate, a.currency)} จาก ${formatMoney(a.monthlyBudget, a.currency)} คาดการณ์ ${formatMoney(a.projected, a.currency)}`}>
          <div className={`absolute inset-y-0 left-0 opacity-25 ${PACING_STYLE[a.status]}`} style={{ width: `${projected}%` }} />
          <div className={`absolute inset-y-0 left-0 rounded-full ${PACING_STYLE[a.status]}`} style={{ width: `${used}%` }} />
        </div>
        <dl className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted"><div className="flex gap-1"><dt>คาดการณ์ทั้งเดือน</dt><dd className="num font-medium text-fg-2">{formatMoney(a.projected, a.currency)}</dd></div><div className="flex gap-1"><dt>sync ล่าสุด</dt><dd className="text-fg-2">{formatDate(a.last_synced_at)}</dd></div></dl>
      </div>;
    })}</div>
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
    <PageHeading title="ภาพรวม" description={summary.data ? `ข้อมูลช่วง ${summary.data.range.from} ถึง ${summary.data.range.to}` : 'ภาพรวมประสิทธิภาพและรายการที่ต้องติดตาม'} />
    {summary.loading && <LoadingState label="กำลังโหลดภาพรวม…" />}
    {summary.error && <ErrorState message={summary.error} onRetry={summary.reload} />}
    {summary.data && <>
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="ค่าใช้จ่าย" value={formatMoney(totalSpend, currency)} note="รวมทุกบัญชีในช่วงที่เลือก" />
        <Metric label="Conversions" value={formatNumber(totalConversions, 1)} note="ผลลัพธ์จากข้อมูลที่ sync แล้ว" />
        <Metric label="CPA" value={cpa === null ? '—' : formatMoney(cpa, currency)} note="ค่าใช้จ่าย ÷ conversions" />
        <Metric label="ROAS" value={`${formatNumber(roas, 2)}×`} note="มูลค่าผลลัพธ์ ÷ ค่าใช้จ่าย" />
      </div>
      {!accounts.length && <div className="mt-5"><EmptyState title="ยังไม่มีข้อมูล performance" description="ยังไม่มี daily metrics จากบัญชีโฆษณา เมื่อ sync ข้อมูลแล้ว การ์ดและกราฟจะแสดงที่นี่" href="/runs" linkLabel="ดูประวัติการรัน" /></div>}
      {accounts.length > 0 && <div className="mt-5 grid gap-5 xl:grid-cols-[1.6fr_1fr]">
        <Card><CardHeader title="ค่าใช้จ่ายรายวัน" note="แยกตามแพลตฟอร์ม" /><TrendChart points={summary.data.trend} currency={currency} /></Card>
        <PacingCard pacing={summary.data.pacing} />
      </div>}
      {summary.data.campaigns.length > 0 && <Card className="mt-5 p-0">
        <div className="px-5 pt-4 pb-3"><CardHeader title="แคมเปญที่ใช้เงินมากสุด" note="พร้อมข้อสังเกตจากรอบวิเคราะห์ล่าสุด" /></div>
        <div tabIndex={0} role="region" aria-label="แคมเปญที่ใช้เงินมากสุด" className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-y border-line bg-subtle text-xs text-muted"><tr><th className="px-5 py-2 font-medium">แคมเปญ</th><th className="px-3 py-2 text-right font-medium">ค่าใช้จ่าย</th><th className="px-3 py-2 text-right font-medium">Conversions</th><th className="px-3 py-2 text-right font-medium">CPA</th><th className="px-3 py-2 text-right font-medium">ROAS</th><th className="px-5 py-2 font-medium">ข้อสังเกต</th></tr></thead>
          <tbody className="divide-y divide-line">{summary.data.campaigns.map((c) => <tr key={`${c.account_id}:${c.campaign_id}`} className="transition-colors hover:bg-hover"><th scope="row" className="px-5 py-3 text-left font-medium text-fg">{c.campaign_name || c.campaign_id}</th><td className="px-3 py-3 text-right text-fg-2">{formatMoney(c.spend, c.currency)}</td><td className="px-3 py-3 text-right text-fg-2">{formatNumber(c.conversions, 1)}</td><td className="px-3 py-3 text-right text-fg-2">{c.cpa === null ? '—' : formatMoney(c.cpa, c.currency)}</td><td className="px-3 py-3 text-right text-fg-2">{formatNumber(c.roas, 2)}×</td><td className="max-w-[360px] px-5 py-3 text-xs leading-5 text-muted">{c.finding ?? '—'}</td></tr>)}</tbody>
        </table></div>
      </Card>}
      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <ProposalBox title="รอการตัดสินใจ" note="รอคนกดใน SmartBoss" path="/api/v1/proposals?status=pending&limit=5" empty="ไม่มีข้อเสนอที่รอตัดสินใจ" href="/proposals?status=pending" />
        <ProposalBox title="ล่าสุดที่นำไปใช้" note="แก้โฆษณาสำเร็จแล้ว" path="/api/v1/proposals?status=applied&limit=5" empty="ยังไม่มีรายการที่นำไปใช้" href="/proposals?status=applied" />
        <ProposalBox title="ผิดพลาด 24 ชม." note="แก้ไม่สำเร็จ ตั้งแต่เมื่อวาน" path={`/api/v1/proposals?status=failed&from=${yesterdayIso()}&limit=5`} empty="ไม่มีรายการผิดพลาด" href="/proposals?status=failed" />
      </div>
    </>}
  </>;
}
