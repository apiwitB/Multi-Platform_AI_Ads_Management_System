'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useApi } from '../../../lib/use-api';
import { formatDate, formatMoney } from '../../../lib/format';
import type { AnalysisRun, PageResult } from '../../../lib/api';
import { EmptyState, ErrorState, LoadingState, PageHeading, PaginationControls, StatusBadge } from '../../../components/ui';
import { ForceRunButton } from '../../../components/force-run';

function RunsContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filterKey = searchParams.toString();
  const applied = new URLSearchParams(filterKey);
  const [platform, setPlatform] = useState(applied.get('platform') ?? '');
  const [cursors, setCursors] = useState<string[]>(['']);
  const [pageIndex, setPageIndex] = useState(0);

  useEffect(() => {
    setPlatform(new URLSearchParams(filterKey).get('platform') ?? '');
    setCursors(['']);
    setPageIndex(0);
  }, [filterKey]);

  const filters = new URLSearchParams();
  if (platform) filters.set('platform', platform);
  filters.set('limit', '25');
  const cursor = cursors[pageIndex] ?? '';
  if (cursor) filters.set('cursor', cursor);
  const { data, error, loading, reload } = useApi<PageResult<AnalysisRun>>(`/api/v1/runs?${filters.toString()}`);

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCursors(['']);
    setPageIndex(0);
    const next = new URLSearchParams();
    if (platform) next.set('platform', platform);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  function nextPage() {
    if (!data?.next_cursor) return;
    const nextCursor = data.next_cursor;
    setCursors((current) => current[pageIndex + 1] ? current : [...current.slice(0, pageIndex + 1), nextCursor]);
    setPageIndex((current) => current + 1);
  }

  return <>
    <PageHeading title="ประวัติการรัน" description="ติดตามผล sync และ analysis รวมถึงสาเหตุที่ข้ามหรือล้มเหลว" action={<ForceRunButton onQueued={reload} />} />
    <form onSubmit={applyFilters} className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4"><label className="grid min-w-48 gap-1.5 text-xs font-semibold text-muted">แพลตฟอร์ม<select value={platform} onChange={(event) => setPlatform(event.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent"><option value="">ทุกแพลตฟอร์ม</option><option value="google">Google</option><option value="meta">Meta</option><option value="tiktok">TikTok</option></select></label><button type="submit" className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-fg hover:bg-primary-hover">ใช้ตัวกรอง</button><button type="button" onClick={() => { setPlatform(''); setCursors(['']); setPageIndex(0); router.replace(pathname); }} className="rounded-lg border border-line-strong px-4 py-2.5 text-xs font-semibold text-fg-2 hover:bg-hover">ล้าง</button></form>
    {loading && <LoadingState label="กำลังโหลดประวัติการรัน…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && !loading && !data.items.length && <EmptyState title="ยังไม่มีประวัติการรัน" description="เมื่อ worker เริ่มวิเคราะห์บัญชี รายการและผลแต่ละ run จะแสดงที่นี่" />}
    {data && !loading && data.items.length > 0 && <div className="overflow-hidden rounded-xl border border-line bg-surface"><div className="flex items-center justify-between border-b border-line px-5 py-4"><div><p className="text-sm font-semibold text-fg">รายการ run</p><p className="mt-1 text-xs text-muted">หน้านี้ {data.items.length} รายการ{data.next_cursor ? ' · ยังมีรายการถัดไป' : ''}</p></div></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-5 py-3 font-semibold">เริ่มเมื่อ</th><th className="px-5 py-3 font-semibold">แพลตฟอร์ม / trigger</th><th className="px-5 py-3 font-semibold">ช่วงข้อมูล</th><th className="px-5 py-3 font-semibold">ผลลัพธ์</th><th className="px-5 py-3 font-semibold">ค่า AI</th><th className="px-5 py-3 font-semibold">สถานะ</th></tr></thead><tbody className="divide-y divide-line">{data.items.map((run) => <tr key={run.id} className="transition hover:bg-hover"><td className="px-5 py-3"><Link href={`/runs/${run.id}`} className="font-semibold text-fg hover:text-accent">{formatDate(run.startedAt)}</Link><p className="mt-1 text-xs text-faint">บัญชี {run.adAccountId.slice(0, 8)}</p></td><td className="px-5 py-3"><p className="font-medium capitalize">{run.platform}</p><p className="mt-1 text-xs text-faint">{run.trigger}</p></td><td className="px-5 py-3 text-xs text-muted">{run.windowFrom} – {run.windowTo}</td><td className="px-5 py-3"><p className="text-sm font-semibold">{run.proposalsCreated} ข้อเสนอ</p><p className="mt-1 text-xs text-faint">{run.candidatesCount} candidates · {run.picksRejected} ไม่ผ่าน</p></td><td className="px-5 py-3 text-sm">{run.aiCostUsd === null ? '—' : formatMoney(run.aiCostUsd, 'USD')}</td><td className="px-5 py-3"><StatusBadge value={run.status} />{(run.error || run.skipReason) && <p className="mt-2 max-w-56 truncate text-xs text-danger" title={run.error || run.skipReason || ''}>{run.error || run.skipReason}</p>}</td></tr>)}</tbody></table></div><PaginationControls page={pageIndex + 1} hasPrevious={pageIndex > 0} hasNext={Boolean(data.next_cursor)} onPrevious={() => setPageIndex((current) => Math.max(0, current - 1))} onNext={nextPage} /></div>}
  </>;
}

export default function RunsPage() {
  return <Suspense fallback={<LoadingState label="กำลังเปิดประวัติการรัน…" />}><RunsContent /></Suspense>;
}