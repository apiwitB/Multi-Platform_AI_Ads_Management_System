'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useApi } from '../../../../lib/use-api';
import { formatDate } from '../../../../lib/format';
import type { TrackRecord, TrGroup } from '../../../../lib/api';
import { Card, EmptyState, ErrorState, LoadingState, PageHeading } from '../../../../components/ui';

const VERDICT_LABEL: Record<string, string> = { improved: 'ดีขึ้น', neutral: 'เท่าเดิม', worse: 'แย่ลง', insufficient: 'ข้อมูลไม่พอ' };
const WAITING = ['draft', 'pending'];
const IN_FLIGHT = ['approved', 'executing'];
const NOT_APPLIED = ['failed', 'stale', 'rejected', 'expired', 'cancelled'];
const STATUS_LABEL: Record<string, string> = { draft: 'ร่าง', pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', failed: 'ล้มเหลว', stale: 'ค่าเปลี่ยนไปแล้ว', rejected: 'ถูกปฏิเสธ', expired: 'หมดอายุ', cancelled: 'ยกเลิก' };

const sum = (g: TrGroup, keys: string[]) => keys.reduce((n, k) => n + (g.statuses[k] ?? 0), 0);
const verdicts = (g: TrGroup) => g.improved + g.neutral + g.worse;
/** Rule 6: always show the counts behind a percentage; counts only when the percentage is null. */
const ratio = (count: number, pct: number | null, n: number) => (pct === null ? `${count}/${n}` : `${pct}% (${count}/${n})`);

function Tile({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-2xl font-semibold text-fg">{value}</p></div>;
}

const selectClass = 'rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent';

export default function AiTrackRecordPage() {
  const [platform, setPlatform] = useState('');
  const [days, setDays] = useState('90');
  const query = new URLSearchParams({ days });
  if (platform) query.set('platform', platform);
  const { data, error, loading, reload } = useApi<TrackRecord>(`/api/v1/insights/ai-track-record?${query.toString()}`);

  return <>
    <PageHeading title="ผลงาน AI" description="สรุปคำขอปรับที่ AI เสนอ และผลที่วัดได้หลัง apply" />
    <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
      <label className="grid min-w-48 gap-1.5 text-xs font-semibold text-muted">แพลตฟอร์ม<select value={platform} onChange={(e) => setPlatform(e.target.value)} className={selectClass}><option value="">ทุกแพลตฟอร์ม</option><option value="google">Google</option><option value="tiktok">TikTok</option><option value="meta">Meta</option></select></label>
      <label className="grid min-w-40 gap-1.5 text-xs font-semibold text-muted">ช่วงเวลา<select value={days} onChange={(e) => setDays(e.target.value)} className={selectClass}><option value="30">30 วัน</option><option value="90">90 วัน</option><option value="180">180 วัน</option></select></label>
    </div>
    {loading && <LoadingState label="กำลังโหลดผลงาน AI…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && !loading && data.totals.total === 0 && <EmptyState title="ยังไม่มีคำขอปรับจาก AI ในช่วงนี้" description="เมื่อ AI เสนอการปรับและมีการ apply ผลที่วัดได้จะแสดงที่นี่" />}
    {data && !loading && data.totals.total > 0 && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="คำขอปรับจาก AI" value={data.totals.total} />
        <Tile label="Apply แล้ว" value={data.totals.applied} />
        <Tile label="ดีขึ้น" value={ratio(data.totals.improved, data.totals.improvedPct, verdicts(data.totals))} />
        <Tile label="แย่ลง" value={ratio(data.totals.worse, data.totals.worsePct, verdicts(data.totals))} />
      </div>
      <p className="mt-3 text-xs text-muted">ข้อมูลไม่พอ {data.totals.insufficient} · มีการเปลี่ยนอื่นทับช่วงวัด {data.totals.confounded} · ถูก undo {data.totals.undone}</p>
      {data.totals.measured === 0 && <p className="mt-2 text-xs text-muted">ผลวัดจะมาหลัง apply 7 และ 14 วัน</p>}
      <Card className="mt-5"><h2 className="font-semibold">แยกตามแพลตฟอร์มและประเภทการเปลี่ยน</h2>
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[860px] text-left text-sm"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-3 py-2 font-semibold">แพลตฟอร์ม / ประเภท</th><th className="px-3 py-2 text-right font-semibold">รอ</th><th className="px-3 py-2 text-right font-semibold">กำลังดำเนินการ</th><th className="px-3 py-2 text-right font-semibold">Apply</th><th className="px-3 py-2 text-right font-semibold">ไม่ได้ apply</th><th className="px-3 py-2 text-right font-semibold">วัดผล</th><th className="px-3 py-2 text-right font-semibold">ดีขึ้น</th><th className="px-3 py-2 text-right font-semibold">เท่าเดิม</th><th className="px-3 py-2 text-right font-semibold">แย่ลง</th><th className="px-3 py-2 text-right font-semibold">ข้อมูลไม่พอ</th></tr></thead>
          <tbody className="divide-y divide-line">{data.groups.map((g) => {
            const notApplied = sum(g, NOT_APPLIED);
            const detail = NOT_APPLIED.filter((s) => (g.statuses[s] ?? 0) > 0).map((s) => `${STATUS_LABEL[s] ?? s} ${g.statuses[s]}`).join(' · ');
            return <tr key={`${g.platform}/${g.changeType}`}><td className="px-3 py-3"><p className="font-medium capitalize">{g.platform}</p><p className="mt-0.5 text-xs text-faint">{g.changeType.replaceAll('_', ' ')}</p></td><td className="px-3 py-3 text-right">{sum(g, WAITING)}</td><td className="px-3 py-3 text-right">{sum(g, IN_FLIGHT)}</td><td className="px-3 py-3 text-right">{g.applied}</td><td className="px-3 py-3 text-right" title={detail || undefined}>{notApplied}</td><td className="px-3 py-3 text-right">{g.measured}</td><td className="px-3 py-3 text-right">{g.improved}</td><td className="px-3 py-3 text-right">{g.neutral}</td><td className="px-3 py-3 text-right">{g.worse}</td><td className="px-3 py-3 text-right">{g.insufficient}</td></tr>;
          })}</tbody></table></div></Card>
      <Card className="mt-5"><h2 className="font-semibold">วัดผลล่าสุด</h2>
        {data.latest.length ? <div className="mt-4 divide-y divide-line">{data.latest.map((l) => <div key={`${l.proposalId}`} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><Link href={`/proposals/${l.proposalId}`} className="text-sm font-semibold text-fg hover:text-accent">{l.targetLabel || l.proposalId.slice(0, 8)}</Link><p className="mt-1 text-xs text-muted">{l.platform} · {l.changeType.replaceAll('_', ' ')} · วัดวันที่ {l.dayOffset} · {formatDate(l.measuredAt)}</p></div><div className="flex items-center gap-2"><span className="text-sm font-medium">{VERDICT_LABEL[l.verdict] ?? l.verdict}</span>{l.confounded && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning ring-1 ring-inset ring-warning/25">ทับช่วงวัด</span>}</div></div>)}</div> : <p className="mt-3 text-sm text-faint">ยังไม่มีผลวัด</p>}
      </Card>
    </>}
  </>;
}
