/** Small stroke icons (24px grid, 1.75 stroke) so the UI does not need an icon package. */
type IconProps = { className?: string };

function Svg({ className = 'size-4', children }: IconProps & { children: React.ReactNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>{children}</svg>;
}

export const IconOverview = (p: IconProps) => <Svg {...p}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></Svg>;
export const IconProposals = (p: IconProps) => <Svg {...p}><path d="M4 13.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4.5" /><path d="M4 13.5 6.5 5.4A2 2 0 0 1 8.4 4h7.2a2 2 0 0 1 1.9 1.4l2.5 8.1" /><path d="M4 13.5h4.5l1 2h5l1-2H20" /></Svg>;
export const IconRuns = (p: IconProps) => <Svg {...p}><path d="M3 12h4l3-8 4 16 3-8h4" /></Svg>;
export const IconInsights = (p: IconProps) => <Svg {...p}><path d="M5 20V12" /><path d="M12 20V5" /><path d="M19 20v-5" /><path d="M3.5 20h17" /></Svg>;
export const IconAccounts = (p: IconProps) => <Svg {...p}><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /><path d="M7 15h3" /></Svg>;
export const IconLogout = (p: IconProps) => <Svg {...p}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 17l-5-5 5-5" /><path d="M5 12h11" /></Svg>;
export const IconArrowRight = (p: IconProps) => <Svg {...p}><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></Svg>;
export const IconChevronLeft = (p: IconProps) => <Svg {...p}><path d="m15 6-6 6 6 6" /></Svg>;
export const IconChevronRight = (p: IconProps) => <Svg {...p}><path d="m9 6 6 6-6 6" /></Svg>;
export const IconInbox = (p: IconProps) => <Svg {...p}><path d="M4 13.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4.5" /><path d="M4 13.5h4.5l1 2h5l1-2H20" /><path d="M12 4v7" /><path d="m9 8 3 3 3-3" /></Svg>;
export const IconAlert = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 8v4.5" /><path d="M12 16h.01" /></Svg>;
export const IconTable = (p: IconProps) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17" /><path d="M3.5 14.5h17" /><path d="M9.5 9.5v10" /></Svg>;
export const IconSort = (p: IconProps) => <Svg {...p}><path d="m8 9 4-4 4 4" /><path d="m8 15 4 4 4-4" /></Svg>;
