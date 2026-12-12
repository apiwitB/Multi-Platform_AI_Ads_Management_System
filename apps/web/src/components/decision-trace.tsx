'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Card, JsonPanel, Pill } from './ui';
import { humanize } from '../lib/format';
import type { Funnel, TraceCandidate } from '../lib/api';

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'progress';

const outcomeBadge: Record<string, { label: string; tone: Tone }> = {
  not_picked: { label: 'AI ไม่เลือก', tone: 'neutral' },
  dropped_by_code: { label: 'โค้ดตัด', tone: 'warning' },
  manager_rejected: { label: 'manager ตัด', tone: 'danger' },
  manager_revise: { label: 'manager ให้แก้', tone: 'warning' },
  approved: { label: 'ผ่าน (ไม่ได้สร้างการ์ด)', tone: 'info' },
  proposal: { label: 'เป็นคำขอปรับ', tone: 'success' },
};

function confidence(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? `${Math.round(n)}%` : String(value);
}

function FunnelRow({ funnel }: { funnel: Funnel }) {
  const steps: Array<[string, number]> = [
    ['Candidates', funnel.candidates], ['AI เลือก', funnel.picked], ['โค้ดตัด', funnel.droppedByCode],
    ['manager ตัด', funnel.managerDropped], ['ผ่าน', funnel.approved], ['เป็นคำขอปรับ', funnel.proposals],
  ];
  return <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">{steps.map(([label, n], i) => <span key={label} className="inline-flex items-center gap-2">{i > 0 && <span className="text-faint">→</span>}<span>{label} <span className="num font-semibold">{n}</span></span></span>)}</p>;
}

export function DecisionTrace({ funnel, candidates }: { funnel: Funnel; candidates: TraceCandidate[] }) {
  return <Card className="mt-5">
    <h2 className="font-semibold">เส้นทางการตัดสินใจ</h2>
    {candidates.length === 0 ? <p className="mt-3 text-sm text-faint">run นี้ไม่มี candidate</p> : !funnel.hasTrace ? <p className="mt-3 text-sm text-faint">ไม่มีข้อมูลเส้นทาง (run ก่อนเปิดฟีเจอร์นี้)</p> : <>
      <FunnelRow funnel={funnel} />
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
        <thead className="border-b border-line bg-subtle text-xs text-muted"><tr><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">ชนิด</th><th className="px-3 py-2">ผล</th><th className="px-3 py-2">เหตุผล</th><th className="px-3 py-2">มั่นใจ</th><th className="px-3 py-2">คำขอปรับ</th></tr></thead>
        <tbody className="divide-y divide-line">{candidates.map((c, i) => {
          const badge = outcomeBadge[c.outcome ?? ''];
          const main = c.outcomeReason || c.aiReason;
          const showAi = Boolean(c.outcomeReason && c.aiReason && c.outcomeReason !== c.aiReason);
          return <tr key={String(c.id ?? i)} className="align-top">
            <td className="px-3 py-3 font-mono text-xs">{c.candidateKey ?? '—'}</td>
            <td className="px-3 py-3 text-xs">{humanize(String(c.kind ?? ''))}</td>
            <td className="px-3 py-3">{badge ? <Pill tone={badge.tone}>{badge.label}</Pill> : <span className="text-xs text-faint">{c.outcome ?? '—'}</span>}</td>
            <td className="px-3 py-3 text-xs text-fg-2">{main ?? '—'}{showAi && <p className="mt-1 text-muted">{c.aiReason}</p>}</td>
            <td className="num px-3 py-3 text-xs">{confidence(c.aiConfidence)}</td>
            <td className="px-3 py-3 text-xs">{c.proposalId ? <Link href={`/proposals/${encodeURIComponent(c.proposalId)}`} className="font-semibold text-accent hover:text-fg">เปิด</Link> : '—'}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </>}
  </Card>;
}

/** The answers are only fetched on demand; the page keeps one cache (`outputs`) so the request happens once. */
export function AiOutputToggle({ runId, callId, outputs, onLoad }: {
  runId: string;
  callId: string;
  outputs: Record<string, unknown> | null;
  onLoad: (runId: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (outputs) return;
    setBusy(true); setFailed(false);
    try { await onLoad(runId); } catch { setFailed(true); } finally { setBusy(false); }
  }
  return <div>
    <button type="button" onClick={toggle} className="text-xs font-semibold text-accent hover:text-fg">{open ? 'ซ่อน' : 'ดูคำตอบ'}</button>
    {open && <div className="mt-2 min-w-72">
      {busy && <p className="text-xs text-muted">กำลังโหลด…</p>}
      {failed && <p className="text-xs text-danger">โหลดคำตอบไม่สำเร็จ</p>}
      {outputs && <JsonPanel title="คำตอบของ AI" value={outputs[callId] ?? null} />}
    </div>}
  </div>;
}
