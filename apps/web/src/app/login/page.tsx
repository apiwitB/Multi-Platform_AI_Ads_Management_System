'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, apiRequest, type User } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { apiRequest<User>('/api/v1/auth/me').then(() => router.replace('/')).catch(() => undefined); }, [router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiRequest<User>('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      router.replace('/');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 401 ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' : cause instanceof Error ? cause.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return <main className="grid min-h-dvh place-items-center px-5 py-10">
    <div className="enter w-full max-w-[360px]">
      <div className="mb-8 flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-fg"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" aria-hidden><path d="M5 17 10 11l3 3 6-7" /></svg></span>
        <span className="text-sm font-semibold tracking-tight">Ads Manager</span>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">เข้าสู่ระบบ</h1>
      <p className="mt-1.5 text-sm text-muted">ใช้บัญชีที่สร้างไว้สำหรับองค์กรของคุณ</p>
      <form onSubmit={submit} className="mt-7 space-y-4">
        <label className="block"><span className="mb-1.5 block text-sm font-medium text-fg-2">อีเมล</span><input type="email" name="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className="w-full px-3 py-2.5" placeholder="name@company.com" /></label>
        <label className="block"><span className="mb-1.5 block text-sm font-medium text-fg-2">รหัสผ่าน</span><input type="password" name="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="w-full px-3 py-2.5" /></label>
        {error && <p role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}
        <button disabled={busy} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-fg transition-colors hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60">{busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ระบบ'}</button>
      </form>
      <p className="mt-8 border-t border-line pt-4 text-xs leading-5 text-faint">ระบบภายในสำหรับทีมงาน · session เก็บใน HttpOnly cookie และตรวจสิทธิ์ทุกคำขอ</p>
    </div>
  </main>;
}