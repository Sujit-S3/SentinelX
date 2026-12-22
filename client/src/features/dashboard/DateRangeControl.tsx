import { RANGE_PRESETS, type RangePreset } from './rangePresets';

export function DateRangeControl({
  value,
  onChange,
}: {
  value: RangePreset;
  onChange: (preset: RangePreset) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Time range"
      className="inline-flex rounded-md border border-border-strong bg-surface p-0.5"
    >
      {RANGE_PRESETS.map((preset) => (
        <button
          key={preset.key}
          type="button"
          aria-pressed={value === preset.key}
          onClick={() => onChange(preset.key)}
          className={`min-w-11 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
            value === preset.key
              ? 'bg-primary text-on-primary'
              : 'text-text-secondary hover:text-text'
          }`}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
}
