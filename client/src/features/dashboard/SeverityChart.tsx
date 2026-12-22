import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { useSeverityColors } from './chartColors';
import type { DashboardSeverityDistribution } from '../../types/api';

const numberFormatter = new Intl.NumberFormat();

/** Renders in exactly the order the backend returns it — LOW to CRITICAL,
 *  never re-sorted (alphabetical would read CRITICAL, HIGH, LOW, MEDIUM,
 *  a materially misleading order for a severity chart; see
 *  docs/architecture.md). */
export function SeverityChart({ distribution }: { distribution: DashboardSeverityDistribution }) {
  const severityColors = useSeverityColors();
  const data = distribution.distribution.map((item) => ({ ...item, name: item.severity }));
  const total = data.reduce((sum, item) => sum + item.count, 0);
  const highCritical = data
    .filter((d) => d.severity === 'HIGH' || d.severity === 'CRITICAL')
    .reduce((sum, d) => sum + d.count, 0);
  const highCriticalPct = total > 0 ? Math.round((highCritical / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="relative mx-auto h-52 w-52 shrink-0">
        {/* inert (not just aria-hidden) on the chart only, not its sibling
            total/percentage overlay below: the <ul> legend states the
            identical per-severity counts in accessible text, so the donut
            itself is a redundant visual, and Recharts' auto-generated
            per-segment labels (e.g. "MEDIUM") fail axe's svg-img-alt
            without adding anything a screen-reader user doesn't already
            get from the legend. `inert` (over plain aria-hidden) also
            removes Recharts' internal Tooltip trigger from the tab order —
            aria-hidden alone left a focusable-but-unannounced element
            behind (axe's aria-hidden-focus). The overlay's total/
            high-critical % is NOT repeated anywhere else, so it must stay
            both visible and in the accessibility tree. */}
        <div inert className="h-full w-full">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="count"
                nameKey="name"
                innerRadius="62%"
                outerRadius="88%"
                paddingAngle={3}
                startAngle={90}
                endAngle={-270}
              >
                {data.map((entry) => (
                  <Cell key={entry.severity} fill={severityColors[entry.severity]} stroke="none" />
                ))}
              </Pie>
              <Tooltip
                formatter={(value: number, name: string) => [numberFormatter.format(value), name]}
                contentStyle={{ borderRadius: 8, fontSize: 12 }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="font-display text-3xl font-semibold tabular-nums text-text">
            {numberFormatter.format(total)}
          </p>
          <p className="text-xs text-muted">Total alerts</p>
          {total > 0 && (
            <p className="mt-1 text-[11px] font-medium text-high">
              {highCriticalPct}% high/critical
            </p>
          )}
        </div>
      </div>
      <ul className="flex flex-1 flex-col gap-2">
        {data.map((entry) => (
          <li key={entry.severity} className="flex items-center gap-2.5 text-sm">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ background: severityColors[entry.severity] }}
            />
            <span className="flex-1 text-text-secondary">
              {entry.name.charAt(0) + entry.name.slice(1).toLowerCase()}
            </span>
            <span className="font-medium tabular-nums text-text">
              {numberFormatter.format(entry.count)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
