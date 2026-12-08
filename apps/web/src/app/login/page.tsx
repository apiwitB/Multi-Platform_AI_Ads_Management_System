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

  return <main className="grid min-h-screen bg-[#18342e] lg:grid-cols-[1fr_0.9fr]">
    <section className="relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col lg:justify-between"><div className="absolute -right-24 -top-24 size-[420px] rounded-full border border-white/10" /><div className="absolute -right-5 -top-5 size-[280px] rounded-full border border-white/10" /><div className="relative flex items-center gap-3"><span className="grid size-11 place-items-center rounded-xl bg-[#c8f169] font-black text-[#18342e]">AM</span><span className="font-bold tracking-wide">ADS MANAGER</span></div><div className="relative max-w-xl"><p className="mb-4 text-xs font-bold uppercase tracking-[0.2em] text-[#c8f169]">Clarity for every campaign</p><h1 className="text-5xl font-semibold leading-tight tracking-tight">มองเห็นผลลัพธ์<br />ก่อนตัดสินใจ</h1><p className="mt-5 max-w-md text-base leading-7 text-emerald-50/65">ติดตามประสิทธิภาพ ตรวจข้อเสนอ และดูประวัติการวิเคราะห์ในพื้นที่ทำงานเดียว</p></div><p className="relative text-xs text-emerald-50/40">ระบบภายใน · สำหรับทีมงานเท่านั้น</p></section>
    <section className="grid place-items-center bg-[#f4f7f4] p-6 sm:p-10"><div className="w-full max-w-md rounded-3xl border border-[#e4eae5] bg-white p-7 shadow-[0_18px_70px_rgba(16,45,35,0.09)] sm:p-9"><div className="mb-8 lg:hidden"><p className="text-xs font-bold tracking-widest text-emerald-700">ADS MANAGER</p></div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">ยินดีต้อนรับ</p><h2 className="mt-2 text-2xl font-bold tracking-tight">เข้าสู่ระบบ</h2><p className="mt-2 text-sm leading-6 text-slate-500">ใช้บัญชี owner ที่สร้างไว้สำหรับองค์กรของคุณ</p>
      <form onSubmit={submit} className="mt-7 space-y-5"><label className="block"><span className="mb-2 block text-sm font-semibold text-slate-700">อีเมล</span><input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-xl border border-[#dbe4dc] bg-white px-4 py-3 outline-none transition placeholder:text-slate-400 focus:border-emerald-700 focus:ring-4 focus:ring-emerald-700/10" placeholder="name@example.com" /></label><label className="block"><span className="mb-2 block text-sm font-semibold text-slate-700">รหัสผ่าน</span><input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-xl border border-[#dbe4dc] bg-white px-4 py-3 outline-none transition focus:border-emerald-700 focus:ring-4 focus:ring-emerald-700/10" /></label>{error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}<button disabled={busy} className="w-full rounded-xl bg-[#18342e] px-4 py-3.5 text-sm font-bold text-white transition hover:bg-[#244a3e] disabled:cursor-wait disabled:opacity-60">{busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ระบบ'} <span aria-hidden>→</span></button></form>
      <p className="mt-6 text-center text-xs leading-5 text-slate-400">Session ถูกเก็บใน HttpOnly cookie<br />และ API จะตรวจสอบสิทธิ์ทุกครั้ง</p></div></section>
  </main>;
}