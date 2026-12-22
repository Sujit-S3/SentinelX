import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useChartColors } from './chartColors';
import type { DashboardTrends } from '../../types/api';

const bucketFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
});

function ChartTooltip({
  active,
  payload,
  label,
  colors,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
  colors: ReturnType<typeof useChartColors>;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div
      className="rounded-lg border px-3 py-2 text-xs shadow-lg"
      style={{
        background: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        color: colors.tooltipText,
      }}
    >
      <p className="mb-1.5 font-medium">{label}</p>
      <div className="flex flex-col gap-1">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: entry.color }} />
            <span className="text-muted">{entry.name}</span>
            <span className="ml-auto font-medium tabular-nums">{entry.value.toLocaleString()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TrendsChart({
  trends,
  height = 288,
}: {
  trends: DashboardTrends;
  height?: number;
}) {
  const colors = useChartColors();
  const data = trends.points.map((point) => ({
    ...point,
    label: bucketFormatter.format(new Date(point.bucket)),
  }));

  return (
    // Unlike SeverityChart's donut, this data has no redundant text
    // equivalent elsewhere on the page — role="img" + aria-label gives
    // screen-reader users a real summary instead of either raw
    // unlabeled SVG noise or silence.
    <div
      style={{ height }}
      className="w-full"
      role="img"
      aria-label={`Activity trends over the selected time range: events, alerts, incidents, and failed logins per time bucket, from ${data[0]?.label ?? 'the start'} to ${data.at(-1)?.label ?? 'now'}.`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
          <defs>
            <linearGradient id="fill-events" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors.primary} stopOpacity={0.28} />
              <stop offset="100%" stopColor={colors.primary} stopOpacity={0} />
            </linearGradient>
            <linearGradient id="fill-alerts" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors.critical} stopOpacity={0.24} />
              <stop offset="100%" stopColor={colors.critical} stopOpacity={0} />
            </linearGradient>
            <linearGradient id="fill-incidents" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors.purple} stopOpacity={0.24} />
              <stop offset="100%" stopColor={colors.purple} stopOpacity={0} />
            </linearGradient>
            <linearGradient id="fill-failed" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colors.medium} stopOpacity={0.24} />
              <stop offset="100%" stopColor={colors.medium} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={colors.grid} strokeDasharray="3 5" vertical={false} />
          <XAxis
            dataKey="label"
            stroke={colors.axis}
            fontSize={11}
            tickLine={false}
            axisLine={{ stroke: colors.grid }}
            minTickGap={24}
          />
          <YAxis
            stroke={colors.axis}
            fontSize={11}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
            width={36}
          />
          <Tooltip
            content={<ChartTooltip colors={colors} />}
            cursor={{ stroke: colors.axis, strokeDasharray: '3 3' }}
          />
          <Legend
            wrapperStyle={{ fontSize: 12, color: colors.axis, paddingTop: 8 }}
            iconType="circle"
            iconSize={8}
          />
          <Area
            type="monotone"
            dataKey="eventCount"
            name="Events"
            stroke={colors.primary}
            fill="url(#fill-events)"
            strokeWidth={2}
            dot={false}
          />
          <Area
            type="monotone"
            dataKey="alertCount"
            name="Alerts"
            stroke={colors.critical}
            fill="url(#fill-alerts)"
            strokeWidth={2}
            dot={false}
          />
          <Area
            type="monotone"
            dataKey="incidentCount"
            name="Incidents"
            stroke={colors.purple}
            fill="url(#fill-incidents)"
            strokeWidth={2}
            dot={false}
          />
          <Area
            type="monotone"
            dataKey="failedLoginCount"
            name="Failed logins"
            stroke={colors.medium}
            fill="url(#fill-failed)"
            strokeWidth={2}
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
