'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, ErrorState, LoadingState, PageHeading, StatusBadge } from '../../../../components/ui';
import { useApi } from '../../../../lib/use-api';
import { displayJson, formatDate, formatMoney, formatNumber } from '../../../../lib/format';
import type { Measurement, Proposal } from '../../../../lib/api';

const VERDICT: Record<Measurement['verdict'], { label: string; style: string }> = {
  improved: { label: 'ดีขึ้น', style: 'bg-success-soft text-accent ring-success/20' },
  neutral: { label: 'ใกล้เดิม', style: 'bg-subtle text-fg-2 ring-line' },
  worse: { label: 'แย่ลง', style: 'bg-danger-soft text-danger ring-danger/20' },
  insufficient: { label: 'ข้อมูลไม่พอสรุป', style: 'bg-warning-soft text-warning ring-warning/25' },
};

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${formatNumber(v, 1)}%`);

function Evidence({ items }: { items: unknown[] }) {
  const rows = items.filter((i): i is { label: unknown; value: unknown } => typeof i === 'object' && i !== null && 'label' in i);
  if (!items.length) return <p className="mt-3 text-sm text-faint">ไม่มีหลักฐานแนบ</p>;
  if (rows.length !== items.length) return <pre className="mt-3 whitespace-pre-wrap text-xs text-fg-2">{displayJson(items)}</pre>;
  return <dl className="mt-3 divide-y divide-line">{rows.map((r, i) => <div key={i} className="flex flex-wrap justify-between gap-3 py-2.5"><dt className="text-sm text-muted">{String(r.label)}</dt><dd className="text-sm font-semibold text-fg">{String(r.value)}</dd></div>)}</dl>;
}

interface Review { verdict?: string; confidence?: number; why?: string }

function ManagerReview({ value }: { value: unknown }) {
  if (!value || typeof value !== 'object') return <p className="mt-3 text-sm text-faint">ไม่มีการรีวิว</p>;
  const reviews: Review[] = Array.isArray((value as { reviews?: unknown }).reviews) ? (value as { reviews: Review[] }).reviews : [value as Review];
  return <div className="mt-3 space-y-3">{reviews.map((r, i) => <div key={i} className="rounded-xl bg-subtle p-3"><p className="text-sm font-semibold">{r.verdict === 'approve' ? 'ผ่าน' : r.verdict === 'reject' ? 'ไม่ผ่าน' : r.verdict ?? '—'}{r.confidence !== undefined && <span className="font-normal text-muted"> · มั่นใจ {formatNumber(r.confidence)}%</span>}</p>{r.why && <p className="mt-1 text-sm leading-6 text-fg-2">{r.why}</p>}</div>)}</div>;
}

function Measurements({ items, status }: { items: Measurement[]; status: string }) {
  if (!items.length) return <p className="mt-3 text-sm text-faint">{status === 'applied' ? 'ยังไม่ถึงวันวัดผล (วัดหลังแก้ 7 และ 14 วัน)' : 'วัดผลเฉพาะรายการที่นำไปใช้แล้ว'}</p>;
  return <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-3 py-2">วัน</th><th className="px-3 py-2">ผล</th><th className="px-3 py-2">ช่วงก่อน → หลัง</th><th className="px-3 py-2 text-right">{items[0]!.metric === 'roas' ? 'ROAS' : 'CPA'}</th><th className="px-3 py-2 text-right">Conversions</th><th className="px-3 py-2 text-right">ค่าใช้จ่าย</th></tr></thead>
    <tbody className="divide-y divide-line">{items.map((m) => <tr key={m.id}>
      <td className="px-3 py-3 font-semibold">วันที่ {m.dayOffset}</td>
      <td className="px-3 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${VERDICT[m.verdict].style}`}>{VERDICT[m.verdict].label}</span>{m.delta.confounded && <p className="mt-1 text-xs text-warning">มีการปรับอื่นในแคมเปญเดียวกันช่วงนี้ ผลอาจปน</p>}</td>
      <td className="px-3 py-3 text-xs text-muted">{m.baseline.from}–{m.baseline.to} → {m.after.from}–{m.after.to}</td>
      <td className="px-3 py-3 text-right">{m.metric === 'roas' ? `${formatNumber(m.baseline.roas, 2)} → ${formatNumber(m.after.roas, 2)}` : `${m.baseline.cpa === null ? '—' : formatMoney(m.baseline.cpa)} → ${m.after.cpa === null ? '—' : formatMoney(m.after.cpa)}`} <span className="text-xs text-muted">({pct(m.metric === 'roas' ? m.delta.roas : m.delta.cpa)})</span></td>
      <td className="px-3 py-3 text-right">{formatNumber(m.baseline.conversions, 1)} → {formatNumber(m.after.conversions, 1)}</td>
      <td className="px-3 py-3 text-right">{pct(m.delta.spend)}</td>
    </tr>)}</tbody></table>
    <p className="mt-3 text-xs text-muted">เทียบ 7 วันก่อนแก้กับ 7 วันหลังแก้ ระดับแคมเปญ ผลนี้เป็นข้อสังเกต ไม่ได้พิสูจน์ว่าการปรับเป็นสาเหตุ</p></div>;
}

