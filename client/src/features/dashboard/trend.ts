export interface Trend {
  direction: 'up' | 'down' | 'flat';
  percent: number;
}

/**
 * Derives a genuine period-over-period trend from data already fetched
 * for the trends chart — splitting the selected range's own bucket series
 * in half and comparing sums — rather than issuing a second API call or,
 * worse, fabricating a number. Returns `null` when there isn't enough
 * signal to say anything honest (fewer than 4 buckets, or a zero
 * first-half baseline that would make "percent change" meaningless).
 */
export function computeTrend(series: number[]): Trend | null {
  if (series.length < 4) return null;

  const mid = Math.floor(series.length / 2);
  const firstHalf = series.slice(0, mid);
  const secondHalf = series.slice(mid);
  const firstSum = firstHalf.reduce((a, b) => a + b, 0);
  const secondSum = secondHalf.reduce((a, b) => a + b, 0);

  if (firstSum === 0) {
    if (secondSum === 0) return { direction: 'flat', percent: 0 };
    return null;
  }

  const percent = ((secondSum - firstSum) / firstSum) * 100;
  const direction = Math.abs(percent) < 1 ? 'flat' : percent > 0 ? 'up' : 'down';
  return { direction, percent: Math.abs(percent) };
}
