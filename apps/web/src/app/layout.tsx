import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ads Manager',
  description: 'แดชบอร์ดจัดการและติดตามโฆษณา',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}