export default function ProposalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<Proposal>(`/api/v1/proposals/${encodeURIComponent(id)}`);
  return <>
    <Link href="/proposals" className="mb-5 inline-flex text-sm font-semibold text-accent hover:text-fg">← กลับไปข้อเสนอ</Link>
    {loading && <LoadingState label="กำลังโหลดรายละเอียด…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && <>
      <PageHeading title={data.targetLabel || `${data.entityLevel} ${data.entityExternalId}`} description={`${data.platform} · ${data.source} · ${data.changeType.replaceAll('_', ' ')} · สร้างเมื่อ ${formatDate(data.createdAt)}`} action={<StatusBadge value={data.status} />} />
      <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]"><Card><p className="text-sm font-semibold text-fg">การเปลี่ยนแปลงที่เสนอ</p><div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_1fr]"><div className="rounded-xl bg-subtle p-4"><p className="text-xs text-muted">ก่อน</p><pre className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold">{displayJson(data.before)}</pre></div><div className="grid place-items-center text-xl text-accent">→</div><div className="rounded-xl bg-accent-soft p-4"><p className="text-xs text-accent">หลัง</p><pre className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold text-accent">{displayJson(data.after)}</pre></div></div><div className="mt-5 grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-faint">ความมั่นใจ</p><p className="mt-1 font-semibold">{data.confidence === null ? '—' : `${formatNumber(data.confidence)}%`}</p></div><div><p className="text-xs text-faint">เปลี่ยนแปลง</p><p className="mt-1 font-semibold">{data.changePct === null ? '—' : `${formatNumber(data.changePct, 2)}%`}</p></div><div><p className="text-xs text-faint">หมดอายุ</p><p className="mt-1 text-sm font-semibold">{formatDate(data.expiresAt)}</p></div></div>{data.track_record && <p className="mt-3 text-xs text-muted">{data.track_record.measured === 0 ? 'ยังไม่มีประวัติ' : `การเปลี่ยนแบบนี้ที่ผ่านมา: วัดผล ${data.track_record.measured} ครั้ง ดีขึ้น ${data.track_record.improved} เท่าเดิม ${data.track_record.neutral} แย่ลง ${data.track_record.worse}${data.track_record.insufficient > 0 ? ` ข้อมูลไม่พอ ${data.track_record.insufficient}` : ''}`}</p>}<div className="mt-5 rounded-xl border border-line p-4"><p className="text-xs font-semibold text-muted">เหตุผล</p><p className="mt-2 whitespace-pre-wrap leading-6 text-fg">{data.reason || 'ไม่มีเหตุผลแนบมา'}</p></div></Card>
        <div className="space-y-5"><Card><h2 className="font-semibold">หลักฐานประกอบ</h2><Evidence items={data.evidence ?? []} /></Card><Card><h2 className="font-semibold">Manager review</h2><ManagerReview value={data.managerReview} /></Card></div></div>
      <Card className="mt-5"><h2 className="font-semibold">ผลหลังปรับ</h2><Measurements items={data.measurements ?? []} status={data.status} /></Card>
      <Card className="mt-5"><h2 className="font-semibold">ประวัติสถานะ</h2>{data.events?.length ? <div className="mt-4 divide-y divide-line">{data.events.map((event) => <div key={String(event.id)} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{event.fromStatus ? `${event.fromStatus} → ` : ''}{event.toStatus}</p><p className="mt-1 text-xs text-muted">{event.actorName || event.actorType}{event.note ? ` · ${event.note}` : ''}</p></div><span className="text-xs text-faint">{formatDate(event.at)}</span></div>)}</div> : <p className="mt-3 text-sm text-faint">ยังไม่มี event เพิ่มเติม</p>}</Card>
    </>}
  </>;
}
