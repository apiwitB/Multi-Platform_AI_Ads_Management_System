'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, ErrorState, JsonPanel, LoadingState, PageHeading, StatusBadge } from '../../../../components/ui';
import { useApi } from '../../../../lib/use-api';
import { formatDate, formatMoney, formatNumber } from '../../../../lib/format';
import type { AnalysisRun } from '../../../../lib/api';

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<AnalysisRun>(`/api/v1/runs/${encodeURIComponent(id)}`);
  return <>
    <Link href="/runs" className="mb-5 inline-flex text-sm font-semibold text-emerald-800 hover:text-emerald-950">← กลับไปประวัติการรัน</Link>
    {loading && <LoadingState label="กำลังโหลดรายละเอียด run…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && <>
      <PageHeading eyebrow={`${data.platform} · ${data.trigger}`} title="รายละเอียดการรัน" description={`${formatDate(data.startedAt)} · ${data.windowFrom} ถึง ${data.windowTo}`} action={<StatusBadge value={data.status} />} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Card><p className="text-xs text-slate-500">Candidates</p><p className="mt-2 text-2xl font-bold">{formatNumber(data.candidatesCount)}</p></Card><Card><p className="text-xs text-slate-500">ข้อเสนอที่สร้าง</p><p className="mt-2 text-2xl font-bold">{formatNumber(data.proposalsCreated)}</p></Card><Card><p className="text-xs text-slate-500">ถูกปฏิเสธ</p><p className="mt-2 text-2xl font-bold">{formatNumber(data.picksRejected)}</p></Card><Card><p className="text-xs text-slate-500">ค่า AI</p><p className="mt-2 text-2xl font-bold">{data.aiCostUsd === null ? '—' : formatMoney(data.aiCostUsd, 'USD')}</p></Card></div>
      {data.summary && <Card className="mt-5"><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">Summary</p><p className="mt-3 whitespace-pre-wrap leading-7">{data.summary}</p></Card>}
      {(data.error || data.skipReason) && <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-5"><p className="font-semibold text-rose-900">{data.skipReason ? 'สาเหตุที่ข้าม' : 'รายละเอียดข้อผิดพลาด'}</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-rose-800">{data.error || data.skipReason}</p></div>}
      <div className="mt-5 grid gap-5 xl:grid-cols-2"><JsonPanel title="Findings" value={data.findings} /><JsonPanel title="Candidates" value={data.candidates} /></div>
      <Card className="mt-5"><h2 className="font-semibold">AI stages</h2>{data.ai_calls?.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left"><thead className="bg-[#f7f9f7] text-xs text-slate-500"><tr><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Model</th><th className="px-3 py-2">Tokens</th><th className="px-3 py-2">Cost</th><th className="px-3 py-2">Result</th></tr></thead><tbody className="divide-y divide-[#edf1ed]">{data.ai_calls.map((call, index) => <tr key={String(call.id ?? index)}><td className="px-3 py-3 text-sm font-semibold">{String(call.stage ?? '—')}</td><td className="px-3 py-3 text-xs text-slate-500">{String(call.model ?? '—')}</td><td className="px-3 py-3 text-xs text-slate-500">{formatNumber(Number(call.inputTokens ?? 0) + Number(call.outputTokens ?? 0))}</td><td className="px-3 py-3 text-xs text-slate-500">{call.costUsd == null ? '—' : formatMoney(String(call.costUsd), 'USD')}</td><td className="px-3 py-3">{call.schemaOk === true ? <StatusBadge value="completed" /> : <StatusBadge value="failed" />}{call.error != null && <p className="mt-1 max-w-64 text-xs text-rose-700">{String(call.error)}</p>}</td></tr>)}</tbody></table></div> : <p className="mt-3 text-sm text-slate-400">run นี้ยังไม่มี AI calls</p>}</Card>
    </>}
  </>;
}