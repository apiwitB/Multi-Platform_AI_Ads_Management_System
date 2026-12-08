export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatNumber(value: number | string | null | undefined, digits = 0): string {
  const number = Number(value ?? 0);
  return new Intl.NumberFormat('th-TH', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(Number.isFinite(number) ? number : 0);
}

export function formatMoney(value: number | string | null | undefined, currency = 'THB'): string {
  const number = Number(value ?? 0);
  return new Intl.NumberFormat('th-TH', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number.isFinite(number) ? number : 0);
}

export function humanize(value: string | null | undefined): string {
  if (!value) return 'ไม่ระบุ';
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function displayJson(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2);
}