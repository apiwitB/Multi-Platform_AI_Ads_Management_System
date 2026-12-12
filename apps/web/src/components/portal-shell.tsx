'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest, readCookie, type AppStatus, type User } from '../lib/api';
import { IconAccounts, IconInsights, IconLogout, IconOverview, IconProposals, IconRuns, IconTable } from './icons';
import { Pill } from './ui';

const UserContext = createContext<User | null>(null);
/** The signed-in user. Pages render only inside the shell, after the session check. */
export const useUser = () => useContext(UserContext);

const navItems = [
  { href: '/', label: 'ภาพรวม', icon: IconOverview },
  { href: '/proposals', label: 'คำขอปรับ', icon: IconProposals },
  { href: '/runs', label: 'ประวัติการรัน', icon: IconRuns },
  { href: '/insights/performance', label: 'ข้อมูลโฆษณา', icon: IconTable },
  { href: '/insights/ai', label: 'ผลงาน AI', icon: IconInsights },
  { href: '/accounts', label: 'บัญชี', icon: IconAccounts },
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

  if (checking || !user) return <main className="grid min-h-dvh place-items-center p-6"><p role="status" className="flex items-center gap-2 text-sm text-muted"><span className="size-1.5 rounded-full bg-accent motion-safe:animate-pulse" />กำลังตรวจสอบ session…</p></main>;

  const initials = user.name.trim().slice(0, 1).toUpperCase() || '?';
  const mode = status?.app_mode;

  return <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
    <aside className="border-b border-line bg-subtle px-3 py-3 lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-[232px] lg:flex-col lg:border-b-0 lg:border-r lg:px-3 lg:py-4">
      <div className="flex items-center justify-between gap-2 px-2 lg:mb-6">
        <Link href="/" className="flex items-center gap-2.5 rounded-md">
          <span className="grid size-7 place-items-center rounded-md bg-primary text-primary-fg"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" aria-hidden><path d="M5 17 10 11l3 3 6-7" /></svg></span>
          <span className="text-sm font-semibold tracking-tight text-fg">Ads Manager</span>
        </Link>
        {mode && <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${mode === 'demo' ? 'bg-warning-soft text-warning ring-warning/25' : 'bg-surface text-fg-2 ring-line'}`}>{mode === 'demo' ? 'Demo' : 'Production'}</span>}
      </div>
      <nav aria-label="เมนูหลัก" className="mt-3 flex gap-1 overflow-x-auto lg:mt-0 lg:flex-col">{navItems.map((item) => {
        const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
        const Icon = item.icon;
        return <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined} className={`flex shrink-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors ${active ? 'bg-surface font-medium text-fg shadow-[0_0_0_1px_var(--line)]' : 'text-muted hover:bg-hover hover:text-fg'}`}><Icon className={`size-4 ${active ? 'text-accent' : ''}`} />{item.label}</Link>;
      })}</nav>
      <div className="mt-auto hidden lg:block">
        <p className="px-2 pb-3 text-xs leading-5 text-faint">อนุมัติและแก้โฆษณาใน SmartBoss · หน้านี้ดูข้อมูลอย่างเดียว</p>
        <div className="flex items-center gap-2.5 border-t border-line px-2 pt-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{initials}</span>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-fg">{user.name}</p><p className="text-xs text-muted">{user.role}</p></div>
          <button onClick={logout} aria-label="ออกจากระบบ" title="ออกจากระบบ" className="grid size-7 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg"><IconLogout className="size-4" /></button>
        </div>
      </div>
    </aside>
    <div className="min-w-0 lg:col-start-2">
      <header className="sticky top-0 z-10 flex h-12 items-center justify-end gap-2 border-b border-line bg-bg/85 px-5 backdrop-blur-md sm:px-8">
        {status && (killed
          ? <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-danger px-2.5 py-1 text-xs font-medium text-white"><span className="size-1.5 rounded-full bg-white" />หยุดการแก้โฆษณาทั้งหมด{status.kill_switch.global ? ' (ระดับระบบ)' : ''}</span>
          : <Pill tone="success">แก้โฆษณาได้ตามที่อนุมัติ</Pill>)}
        <button onClick={logout} className="rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-fg lg:hidden">ออกจากระบบ</button>
      </header>
      {logoutError && <div role="alert" className="mx-5 mt-4 rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger sm:mx-8">{logoutError}</div>}
      <UserContext.Provider value={user}><main key={pathname} className="enter mx-auto max-w-[1360px] px-5 py-7 sm:px-8 sm:py-8">{children}</main></UserContext.Provider>
    </div>
  </div>;
}