'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, ErrorState, JsonPanel, LoadingState, PageHeading, StatusBadge } from '../../../../components/ui';
import { useApi } from '../../../../lib/use-api';
import { formatDate, formatNumber } from '../../../../lib/format';
import type { Proposal } from '../../../../lib/api';

export default function ProposalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<Proposal>(`/api/v1/proposals/${encodeURIComponent(id)}`);
  return <>
    <Link href="/proposals" className="mb-5 inline-flex text-sm font-semibold text-emerald-800 hover:text-emerald-950">← กลับไปข้อเสนอ</Link>
    {loading && <LoadingState label="กำลังโหลดรายละเอียด…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && <>
      <PageHeading eyebrow={`${data.platform} · ${data.source}`} title={data.targetLabel || `${data.entityLevel} ${data.entityExternalId}`} description={`${data.changeType.replaceAll('_', ' ')} · สร้างเมื่อ ${formatDate(data.createdAt)}`} action={<StatusBadge value={data.status} />} />
      <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]"><Card><p className="text-xs font-bold uppercase tracking-widest text-slate-400">การเปลี่ยนแปลงที่เสนอ</p><div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_1fr]"><div className="rounded-xl bg-[#f6f8f6] p-4"><p className="text-xs text-slate-500">ก่อน</p><pre className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold">{JSON.stringify(data.before, null, 2)}</pre></div><div className="grid place-items-center text-xl text-emerald-700">→</div><div className="rounded-xl bg-[#eff6e9] p-4"><p className="text-xs text-emerald-800">หลัง</p><pre className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold text-emerald-950">{JSON.stringify(data.after, null, 2)}</pre></div></div><div className="mt-5 grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-slate-400">ความมั่นใจ</p><p className="mt-1 font-semibold">{data.confidence === null ? '—' : `${formatNumber(data.confidence)}%`}</p></div><div><p className="text-xs text-slate-400">เปลี่ยนแปลง</p><p className="mt-1 font-semibold">{data.changePct === null ? '—' : `${formatNumber(data.changePct, 2)}%`}</p></div><div><p className="text-xs text-slate-400">หมดอายุ</p><p className="mt-1 text-sm font-semibold">{formatDate(data.expiresAt)}</p></div></div><div className="mt-5 rounded-xl border border-[#e4eae5] p-4"><p className="text-xs font-semibold text-slate-500">เหตุผล</p><p className="mt-2 whitespace-pre-wrap leading-6 text-slate-800">{data.reason || 'ไม่มีเหตุผลแนบมา'}</p></div></Card>
        <div className="space-y-5"><JsonPanel title="หลักฐานประกอบ" value={data.evidence} /><JsonPanel title="Manager review" value={data.managerReview} /></div></div>
      <Card className="mt-5"><h2 className="font-semibold">ประวัติสถานะ</h2>{data.events?.length ? <div className="mt-4 divide-y divide-[#edf1ed]">{data.events.map((event) => <div key={String(event.id)} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{event.fromStatus ? `${event.fromStatus} → ` : ''}{event.toStatus}</p><p className="mt-1 text-xs text-slate-500">{event.actorName || event.actorType}{event.note ? ` · ${event.note}` : ''}</p></div><span className="text-xs text-slate-400">{formatDate(event.at)}</span></div>)}</div> : <p className="mt-3 text-sm text-slate-400">ยังไม่มี event เพิ่มเติม</p>}</Card>
    </>}
  </>;
}