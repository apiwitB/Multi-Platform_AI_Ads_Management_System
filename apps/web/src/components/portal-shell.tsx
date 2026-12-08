'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest, readCookie, type AppStatus, type User } from '../lib/api';

const UserContext = createContext<User | null>(null);
/** The signed-in user. Pages render only inside the shell, after the session check. */
export const useUser = () => useContext(UserContext);

const navItems = [
  { href: '/', label: 'ภาพรวม', mark: '01' },
  { href: '/proposals', label: 'คำขอปรับ', mark: '02' },
  { href: '/runs', label: 'ประวัติการรัน', mark: '03' },
  { href: '/accounts', label: 'บัญชี', mark: '04' },
];

export function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<User>('/api/v1/auth/me')
      .then((profile) => { if (active) setUser(profile); })
      .catch(() => { if (active) router.replace('/login'); })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [router]);

  // Refresh on every page change, so a kill switch turned on elsewhere shows up without a reload.
  useEffect(() => {
    if (!user) return;
    let active = true;
    apiRequest<AppStatus>('/api/v1/status').then((s) => { if (active) setStatus(s); }).catch(() => { if (active) setStatus(null); });
    return () => { active = false; };
  }, [user, pathname]);
  const killed = status ? status.kill_switch.global || status.kill_switch.org : false;

  async function logout() {
    setLogoutError(null);
    const csrf = readCookie('csrf');
    if (!csrf) { setLogoutError('ไม่พบ CSRF cookie กรุณาเข้าสู่ระบบใหม่'); return; }
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf } });
      router.replace('/login');
    } catch (cause) {
      setLogoutError(cause instanceof Error ? cause.message : 'ออกจากระบบไม่สำเร็จ');
    }
  }

  if (checking || !user) return <main className="grid min-h-screen place-items-center p-6"><div className="rounded-2xl border border-[#e4eae5] bg-white px-6 py-5 text-sm text-slate-500">กำลังตรวจสอบ session…</div></main>;

  return <div className="min-h-screen lg:grid lg:grid-cols-[250px_1fr]">
    <aside className="bg-[#18342e] px-5 py-5 text-white lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-[250px] lg:flex-col lg:px-6 lg:py-7">
      <Link href="/" className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-[#c8f169] text-sm font-black text-[#18342e]">AM</span><span><span className="block text-sm font-bold tracking-wide">ADS MANAGER</span><span className="mt-0.5 block text-[11px] text-emerald-100/60">workspace console</span></span></Link>
      <div className="mt-8 inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-bold tracking-wide text-[#d9f5a4]"><span className="size-1.5 rounded-full bg-[#c8f169]" />{status?.app_mode === 'demo' ? 'DEMO MODE' : status?.app_mode === 'production' ? 'PRODUCTION' : 'WORKSPACE'}</div>
      <nav className="mt-8 grid grid-cols-2 gap-2 lg:grid-cols-1">{navItems.map((item) => {
        const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
        return <Link key={item.href} href={item.href} className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm transition ${active ? 'bg-white text-[#18342e] font-bold' : 'text-emerald-50/75 hover:bg-white/10 hover:text-white'}`}><span className={`text-[10px] font-bold ${active ? 'text-emerald-700' : 'text-emerald-100/40'}`}>{item.mark}</span><span>{item.label}</span></Link>;
      })}</nav>
      <div className="mt-auto hidden rounded-2xl border border-white/10 bg-white/5 p-4 lg:block"><p className="text-xs font-semibold text-white">อ่านข้อมูลจาก API</p><p className="mt-1 text-xs leading-5 text-emerald-50/55">การอนุมัติและแก้ไขโฆษณาทำใน SmartBoss</p></div>
    </aside>
    <div className="min-w-0 lg:col-start-2"><header className="sticky top-0 z-10 flex min-h-16 items-center justify-between border-b border-[#e4eae5] bg-[#f7f9f7]/90 px-5 backdrop-blur sm:px-8"><div><p className="text-xs text-slate-500">องค์กร</p><p className="text-sm font-semibold text-slate-800">{user.name} <span className="font-normal text-slate-400">· {user.role}</span></p></div><div className="flex items-center gap-3">{status && (killed
        ? <span role="status" className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"><span className="size-1.5 rounded-full bg-white" />หยุดการแก้โฆษณาทั้งหมด{status.kill_switch.global ? ' (ระดับระบบ)' : ''}</span>
        : <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200"><span className="size-1.5 rounded-full bg-emerald-600" />แก้โฆษณาได้ตามที่อนุมัติ</span>)}
      {status?.app_mode === 'demo' && <span className="rounded-full bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900">DEMO</span>}<button onClick={logout} className="rounded-lg border border-[#dbe4dc] bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:border-slate-400 hover:text-slate-900">ออกจากระบบ</button></div></header>
      {logoutError && <div role="alert" className="mx-5 mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 sm:mx-8">{logoutError}</div>}
      <UserContext.Provider value={user}><main className="mx-auto max-w-[1440px] px-5 py-7 sm:px-8 sm:py-9">{children}</main></UserContext.Provider>
    </div>
  </div>;
}