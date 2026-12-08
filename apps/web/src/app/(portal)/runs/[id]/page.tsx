'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, ErrorState, LoadingState, PageHeading, StatusBadge } from '../../../../components/ui';
import { useApi } from '../../../../lib/use-api';
import { displayJson, formatDate, formatMoney, formatNumber, humanize } from '../../../../lib/format';
import type { AnalysisRun } from '../../../../lib/api';

function Findings({ value }: { value: unknown }) {
  const items = Array.isArray(value) ? (value as Array<{ campaign_id?: string; finding?: string; evidence?: string[] }>) : [];
  if (!items.length) return <p className="mt-3 text-sm text-slate-400">ไม่มีข้อสังเกต</p>;
  return <div className="mt-4 divide-y divide-[#edf1ed]">{items.map((f, i) => <div key={i} className="py-3"><p className="text-sm"><span className="font-semibold">แคมเปญ {f.campaign_id ?? '—'}</span> · {f.finding ?? '—'}</p>{f.evidence?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-slate-500">{f.evidence.map((e, j) => <li key={j}>{e}</li>)}</ul> : null}</div>)}</div>;
}

function Candidates({ items }: { items: Array<Record<string, unknown>> }) {
  if (!items.length) return <p className="mt-3 text-sm text-slate-400">รอบนี้ไม่มี candidate</p>;
  return <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="bg-[#f7f9f7] text-xs text-slate-500"><tr><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">ชนิด</th><th className="px-3 py-2">เหตุผลจากกฎ</th><th className="px-3 py-2">ตัวเลข</th></tr></thead>
    <tbody className="divide-y divide-[#edf1ed]">{items.map((c, i) => <tr key={String(c.id ?? i)} className="align-top"><td className="px-3 py-3 font-mono text-xs">{String(c.candidateKey ?? '—')}</td><td className="px-3 py-3 text-xs">{humanize(String(c.kind ?? ''))}</td><td className="px-3 py-3 text-xs text-slate-600">{String(c.why ?? '—')}</td><td className="px-3 py-3"><details><summary className="cursor-pointer text-xs font-semibold text-emerald-800">ดู</summary><pre className="mt-2 max-w-md whitespace-pre-wrap break-words text-[11px] text-slate-600">{displayJson(c.numbers)}</pre></details></td></tr>)}</tbody></table></div>;
}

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
      <Card className="mt-5"><h2 className="font-semibold">ข้อสังเกตจาก AI</h2><Findings value={data.findings} /></Card>
      <Card className="mt-5"><h2 className="font-semibold">Candidates</h2><p className="mt-1 text-xs text-slate-500">ตัวเลือกที่กฎในโค้ดสร้าง AI เลือกได้เฉพาะจากรายการนี้</p><Candidates items={data.candidates ?? []} /></Card>
      <Card className="mt-5"><h2 className="font-semibold">AI stages</h2>{data.ai_calls?.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left"><thead className="bg-[#f7f9f7] text-xs text-slate-500"><tr><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Model</th><th className="px-3 py-2">Tokens</th><th className="px-3 py-2">Cost</th><th className="px-3 py-2">Result</th></tr></thead><tbody className="divide-y divide-[#edf1ed]">{data.ai_calls.map((call, index) => <tr key={String(call.id ?? index)}><td className="px-3 py-3 text-sm font-semibold">{String(call.stage ?? '—')}</td><td className="px-3 py-3 text-xs text-slate-500">{String(call.model ?? '—')}</td><td className="px-3 py-3 text-xs text-slate-500">{formatNumber(Number(call.inputTokens ?? 0) + Number(call.outputTokens ?? 0))}</td><td className="px-3 py-3 text-xs text-slate-500">{call.costUsd == null ? '—' : formatMoney(String(call.costUsd), 'USD')}</td><td className="px-3 py-3">{call.schemaOk === true ? <StatusBadge value="completed" /> : <StatusBadge value="failed" />}{call.error != null && <p className="mt-1 max-w-64 text-xs text-rose-700">{String(call.error)}</p>}</td></tr>)}</tbody></table></div> : <p className="mt-3 text-sm text-slate-400">run นี้ยังไม่มี AI calls</p>}</Card>
    </>}
  </>;
}