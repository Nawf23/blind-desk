export const USD_DECIMALS = 1_000_000n;
export const PRICE_DECIMALS = 100_000_000n;

export function toUsdUnits(value: string): bigint | null {
  const clean = value.replace(/[,$\s]/g, '');
  if (!/^\d+(\.\d{0,6})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  return BigInt(whole) * USD_DECIMALS + BigInt((frac + '000000').slice(0, 6));
}

export function formatUsd(units: bigint, digits = 2): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const value = Number(abs) / Number(USD_DECIMALS);
  const s = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${negative ? '−' : ''}$${s}`;
}

export function formatPrice(price: bigint): string {
  const value = Number(price) / Number(PRICE_DECIMALS);
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function timeAgo(unixSeconds: bigint | number): string {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - Number(unixSeconds));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  const hours = Math.floor(seconds / 3600);
  return `${hours} h ${Math.floor((seconds % 3600) / 60)} min ago`;
}
