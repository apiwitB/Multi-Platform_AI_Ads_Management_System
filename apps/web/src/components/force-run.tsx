'use client';

import { useState } from 'react';
import { apiRequest, readCookie, type AdAccount, type PageResult } from '../lib/api';
import { useApi } from '../lib/use-api';
import { useUser } from './portal-shell';

/** "Analyse now" for operators and above. Queues a forced analysis; the run appears in the list when the worker starts it. */
export function ForceRunButton({ onQueued }: { onQueued: () => void }) {
  const user = useUser();
  const accounts = useApi<PageResult<AdAccount>>('/api/v1/accounts?enabled=true&limit=100');
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!user || user.role === 'viewer') return null;
  const items = (accounts.data?.items ?? []).filter((a) => a.platform === 'google' || a.platform === 'tiktok');
  const selected = accountId || items[0]?.id || '';

  async function run() {
    const csrf = readCookie('csrf');
    if (!csrf) { setMessage({ ok: false, text: 'ไม่พบ CSRF cookie กรุณาเข้าสู่ระบบใหม่' }); return; }
    setBusy(true);
    setMessage(null);
    try {
      await apiRequest('/api/v1/runs/force', { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify({ account_id: selected }) });
      setMessage({ ok: true, text: 'ส่งเข้าคิวแล้ว รายการจะขึ้นเมื่อ worker เริ่มวิเคราะห์' });
      onQueued();
    } catch (cause) {
      setMessage({ ok: false, text: cause instanceof Error ? cause.message : 'ส่งเข้าคิวไม่สำเร็จ' });
    } finally {
      setBusy(false);
    }
  }

  return <div className="flex flex-col items-start gap-2 sm:items-end">
    <div className="flex flex-wrap items-center gap-2">
      {items.length > 1 && <select aria-label="บัญชีที่จะวิเคราะห์" value={selected} onChange={(e) => setAccountId(e.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm">{items.map((a) => <option key={a.id} value={a.id}>{`${a.name || a.externalId} · ${a.platform}`}</option>)}</select>}
      <button type="button" onClick={run} disabled={busy || !selected} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-fg hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'กำลังส่ง…' : 'วิเคราะห์ตอนนี้'}</button>
    </div>
    {accounts.data && !items.length && <p className="text-xs text-muted">ไม่มีบัญชี Google หรือ TikTok ที่เปิดใช้งาน</p>}
    {message && <p role="status" className={`text-xs ${message.ok ? 'text-accent' : 'text-danger'}`}>{message.text}</p>}
  </div>;
}
