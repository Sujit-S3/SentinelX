import { useMemo } from 'react';
import { useTheme } from '../../lib/theme/useTheme';
import type { AlertSeverity } from '../../types/api';

/**
 * Recharts renders some elements (tooltips, gradients) through internal
 * JS paths that need a literal resolved color, not a CSS `var()`
 * reference, so this reads the ACTUAL computed value of each raw `--ui-*`
 * custom property (see index.css's header comment on why `--ui-*` and not
 * the `@theme`-derived `--color-*` names: reading a custom property whose
 * own value is `var(...)` returns the unresolved string, not the color).
 * Recomputes when the theme toggles so charts repaint in the new palette.
 */
export interface ChartPalette {
  primary: string;
  accent: string;
  purple: string;
  low: string;
  medium: string;
  high: string;
  critical: string;
  grid: string;
  axis: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
}

function readVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function useChartColors(): ChartPalette {
  const { theme } = useTheme();
  return useMemo(
    () => ({
      primary: readVar('--ui-primary'),
      accent: readVar('--ui-accent'),
      purple: readVar('--ui-purple'),
      low: readVar('--ui-low'),
      medium: readVar('--ui-medium'),
      high: readVar('--ui-high'),
      critical: readVar('--ui-critical'),
      grid: readVar('--ui-border'),
      axis: readVar('--ui-text-muted'),
      tooltipBg: readVar('--ui-surface-elevated'),
      tooltipBorder: readVar('--ui-border'),
      tooltipText: readVar('--ui-text'),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `theme` is the resync trigger; the values themselves come from computed style, not props/state.
    [theme],
  );
}

export function useSeverityColors(): Record<AlertSeverity, string> {
  const palette = useChartColors();
  return useMemo(
    () => ({
      LOW: palette.low,
      MEDIUM: palette.medium,
      HIGH: palette.high,
      CRITICAL: palette.critical,
    }),
    [palette],
  );
}
