'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Card, ErrorState, LoadingState, PageHeading, StatusBadge } from '../../../../components/ui';
import { AiOutputToggle, DecisionTrace } from '../../../../components/decision-trace';
import { useApi } from '../../../../lib/use-api';
import { displayJson, formatDate, formatMoney, formatNumber, humanize } from '../../../../lib/format';
import { apiRequest } from '../../../../lib/api';
import type { AnalysisRun, TraceCandidate } from '../../../../lib/api';

function Findings({ value }: { value: unknown }) {
  const items = Array.isArray(value) ? (value as Array<{ campaign_id?: string; finding?: string; evidence?: string[] }>) : [];
  if (!items.length) return <p className="mt-3 text-sm text-faint">ไม่มีข้อสังเกต</p>;
  return <div className="mt-4 divide-y divide-line">{items.map((f, i) => <div key={i} className="py-3"><p className="text-sm"><span className="font-semibold">แคมเปญ {f.campaign_id ?? '—'}</span> · {f.finding ?? '—'}</p>{f.evidence?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-muted">{f.evidence.map((e, j) => <li key={j}>{e}</li>)}</ul> : null}</div>)}</div>;
}

function Candidates({ items }: { items: TraceCandidate[] }) {
  if (!items.length) return <p className="mt-3 text-sm text-faint">รอบนี้ไม่มี candidate</p>;
  return <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">ชนิด</th><th className="px-3 py-2">เหตุผลจากกฎ</th><th className="px-3 py-2">ตัวเลข</th></tr></thead>
    <tbody className="divide-y divide-line">{items.map((c, i) => <tr key={String(c.id ?? i)} className="align-top"><td className="px-3 py-3 font-mono text-xs">{String(c.candidateKey ?? '—')}</td><td className="px-3 py-3 text-xs">{humanize(String(c.kind ?? ''))}</td><td className="px-3 py-3 text-xs text-fg-2">{String(c.why ?? '—')}</td><td className="px-3 py-3"><details><summary className="cursor-pointer text-xs font-semibold text-accent">ดู</summary><pre className="mt-2 max-w-md whitespace-pre-wrap break-words text-[11px] text-fg-2">{displayJson(c.numbers)}</pre></details></td></tr>)}</tbody></table></div>;
}

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<AnalysisRun>(`/api/v1/runs/${encodeURIComponent(id)}`);
  // AI answers are large, so they are fetched once on the first "ดูคำตอบ" click and cached here for every row.
  const [outputs, setOutputs] = useState<Record<string, unknown> | null>(null);
  async function loadOutputs(runId: string) {
    const full = await apiRequest<AnalysisRun>(`/api/v1/runs/${encodeURIComponent(runId)}?include=output`);
    setOutputs(Object.fromEntries((full.ai_calls ?? []).map((c) => [String(c.id), c.output ?? null])));
  }
  return <>
    <Link href="/runs" className="mb-5 inline-flex text-sm font-semibold text-accent hover:text-fg">← กลับไปประวัติการรัน</Link>
    {loading && <LoadingState label="กำลังโหลดรายละเอียด run…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && <>
      <PageHeading title="รายละเอียดการรัน" description={`${data.platform} · ${data.trigger} · ${formatDate(data.startedAt)} · ${data.windowFrom} ถึง ${data.windowTo}`} action={<StatusBadge value={data.status} />} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Card><p className="text-xs text-muted">Candidates</p><p className="mt-2 text-2xl font-semibold">{formatNumber(data.candidatesCount)}</p></Card><Card><p className="text-xs text-muted">ข้อเสนอที่สร้าง</p><p className="mt-2 text-2xl font-semibold">{formatNumber(data.proposalsCreated)}</p></Card><Card><p className="text-xs text-muted">ถูกปฏิเสธ</p><p className="mt-2 text-2xl font-semibold">{formatNumber(data.picksRejected)}</p></Card><Card><p className="text-xs text-muted">ค่า AI</p><p className="mt-2 text-2xl font-semibold">{data.aiCostUsd === null ? '—' : formatMoney(data.aiCostUsd, 'USD')}</p></Card></div>
      {data.summary && <Card className="mt-5"><p className="text-sm font-semibold text-fg">Summary</p><p className="mt-3 whitespace-pre-wrap leading-7">{data.summary}</p></Card>}
      {(data.error || data.skipReason) && <div className="mt-5 rounded-xl border border-danger/25 bg-danger-soft p-5"><p className="font-semibold text-danger">{data.skipReason ? 'สาเหตุที่ข้าม' : 'รายละเอียดข้อผิดพลาด'}</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-danger">{data.error || data.skipReason}</p></div>}
      <Card className="mt-5"><h2 className="font-semibold">ข้อสังเกตจาก AI</h2><Findings value={data.findings} /></Card>
      {data.funnel && <DecisionTrace funnel={data.funnel} candidates={data.candidates ?? []} />}
      <Card className="mt-5"><h2 className="font-semibold">Candidates</h2><p className="mt-1 text-xs text-muted">ตัวเลือกที่กฎในโค้ดสร้าง AI เลือกได้เฉพาะจากรายการนี้</p><Candidates items={data.candidates ?? []} /></Card>
      <Card className="mt-5"><h2 className="font-semibold">AI stages</h2>{data.ai_calls?.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Model</th><th className="px-3 py-2">Tokens</th><th className="px-3 py-2">Cost</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">คำตอบ</th></tr></thead><tbody className="divide-y divide-line">{data.ai_calls.map((call, index) => <tr key={String(call.id ?? index)}><td className="px-3 py-3 text-sm font-semibold">{String(call.stage ?? '—')}</td><td className="px-3 py-3 text-xs text-muted">{String(call.model ?? '—')}</td><td className="px-3 py-3 text-xs text-muted">{formatNumber(Number(call.inputTokens ?? 0) + Number(call.outputTokens ?? 0))}</td><td className="px-3 py-3 text-xs text-muted">{call.costUsd == null ? '—' : formatMoney(String(call.costUsd), 'USD')}</td><td className="px-3 py-3">{call.schemaOk === true ? <StatusBadge value="completed" /> : <StatusBadge value="failed" />}{call.error != null && <p className="mt-1 max-w-64 text-xs text-danger">{String(call.error)}</p>}</td><td className="px-3 py-3"><AiOutputToggle runId={data.id} callId={String(call.id)} outputs={outputs} onLoad={loadOutputs} /></td></tr>)}</tbody></table></div> : <p className="mt-3 text-sm text-faint">run นี้ยังไม่มี AI calls</p>}</Card>
    </>}
  </>;
}