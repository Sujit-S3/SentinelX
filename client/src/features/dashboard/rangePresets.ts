export type RangePreset = '24h' | '7d' | '30d';

export interface DashboardDateRange {
  startDate?: string;
  endDate?: string;
}

export const RANGE_PRESETS: { key: RangePreset; label: string; hours: number }[] = [
  { key: '24h', label: '24h', hours: 24 },
  { key: '7d', label: '7d', hours: 24 * 7 },
  { key: '30d', label: '30d', hours: 24 * 30 },
];

/** Computed client-side purely to populate query params — the backend
 *  remains the authority on default range and the maximum-range cap (see
 *  docs/architecture.md's "Dashboard Aggregation & Metric Definitions");
 *  a request outside that cap still comes back 400 regardless of what
 *  this computes. */
export function computeRange(preset: RangePreset): DashboardDateRange {
  const hours = RANGE_PRESETS.find((p) => p.key === preset)?.hours ?? 24;
  const end = new Date();
  const start = new Date(end.getTime() - hours * 60 * 60 * 1000);
  return { startDate: start.toISOString(), endDate: end.toISOString() };
}
