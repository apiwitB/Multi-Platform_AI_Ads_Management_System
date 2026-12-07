// Money conversions per platform (docs/design/04-platform-adapters.md §2).
// Engine and AI only see major units of the account currency. Conversions live here.

export const GOOGLE_MICROS = 1_000_000;

/** Google Ads amounts come as micros (string or number). */
export function fromGoogleMicros(micros: string | number): number {
  return round2(Number(micros) / GOOGLE_MICROS);
}

export function toGoogleMicros(amount: number): string {
  return String(Math.round(amount * GOOGLE_MICROS));
}

/** Meta amounts are minor units divided by meta_currency_offset (100 for THB, to confirm). */
export function fromMetaMinor(minor: string | number, offset: number): number {
  if (!(offset > 0)) throw new RangeError('meta_currency_offset must be > 0');
  return round2(Number(minor) / offset);
}

export function toMetaMinor(amount: number, offset: number): number {
  if (!(offset > 0)) throw new RangeError('meta_currency_offset must be > 0');
  return Math.round(amount * offset);
}

/** TikTok amounts are already major units. */
export function fromTiktokAmount(amount: number | string): number {
  return round2(Number(amount));
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
