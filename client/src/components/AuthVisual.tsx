/**
 * Abstract "security telemetry" visualization for the auth split-screen —
 * layered topographic contours + a faint node graph, built from the same
 * emerald/gold/purple/amber tokens as the rest of the app (see index.css).
 * Deliberately not a literal padlock/hacker-hoodie cliché, and deliberately
 * not blue.
 */
export function AuthVisual() {
  return (
    <div className="relative hidden h-full w-full overflow-hidden bg-surface-sunken lg:block">
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 60% 50% at 30% 20%, var(--color-primary) 0%, transparent 60%), radial-gradient(ellipse 55% 45% at 80% 75%, var(--color-purple) 0%, transparent 55%), radial-gradient(ellipse 50% 40% at 90% 10%, var(--color-accent) 0%, transparent 55%)',
          opacity: 0.16,
        }}
      />

      <svg
        viewBox="0 0 800 1000"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
        aria-hidden
      >
        <defs>
          <linearGradient id="contour-a" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--color-primary)" />
            <stop offset="100%" stopColor="var(--color-accent)" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <path
            key={i}
            d={`M -50 ${140 + i * 95} C 150 ${60 + i * 95}, 300 ${230 + i * 95}, 500 ${110 + i * 95} S 850 ${170 + i * 95}, 900 ${90 + i * 95}`}
            fill="none"
            stroke="url(#contour-a)"
            strokeWidth={1}
            opacity={0.14 + (i % 3) * 0.05}
          />
        ))}
        {[
          [120, 180],
          [340, 120],
          [520, 260],
          [680, 160],
          [220, 420],
          [460, 480],
          [720, 440],
          [160, 640],
          [560, 700],
          [380, 820],
          [700, 780],
        ].map(([cx, cy], i) => (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={i % 4 === 0 ? 3 : 2}
            fill={
              i % 3 === 0
                ? 'var(--color-primary)'
                : i % 3 === 1
                  ? 'var(--color-accent)'
                  : 'var(--color-purple)'
            }
            opacity={0.5}
          />
        ))}
        <g stroke="var(--color-border-strong)" strokeWidth={0.75} opacity={0.4}>
          <line x1="120" y1="180" x2="340" y2="120" />
          <line x1="340" y1="120" x2="520" y2="260" />
          <line x1="520" y1="260" x2="680" y2="160" />
          <line x1="220" y1="420" x2="460" y2="480" />
          <line x1="460" y1="480" x2="720" y2="440" />
          <line x1="160" y1="640" x2="560" y2="700" />
          <line x1="560" y1="700" x2="380" y2="820" />
          <line x1="380" y1="820" x2="700" y2="780" />
        </g>
      </svg>

      <div className="relative flex h-full flex-col justify-end p-12 xl:p-16">
        <span className="mb-6 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-on-primary shadow-lg">
          <svg
            viewBox="0 0 24 24"
            width={22}
            height={22}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            aria-hidden
          >
            <path
              d="M12 3 4.5 6v6c0 4.4 3.15 8.05 7.5 9 4.35-.95 7.5-4.6 7.5-9V6L12 3Z"
              strokeLinejoin="round"
            />
            <path d="m9 12 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <h2 className="font-display max-w-md text-3xl font-semibold leading-tight text-text">
          Real-time visibility into every security signal.
        </h2>
        <p className="mt-4 max-w-sm text-sm leading-relaxed text-text-secondary">
          SentinelX correlates authentication events, suspicious activity, and analyst
          investigations in one operational view — built for teams who triage incidents, not
          spreadsheets.
        </p>
      </div>
    </div>
  );
}
