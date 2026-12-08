import Link from 'next/link';

const statusLabels: Record<string, string> = {
  draft: 'ฉบับร่าง', pending: 'รอตัดสินใจ', approved: 'อนุมัติแล้ว', executing: 'กำลังทำงาน',
  applied: 'นำไปใช้แล้ว', failed: 'ไม่สำเร็จ', stale: 'ข้อมูลเปลี่ยน', rejected: 'ไม่อนุมัติ',
  expired: 'หมดอายุ', cancelled: 'ยกเลิก', running: 'กำลังรัน', completed: 'สำเร็จ', skipped: 'ข้าม',
};
const statusStyles: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-800 ring-amber-200', draft: 'bg-slate-100 text-slate-700 ring-slate-200',
  approved: 'bg-blue-50 text-blue-800 ring-blue-200', executing: 'bg-blue-50 text-blue-800 ring-blue-200',
  applied: 'bg-emerald-50 text-emerald-800 ring-emerald-200', completed: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  failed: 'bg-rose-50 text-rose-800 ring-rose-200', rejected: 'bg-rose-50 text-rose-800 ring-rose-200',
  stale: 'bg-orange-50 text-orange-800 ring-orange-200', expired: 'bg-slate-100 text-slate-600 ring-slate-200',
  cancelled: 'bg-slate-100 text-slate-600 ring-slate-200', running: 'bg-violet-50 text-violet-800 ring-violet-200',
  skipped: 'bg-slate-100 text-slate-600 ring-slate-200',
};

export function StatusBadge({ value }: { value: string }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${statusStyles[value] ?? 'bg-slate-100 text-slate-700 ring-slate-200'}`}>{statusLabels[value] ?? value}</span>;
}

export function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">{eyebrow}</p><h1 className="text-3xl font-bold tracking-tight text-[#172522]">{title}</h1><p className="mt-2 text-sm text-slate-500">{description}</p></div>{action}</div>;
}

export function LoadingState({ label = 'กำลังโหลดข้อมูล…' }: { label?: string }) {
  return <div className="rounded-2xl border border-[#e4eae5] bg-white p-8 text-sm text-slate-500"><span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-emerald-500" />{label}</div>;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6"><p className="font-semibold text-rose-900">โหลดข้อมูลไม่สำเร็จ</p><p className="mt-1 text-sm text-rose-800">{message}</p><button onClick={onRetry} className="mt-4 rounded-lg bg-rose-900 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800">ลองอีกครั้ง</button></div>;
}

export function EmptyState({ title, description, href, linkLabel }: { title: string; description: string; href?: string; linkLabel?: string }) {
  return <div className="rounded-2xl border border-dashed border-[#ccd7ce] bg-white px-6 py-12 text-center"><div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-[#eff5ed] text-xl text-emerald-800">↗</div><h2 className="font-semibold text-slate-900">{title}</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{description}</p>{href && linkLabel && <Link href={href} className="mt-5 inline-flex rounded-lg border border-[#dbe4dc] px-4 py-2 text-sm font-semibold text-[#244a3e] hover:bg-[#f4f8f3]">{linkLabel}</Link>}</div>;
}

export function JsonPanel({ title, value }: { title: string; value: unknown }) {
  return <section className="rounded-2xl border border-[#e4eae5] bg-white p-5"><h2 className="font-semibold text-slate-900">{title}</h2>{value === null || value === undefined ? <p className="mt-3 text-sm text-slate-400">ยังไม่มีข้อมูล</p> : <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[#f6f8f6] p-4 text-xs leading-5 text-slate-700">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>}</section>;
}

export function PaginationControls({ page, hasPrevious, hasNext, onPrevious, onNext }: { page: number; hasPrevious: boolean; hasNext: boolean; onPrevious: () => void; onNext: () => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e4eae5] px-5 py-3"><p className="text-xs text-slate-500">หน้า {page}</p><div className="flex gap-2"><button type="button" disabled={!hasPrevious} onClick={onPrevious} className="rounded-lg border border-[#dbe4dc] px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-[#f4f8f3] disabled:cursor-not-allowed disabled:opacity-40">← ก่อนหน้า</button><button type="button" disabled={!hasNext} onClick={onNext} className="rounded-lg border border-[#dbe4dc] px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-[#f4f8f3] disabled:cursor-not-allowed disabled:opacity-40">ถัดไป →</button></div></div>;
}
export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  // A caller's own background (e.g. the dark metric card) replaces the default white one.
  return <section className={`rounded-2xl border border-[#e4eae5] ${/(^|\s)bg-/.test(className) ? '' : 'bg-white'} p-5 shadow-[0_2px_8px_rgba(20,40,30,0.025)] ${className}`}>{children}</section>;
}