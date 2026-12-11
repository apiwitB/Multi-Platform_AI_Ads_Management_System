'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { EmptyState, ErrorState, LoadingState, PageHeading, PaginationControls, StatusBadge } from '../../../components/ui';
import { useApi } from '../../../lib/use-api';
import { formatDate, formatNumber } from '../../../lib/format';
import type { PageResult, Proposal } from '../../../lib/api';

const statuses = [
  ['', 'ทุกสถานะ'], ['draft', 'ฉบับร่าง'], ['pending', 'รอตัดสินใจ'], ['approved', 'อนุมัติแล้ว'],
  ['executing', 'กำลังทำงาน'], ['applied', 'นำไปใช้แล้ว'], ['failed', 'ไม่สำเร็จ'], ['stale', 'ข้อมูลเปลี่ยน'],
  ['rejected', 'ไม่อนุมัติ'], ['expired', 'หมดอายุ'], ['cancelled', 'ยกเลิก'],
] as const;

function ProposalsContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filterKey = searchParams.toString();
  const applied = new URLSearchParams(filterKey);
  const [status, setStatus] = useState(applied.get('status') ?? '');
  const [platform, setPlatform] = useState(applied.get('platform') ?? '');
  const [account, setAccount] = useState(applied.get('account') ?? '');
  const [from, setFrom] = useState(applied.get('from') ?? '');
  const [to, setTo] = useState(applied.get('to') ?? '');
  const [cursors, setCursors] = useState<string[]>(['']);
  const [pageIndex, setPageIndex] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(filterKey);
    setStatus(params.get('status') ?? '');
    setPlatform(params.get('platform') ?? '');
    setAccount(params.get('account') ?? '');
    setFrom(params.get('from') ?? '');
    setTo(params.get('to') ?? '');
    setCursors(['']);
    setPageIndex(0);
  }, [filterKey]);

  const filters = new URLSearchParams();
  if (status) filters.set('status', status);
  if (platform) filters.set('platform', platform);
  if (account.trim()) filters.set('account', account.trim());
  if (from) filters.set('from', from);
  if (to) filters.set('to', to);
  filters.set('limit', '25');
  const cursor = cursors[pageIndex] ?? '';
  if (cursor) filters.set('cursor', cursor);
  const { data, error, loading, reload } = useApi<PageResult<Proposal>>(`/api/v1/proposals?${filters.toString()}`);

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (status) next.set('status', status);
    if (platform) next.set('platform', platform);
    if (account.trim()) next.set('account', account.trim());
    if (from) next.set('from', from);
    if (to) next.set('to', to);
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
    <PageHeading title="คำขอปรับ" description="ตรวจเหตุผล หลักฐาน และสถานะของข้อเสนอจากระบบ" />
    <form onSubmit={applyFilters} className="mb-5 grid gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 xl:grid-cols-6">
      <label className="grid gap-1.5 text-xs font-semibold text-muted">สถานะ<select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent">{statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="grid gap-1.5 text-xs font-semibold text-muted">แพลตฟอร์ม<select value={platform} onChange={(event) => setPlatform(event.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg outline-none focus:border-accent"><option value="">ทุกแพลตฟอร์ม</option><option value="google">Google</option><option value="meta">Meta</option><option value="tiktok">TikTok</option></select></label>
      <label className="grid gap-1.5 text-xs font-semibold text-muted xl:col-span-2">รหัสบัญชี<input value={account} onChange={(event) => setAccount(event.target.value)} placeholder="UUID ของบัญชี (ไม่บังคับ)" className="min-w-0 rounded-lg border border-line-strong px-3 py-2.5 text-sm font-normal text-fg outline-none placeholder:text-faint focus:border-accent" /></label>
      <label className="grid gap-1.5 text-xs font-semibold text-muted">ตั้งแต่วันที่<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="rounded-lg border border-line-strong px-3 py-2.5 text-sm font-normal text-fg outline-none focus:border-accent" /></label>
      <label className="grid gap-1.5 text-xs font-semibold text-muted">ถึงวันที่<input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="rounded-lg border border-line-strong px-3 py-2.5 text-sm font-normal text-fg outline-none focus:border-accent" /></label>
      <div className="flex items-end gap-2 sm:col-span-2 xl:col-span-6"><button type="submit" className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-fg hover:bg-primary-hover">ใช้ตัวกรอง</button><button type="button" onClick={() => { setStatus(''); setPlatform(''); setAccount(''); setFrom(''); setTo(''); setCursors(['']); setPageIndex(0); router.replace(pathname); }} className="rounded-lg border border-line-strong px-4 py-2.5 text-xs font-semibold text-fg-2 hover:bg-hover">ล้าง</button></div>
    </form>
    {loading && <LoadingState label="กำลังโหลดข้อเสนอ…" />}{error && <ErrorState message={error} onRetry={reload} />}
    {data && !loading && !data.items.length && <EmptyState title="ไม่พบข้อเสนอ" description="ลองเปลี่ยนตัวกรอง หรือกลับไปดูทุกสถานะ" />}
    {data && !loading && data.items.length > 0 && <div className="overflow-hidden rounded-xl border border-line bg-surface"><div className="flex items-center justify-between border-b border-line px-5 py-4"><div><p className="text-sm font-semibold text-fg">รายการข้อเสนอ</p><p className="mt-1 text-xs text-muted">หน้านี้ {data.items.length} รายการ{data.next_cursor ? ' · ยังมีรายการถัดไป' : ''}</p></div></div><div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left"><thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-5 py-3 font-semibold">ข้อเสนอ</th><th className="px-5 py-3 font-semibold">แพลตฟอร์ม / แหล่งที่มา</th><th className="px-5 py-3 font-semibold">การเปลี่ยนแปลง</th><th className="px-5 py-3 font-semibold">ความมั่นใจ</th><th className="px-5 py-3 font-semibold">วันที่</th><th className="px-5 py-3 font-semibold">สถานะ</th></tr></thead><tbody className="divide-y divide-line">{data.items.map((proposal) => <tr key={proposal.id} className="transition hover:bg-hover"><td className="px-5 py-3"><Link href={`/proposals/${proposal.id}`} className="font-semibold text-fg hover:text-accent">{proposal.targetLabel || `${proposal.entityLevel} ${proposal.entityExternalId}`}</Link><p className="mt-1 text-xs text-faint">{proposal.changeType.replaceAll('_', ' ')} · {proposal.entityLevel}</p></td><td className="px-5 py-3"><p className="text-sm font-medium capitalize">{proposal.platform}</p><p className="mt-1 text-xs text-faint">{proposal.source}</p></td><td className="px-5 py-3"><p className="text-xs text-muted">{JSON.stringify(proposal.before)}</p><p className="mt-1 text-sm font-semibold text-accent">→ {JSON.stringify(proposal.after)}</p>{proposal.changePct !== null && <p className="mt-1 text-xs text-faint">{formatNumber(proposal.changePct, 2)}%</p>}</td><td className="px-5 py-3 text-sm">{proposal.confidence === null ? '—' : `${proposal.confidence}%`}</td><td className="px-5 py-3 text-xs text-muted">{formatDate(proposal.createdAt)}</td><td className="px-5 py-3"><StatusBadge value={proposal.status} /></td></tr>)}</tbody></table></div><PaginationControls page={pageIndex + 1} hasPrevious={pageIndex > 0} hasNext={Boolean(data.next_cursor)} onPrevious={() => setPageIndex((current) => Math.max(0, current - 1))} onNext={nextPage} /><p className="border-t border-line px-5 py-3 text-xs text-faint">การอนุมัติข้อเสนอทำใน SmartBoss · หน้านี้ใช้สำหรับอ่านข้อมูล</p></div>}
  </>;
}

export default function ProposalsPage() {
  return <Suspense fallback={<LoadingState label="กำลังเปิดรายการข้อเสนอ…" />}><ProposalsContent /></Suspense>;
}