'use client';

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '../lib/format';

const PLATFORM_COLORS: Record<string, string> = { google: '#2f7d5b', meta: '#5b7fd6', tiktok: '#d6743a' };
const PLATFORM_LABELS: Record<string, string> = { google: 'Google', meta: 'Meta', tiktok: 'TikTok' };

/** Daily spend, one stacked bar per day, one colour per platform. */
export function TrendChart({ points, currency }: { points: Array<{ date: string; platform: string; spend: number }>; currency: string }) {
  const platforms = [...new Set(points.map((p) => p.platform))];
  const byDate = new Map<string, Record<string, number | string>>();
  for (const p of points) {
    const row = byDate.get(p.date) ?? { date: p.date };
    row[p.platform] = Number(row[p.platform] ?? 0) + p.spend;
    byDate.set(p.date, row);
  }
  const data = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return <div className="mt-5 h-64 w-full">
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#edf1ed" />
        <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(5)} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tickFormatter={(v: number) => formatMoney(v, currency).replace(/\.00$/, '')} tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={72} />
        <Tooltip formatter={(v, name) => [formatMoney(Number(v), currency), PLATFORM_LABELS[String(name)] ?? String(name)]} labelFormatter={(d) => `วันที่ ${String(d)}`} cursor={{ fill: '#f4f8f3' }} />
        {platforms.length > 1 && <Legend formatter={(name: string) => PLATFORM_LABELS[name] ?? name} wrapperStyle={{ fontSize: 12 }} />}
        {platforms.map((p) => <Bar key={p} dataKey={p} stackId="spend" fill={PLATFORM_COLORS[p] ?? '#94a3b8'} radius={[3, 3, 0, 0]} maxBarSize={28} />)}
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
