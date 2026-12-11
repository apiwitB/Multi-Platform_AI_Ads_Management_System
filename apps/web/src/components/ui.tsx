import Link from 'next/link';
import { IconAlert, IconChevronLeft, IconChevronRight, IconInbox } from './icons';

const statusLabels: Record<string, string> = {
  draft: 'ฉบับร่าง', pending: 'รอตัดสินใจ', approved: 'อนุมัติแล้ว', executing: 'กำลังทำงาน',
  applied: 'นำไปใช้แล้ว', failed: 'ไม่สำเร็จ', stale: 'ข้อมูลเปลี่ยน', rejected: 'ไม่อนุมัติ',
  expired: 'หมดอายุ', cancelled: 'ยกเลิก', running: 'กำลังรัน', completed: 'สำเร็จ', skipped: 'ข้าม',
};

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'progress';
const statusTone: Record<string, Tone> = {
  pending: 'warning', draft: 'neutral', approved: 'info', executing: 'progress', running: 'progress',
  applied: 'success', completed: 'success', failed: 'danger', rejected: 'danger', stale: 'warning',
  expired: 'neutral', cancelled: 'neutral', skipped: 'neutral',
};
const toneStyles: Record<Tone, { pill: string; dot: string }> = {
  neutral: { pill: 'bg-subtle text-fg-2 ring-line', dot: 'bg-faint' },
  info: { pill: 'bg-info-soft text-info ring-info/20', dot: 'bg-info' },
  success: { pill: 'bg-success-soft text-success ring-success/20', dot: 'bg-success' },
  warning: { pill: 'bg-warning-soft text-warning ring-warning/25', dot: 'bg-warning' },
  danger: { pill: 'bg-danger-soft text-danger ring-danger/20', dot: 'bg-danger' },
  progress: { pill: 'bg-progress-soft text-progress ring-progress/20', dot: 'bg-progress' },
};

export function Pill({ tone = 'neutral', children, pulse = false }: { tone?: Tone; children: React.ReactNode; pulse?: boolean }) {
  const s = toneStyles[tone];
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.pill}`}><span className={`size-1.5 rounded-full ${s.dot} ${pulse ? 'motion-safe:animate-pulse' : ''}`} />{children}</span>;
}

export function StatusBadge({ value }: { value: string }) {
  const tone = statusTone[value] ?? 'neutral';
  return <Pill tone={tone} pulse={value === 'running' || value === 'executing'}>{statusLabels[value] ?? value}</Pill>;
}

export function PageHeading({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
    <div className="min-w-0"><h1 className="text-[22px] font-semibold tracking-tight text-fg">{title}</h1><p className="mt-1 text-sm text-muted">{description}</p></div>
    {action}
  </div>;
}

/** A skeleton that keeps the page shape while data loads; the label is for screen readers. */
export function LoadingState({ label = 'กำลังโหลดข้อมูล…' }: { label?: string }) {
  return <div role="status" className="space-y-3"><span className="sr-only">{label}</span>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[104px] rounded-xl border border-line bg-surface p-4"><div className="h-3 w-20 rounded bg-subtle motion-safe:animate-pulse" /><div className="mt-4 h-6 w-28 rounded bg-subtle motion-safe:animate-pulse" /></div>)}</div>
    <div className="h-64 rounded-xl border border-line bg-surface motion-safe:animate-pulse" />
  </div>;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/25 bg-danger-soft p-4">
    <IconAlert className="mt-0.5 size-5 shrink-0 text-danger" />
    <div className="min-w-0"><p className="font-medium text-fg">โหลดข้อมูลไม่สำเร็จ</p><p className="mt-0.5 break-words text-sm text-fg-2">{message}</p>
      <button onClick={onRetry} className={`${buttonSecondary} mt-3`}>ลองอีกครั้ง</button></div>
  </div>;
}

export function EmptyState({ title, description, href, linkLabel }: { title: string; description: string; href?: string; linkLabel?: string }) {
  return <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
    <div className="mx-auto mb-3 grid size-10 place-items-center rounded-lg bg-subtle text-muted"><IconInbox className="size-5" /></div>
    <h2 className="font-medium text-fg">{title}</h2>
    <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted">{description}</p>
    {href && linkLabel && <Link href={href} className={`${buttonSecondary} mt-5`}>{linkLabel}</Link>}
  </div>;
}

export function JsonPanel({ title, value }: { title: string; value: unknown }) {
  return <Card><h2 className="text-sm font-semibold text-fg">{title}</h2>{value === null || value === undefined ? <p className="mt-3 text-sm text-faint">ยังไม่มีข้อมูล</p> : <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-subtle p-3 font-mono text-xs leading-5 text-fg-2">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>}</Card>;
}

export function PaginationControls({ page, hasPrevious, hasNext, onPrevious, onNext }: { page: number; hasPrevious: boolean; hasNext: boolean; onPrevious: () => void; onNext: () => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5">
    <p className="num text-xs text-muted">หน้า {page}</p>
    <div className="flex gap-1.5">
      <button type="button" disabled={!hasPrevious} onClick={onPrevious} className={buttonSecondarySm}><IconChevronLeft className="size-3.5" />ก่อนหน้า</button>
      <button type="button" disabled={!hasNext} onClick={onNext} className={buttonSecondarySm}>ถัดไป<IconChevronRight className="size-3.5" /></button>
    </div>
  </div>;
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-line bg-surface p-5 ${className}`}>{children}</section>;
}

/** Title row inside a Card: a title, an optional one-line note and an optional action on the right. */
export function CardHeader({ title, note, action }: { title: string; note?: string; action?: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-sm font-semibold text-fg">{title}</h2>{note && <p className="mt-0.5 text-xs text-muted">{note}</p>}</div>{action}</div>;
}

export const buttonPrimary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-fg transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50';
export const buttonSecondary = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-sm font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-50';
export const buttonSecondarySm = 'inline-flex items-center gap-1 rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40';
export const fieldClass = 'w-full px-3 py-2 text-sm';
