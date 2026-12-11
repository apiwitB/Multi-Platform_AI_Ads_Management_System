'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { EmptyState, ErrorState, LoadingState, PageHeading, PaginationControls } from '../../../components/ui';
import { useApi } from '../../../lib/use-api';
import { formatDate } from '../../../lib/format';
import type { AdAccount, PageResult } from '../../../lib/api';

function AccountsContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filterKey = searchParams.toString();
  const applied = new URLSearchParams(filterKey);
  const [platform, setPlatform] = useState(applied.get('platform') ?? '');
  const [enabled, setEnabled] = useState(applied.get('enabled') ?? '');
  const [isTest, setIsTest] = useState(applied.get('is_test') ?? '');
  const [cursors, setCursors] = useState<string[]>(['']);
  const [pageIndex, setPageIndex] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(filterKey);
    setPlatform(params.get('platform') ?? '');
    setEnabled(params.get('enabled') ?? '');
    setIsTest(params.get('is_test') ?? '');
    setCursors(['']);
    setPageIndex(0);
  }, [filterKey]);

  const filters = new URLSearchParams();
  if (platform) filters.set('platform', platform);
  if (enabled) filters.set('enabled', enabled);
  if (isTest) filters.set('is_test', isTest);
  filters.set('limit', '25');
  const cursor = cursors[pageIndex] ?? '';
  if (cursor) filters.set('cursor', cursor);
  const { data, error, loading, reload } = useApi<PageResult<AdAccount>>(`/api/v1/accounts?${filters.toString()}`);

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (platform) next.set('platform', platform);
    if (enabled) next.set('enabled', enabled);
    if (isTest) next.set('is_test', isTest);
    setCursors(['']);
    setPageIndex(0);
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
    <PageHeading title="บัญชีโฆษณา" description="บัญชีในองค์กร พร้อมสถานะและชนิดบัญชี โดยไม่แสดงข้อมูล credential" />
    <form onSubmit={applyFilters} className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
      <label className="grid min-w-44 gap-1.5 text-xs font-semibold text-muted">แพลตฟอร์ม<select value={platform} onChange={(event) => setPlatform(event.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent"><option value="">ทุกแพลตฟอร์ม</option><option value="google">Google</option><option value="meta">Meta</option><option value="tiktok">TikTok</option></select></label>
      <label className="grid min-w-40 gap-1.5 text-xs font-semibold text-muted">สถานะ<select value={enabled} onChange={(event) => setEnabled(event.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent"><option value="">ทั้งหมด</option><option value="true">เปิดใช้งาน</option><option value="false">ปิดใช้งาน</option></select></label>
      <label className="grid min-w-40 gap-1.5 text-xs font-semibold text-muted">ชนิดบัญชี<select value={isTest} onChange={(event) => setIsTest(event.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent"><option value="">ทั้งหมด</option><option value="true">บัญชีทดสอบ</option><option value="false">บัญชีจริง</option></select></label>
      <div className="flex gap-2"><button type="submit" className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-fg hover:bg-primary-hover">ใช้ตัวกรอง</button><button type="button" onClick={() => { setPlatform(''); setEnabled(''); setIsTest(''); setCursors(['']); setPageIndex(0); router.replace(pathname); }} className="rounded-lg border border-line-strong px-4 py-2.5 text-xs font-semibold text-fg-2 hover:bg-hover">ล้าง</button></div>
    </form>
    {loading && <LoadingState label="กำลังโหลดบัญชี…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && !loading && !data.items.length && <EmptyState title="ไม่พบบัญชีโฆษณา" description="บัญชีที่เชื่อมกับองค์กรจะแสดงที่นี่ พร้อมป้ายแยกบัญชีทดสอบและบัญชีจริง" />}
    {data && !loading && data.items.length > 0 && <div className="overflow-hidden rounded-xl border border-line bg-surface"><div className="flex items-center justify-between border-b border-line px-5 py-4"><div><p className="text-sm font-semibold text-fg">บัญชีในองค์กร</p><p className="mt-1 text-xs text-muted">หน้านี้ {data.items.length} บัญชี{data.next_cursor ? ' · ยังมีรายการถัดไป' : ''}</p></div></div><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-5 py-3 font-semibold">บัญชี</th><th className="px-5 py-3 font-semibold">แพลตฟอร์ม</th><th className="px-5 py-3 font-semibold">สกุลเงิน / เขตเวลา</th><th className="px-5 py-3 font-semibold">ชนิดบัญชี</th><th className="px-5 py-3 font-semibold">สถานะ</th><th className="px-5 py-3 font-semibold">เพิ่มเมื่อ</th></tr></thead><tbody className="divide-y divide-line">{data.items.map((account) => <tr key={account.id} className="hover:bg-hover"><td className="px-5 py-3"><p className="font-semibold text-fg">{account.name || 'บัญชีไม่มีชื่อ'}</p><p className="mt-1 text-xs text-faint">{account.externalId}</p></td><td className="px-5 py-3 text-sm font-medium capitalize">{account.platform}</td><td className="px-5 py-3"><p className="text-sm">{account.currency}</p><p className="mt-1 text-xs text-faint">{account.timezone}</p></td><td className="px-5 py-3">{account.isTest ? <span className="rounded-full bg-info-soft px-2.5 py-1 text-xs font-semibold text-info">บัญชีทดสอบ</span> : <span className="rounded-full bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning">บัญชีจริง</span>}</td><td className="px-5 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${account.enabled ? 'bg-success-soft text-accent ring-success/20' : 'bg-subtle text-fg-2 ring-line'}`}>{account.enabled ? '\u0e40\u0e1b\u0e34\u0e14\u0e43\u0e0a\u0e49\u0e07\u0e32\u0e19' : '\u0e1b\u0e34\u0e14\u0e43\u0e0a\u0e49\u0e07\u0e32\u0e19'}</span></td><td className="px-5 py-3 text-xs text-muted">{formatDate(account.createdAt)}</td></tr>)}</tbody></table></div><PaginationControls page={pageIndex + 1} hasPrevious={pageIndex > 0} hasNext={Boolean(data.next_cursor)} onPrevious={() => setPageIndex((current) => Math.max(0, current - 1))} onNext={nextPage} /></div>}
  </>;
}

export default function AccountsPage() {
  return <Suspense fallback={<LoadingState label="กำลังเปิดรายการบัญชี…" />}><AccountsContent /></Suspense>;
}