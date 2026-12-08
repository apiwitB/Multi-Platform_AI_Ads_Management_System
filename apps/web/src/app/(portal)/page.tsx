'use client';

import Link from 'next/link';
import { Card, EmptyState, ErrorState, LoadingState, PageHeading, StatusBadge } from '../../components/ui';
import { useApi } from '../../lib/use-api';
import { formatDate, formatMoney, formatNumber } from '../../lib/format';
import type { DashboardSummary, PageResult, Proposal } from '../../lib/api';

function Metric({ label, value, note, accent = false }: { label: string; value: string; note: string; accent?: boolean }) {
  return <Card className={accent ? 'bg-[#18342e] text-white' : ''}><p className={`text-sm ${accent ? 'text-emerald-50/65' : 'text-slate-500'}`}>{label}</p><p className="mt-3 text-2xl font-bold tracking-tight">{value}</p><p className={`mt-2 text-xs ${accent ? 'text-emerald-50/50' : 'text-slate-400'}`}>{note}</p></Card>;
}

export default function DashboardPage() {
  const summary = useApi<DashboardSummary>('/api/v1/dashboard/summary');
  const pending = useApi<PageResult<Proposal>>('/api/v1/proposals?status=pending&limit=5');
  const accounts = summary.data?.accounts ?? [];
  const totalSpend = accounts.reduce((sum, row) => sum + Number(row.spend || 0), 0);
  const totalConversions = accounts.reduce((sum, row) => sum + Number(row.conversions || 0), 0);
  const totalValue = accounts.reduce((sum, row) => sum + Number(row.value || 0), 0);
  const roas = totalSpend > 0 ? totalValue / totalSpend : 0;
  const currency = accounts[0]?.currency ?? 'THB';

  return <>
    <PageHeading eyebrow="Workspace overview" title="ภาพรวม" description={summary.data ? `ข้อมูลช่วง ${summary.data.range.from} ถึง ${summary.data.range.to}` : 'ภาพรวมประสิทธิภาพและรายการที่ต้องติดตาม'} action={<span className="rounded-full border border-[#dbe4dc] bg-white px-3 py-2 text-xs font-semibold text-slate-600">ข้อมูลจาก API</span>} />
    {summary.loading && <LoadingState label="กำลังโหลดภาพรวม…" />}
    {summary.error && <ErrorState message={summary.error} onRetry={summary.reload} />}
    {summary.data && <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="ค่าใช้จ่าย" value={formatMoney(totalSpend, currency)} note="รวมทุกบัญชีในช่วงที่เลือก" accent />
        <Metric label="Conversions" value={formatNumber(totalConversions, 1)} note="ผลลัพธ์จากข้อมูลที่ sync แล้ว" />
        <Metric label="มูลค่าผลลัพธ์" value={formatMoney(totalValue, currency)} note="Conversion value รวม" />
        <Metric label="ROAS" value={`${formatNumber(roas, 2)}×`} note="มูลค่าผลลัพธ์ ÷ ค่าใช้จ่าย" />
      </div>
      {!accounts.length && <div className="mt-5"><EmptyState title="ยังไม่มีข้อมูล performance" description="Dashboard พร้อมแล้ว แต่ยังไม่มี daily metrics จากบัญชีโฆษณา เมื่อเชื่อมบัญชีและ sync ข้อมูล การ์ดและกราฟจะแสดงผลที่นี่" href="/runs" linkLabel="ดูประวัติการรัน" /></div>}
      {accounts.length > 0 && <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_1fr]"><Card><div className="flex items-start justify-between"><div><h2 className="font-semibold">แนวโน้มรายวัน</h2><p className="mt-1 text-xs text-slate-500">ค่าใช้จ่ายตามวันที่และแพลตฟอร์ม</p></div><span className="rounded-full bg-[#eff5ed] px-2.5 py-1 text-xs font-semibold text-emerald-800">{summary.data.trend.length} วัน</span></div>
        {summary.data.trend.length ? <div className="mt-7 flex h-48 items-end gap-1 border-b border-l border-[#e4eae5] px-2 pb-2">{summary.data.trend.slice(-30).map((point, index, values) => { const peak = Math.max(...values.map((item) => item.spend), 1); return <div key={`${point.date}-${point.platform}`} title={`${point.date}: ${formatMoney(point.spend, currency)}`} className="flex min-w-0 flex-1 items-end justify-center"><div className="w-full max-w-3 rounded-t-sm bg-[#91c954]" style={{ height: `${Math.max(6, (point.spend / peak) * 100)}%` }} /></div>; })}</div> : <p className="mt-8 py-12 text-center text-sm text-slate-400">ยังไม่มี trend data</p>}
        <div className="mt-3 flex justify-between text-[11px] text-slate-400"><span>วันที่เก่ากว่า</span><span>ล่าสุด</span></div></Card>
        <Card><div className="flex items-center justify-between"><div><h2 className="font-semibold">บัญชีโฆษณา</h2><p className="mt-1 text-xs text-slate-500">สรุปตามบัญชี</p></div><span className="text-xs text-slate-400">{accounts.length} บัญชี</span></div><div className="mt-5 divide-y divide-[#edf1ed]">{accounts.slice(0, 5).map((account) => <div key={account.account_id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">{account.account_name || 'บัญชีไม่มีชื่อ'}</p><p className="mt-1 text-xs text-slate-400">{account.platform} · ROAS {formatNumber(account.roas, 2)}×</p></div><p className="shrink-0 text-sm font-semibold">{formatMoney(account.spend, account.currency)}</p></div>)}</div></Card></div>}
      <div className="mt-5"><Card><div className="flex items-center justify-between"><div><h2 className="font-semibold">ข้อเสนอที่รอตัดสินใจ</h2><p className="mt-1 text-xs text-slate-500">รายการที่ API ส่งกลับมาให้ตรวจสอบ</p></div><Link href="/proposals?status=pending" className="text-xs font-semibold text-emerald-800 hover:text-emerald-950">ดูทั้งหมด →</Link></div>
        {pending.loading && <p className="py-6 text-sm text-slate-400">กำลังโหลด…</p>}{pending.error && <p className="py-6 text-sm text-rose-700">โหลดรายการไม่ได้: {pending.error}</p>}{pending.data && !pending.data.items.length && <p className="py-6 text-sm text-slate-400">ไม่มีข้อเสนอที่รอตัดสินใจ</p>}{pending.data?.items.map((proposal) => <Link key={proposal.id} href={`/proposals/${proposal.id}`} className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf1ed] py-3 hover:bg-[#fbfcfb]"><div><p className="font-semibold">{proposal.targetLabel || `${proposal.entityLevel} ${proposal.entityExternalId}`}</p><p className="mt-1 text-xs text-slate-400">{proposal.platform} · {formatDate(proposal.createdAt)}</p></div><StatusBadge value={proposal.status} /></Link>)}</Card></div>
    </>}
  </>;
}