/**
 * A minimal inline trend line for KPI cards. Hand-rolled SVG rather than a
 * Recharts instance — dozens of these can render on one dashboard and a
 * full chart engine per card is unwarranted weight for a dozen points.
 * `data` must be genuine per-bucket values already fetched for another
 * purpose (see features/dashboard/trend.ts) — never synthesized.
 */
export function Sparkline({
  data,
  color,
  className = '',
  strokeWidth = 1.75,
}: {
  data: number[];
  color: string;
  className?: string;
  strokeWidth?: number;
}) {
  if (data.length < 2) return null;

  const width = 100;
  const height = 32;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const points = data.map((value, i) => {
    const x = (i / (data.length - 1)) * width;
    const y = height - ((value - min) / range) * height;
    return [x, y] as const;
  });

  const linePath = points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(' ');
  const areaPath = `${linePath} L${width},${height} L0,${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={className}
      aria-hidden
    >
      <path d={areaPath} fill={color} opacity={0.12} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
