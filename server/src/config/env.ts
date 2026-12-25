import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  SERVE_CLIENT: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  PUBLIC_REGISTRATION_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Optional Prisma connection-pool tuning, applied to the datasource URL by
  // repositories/prismaClient.ts. Left undefined, Prisma picks its own
  // defaults (roughly num_cpus * 2 + 1 connections, 10s pool timeout).
  DATABASE_CONNECTION_LIMIT: z.coerce.number().int().positive().optional(),
  DATABASE_POOL_TIMEOUT_SECONDS: z.coerce.number().int().positive().optional(),
  // Prisma's own default (~5s) makes a down database slow to report as
  // down (measured); tighter default keeps /health/ready responsive.
  DATABASE_CONNECT_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(3),

  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  // Bounds how long a down/unreachable Redis takes to fail a health check or
  // a command, instead of retrying indefinitely (ioredis's default).
  REDIS_MAX_RETRIES_PER_REQUEST: z.coerce.number().int().nonnegative().default(2),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  // Not used until Phase 3 (Auth), defined now so the whole JWT config
  // surface is validated in one place rather than added piecemeal later.
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900), // 15 min
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(604800), // 7 days

  CLIENT_URL: z.url('CLIENT_URL must be a valid URL'),
  CORS_ORIGIN: z.string().min(1, 'CORS_ORIGIN is required'),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).optional(),

  // --- Account lockout (Redis-driven counters, DB-persisted decision) ---
  AUTH_LOCKOUT_THRESHOLD: z.coerce.number().int().positive().default(5),
  AUTH_LOCKOUT_WINDOW_SECONDS: z.coerce.number().int().positive().default(900), // 15 min
  AUTH_LOCKOUT_DURATION_SECONDS: z.coerce.number().int().positive().default(900), // 15 min

  // --- Auth endpoint rate limiting (Redis-backed) ---
  RATE_LIMIT_AUTH_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_LOGIN_MAX_PER_IP: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_LOGIN_MAX_PER_EMAIL: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_REGISTER_MAX_PER_IP: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_REFRESH_MAX_PER_IP: z.coerce.number().int().positive().default(30),

  // --- Security event ingestion rate limiting (Redis-backed) ---
  // Separate window/limit from the auth ones above: ingestion is a
  // different abuse surface (authenticated ADMIN/ANALYST clients writing
  // events, not anonymous credential-guessing), so it gets its own,
  // independently tunable budget rather than sharing auth's.
  RATE_LIMIT_EVENTS_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_EVENTS_INGEST_MAX_PER_IP: z.coerce.number().int().positive().default(30),

  // --- Detection engine (Phase 5) ---
  // Brute-force: independently configurable from AUTH_LOCKOUT_* above on
  // purpose — lockout is a synchronous account-protection control, this is
  // an asynchronous detection/alerting control. Same concept, deliberately
  // decoupled config (see docs/architecture.md's Detection Engine section).
  DETECTION_BRUTE_FORCE_IP_THRESHOLD: z.coerce.number().int().positive().default(10),
  DETECTION_BRUTE_FORCE_ACCOUNT_THRESHOLD: z.coerce.number().int().positive().default(5),
  DETECTION_BRUTE_FORCE_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),

  DETECTION_SUSPICIOUS_LOGIN_PRIOR_FAILURES_THRESHOLD: z.coerce
    .number()
    .int()
    .positive()
    .default(3),
  DETECTION_SUSPICIOUS_LOGIN_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
  DETECTION_SUSPICIOUS_LOGIN_IP_HISTORY_DAYS: z.coerce.number().int().positive().default(30),

  // Above this implied speed (regular commercial flight is ~800-950 km/h),
  // two successful logins for the same user are treated as geographically
  // implausible.
  DETECTION_IMPOSSIBLE_TRAVEL_MAX_SPEED_KMH: z.coerce.number().int().positive().default(1000),

  DETECTION_REPUTATION_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(3600),

  DETECTION_ANOMALY_BASELINE_WINDOW_HOURS: z.coerce.number().int().positive().default(24),
  DETECTION_ANOMALY_MIN_SAMPLES: z.coerce.number().int().positive().default(6),
  DETECTION_ANOMALY_ZSCORE_THRESHOLD: z.coerce.number().positive().default(3),

  // Alert dedup bucket: findings for the same rule+dimension within the same
  // bucket collapse into one alert. See services/alert.service.ts.
  DETECTION_DEDUPE_BUCKET_MINUTES: z.coerce.number().int().positive().default(60),

  DETECTION_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),

  // --- Detection dispatch / durable outbox (Phase 5 reliability remediation) ---
  // The BullMQ job itself uses a single attempt (see jobs/detectionQueue.ts)
  // — DetectionDispatch is the sole retry authority, so there is exactly
  // one bounded-retry ladder, not two stacked ones.
  DETECTION_DISPATCH_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  DETECTION_DISPATCH_BASE_BACKOFF_MS: z.coerce.number().int().positive().default(2000),
  DETECTION_DISPATCH_MAX_BACKOFF_MS: z.coerce.number().int().positive().default(60_000),
  // How often the recovery loop sweeps for due/stale dispatch rows.
  DETECTION_DISPATCH_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(5000),
  // Bounds each sweep's query cost — a batch, not an unbounded scan.
  DETECTION_DISPATCH_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  // A PROCESSING row untouched longer than this is treated as abandoned
  // (e.g. Redis lost the job after accepting it) and reclaimed for retry.
  // Generous relative to a detection job's normal sub-second runtime.
  DETECTION_DISPATCH_STALE_PROCESSING_MS: z.coerce.number().int().positive().default(300_000),

  // --- Dashboard aggregation (Phase 7) ---
  // Caps how far back any dashboard query (summary/trends/severity-
  // distribution/timeline/top-sources) may look, enforced after resolving
  // the default range — see services/dashboard.service.ts's resolveDateRange.
  // Protects against an unbounded full-table analytics scan.
  // --- Threat intelligence providers (optional) ---
  // Absent by default: the deterministic mock provider (integrations/
  // ipReputation.provider.ts) is used with zero configuration. Setting
  // ABUSEIPDB_API_KEY switches the IP-reputation detector to the real
  // AbuseIPDB adapter (integrations/abuseIpDb.provider.ts) with no other
  // code changes — see docs/architecture.md's "Threat Intelligence Provider
  // Configuration". Never commit a real key; set it only in a local/
  // deployment .env.
  ABUSEIPDB_API_KEY: z.string().min(1).optional(),
  ABUSEIPDB_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  // Leave unset to use the deterministic mock domain-reputation provider (zero
  // config, no external calls). Setting VIRUSTOTAL_API_KEY switches the domain-
  // reputation detector to the real VirusTotal v3 adapter automatically. Get a
  // free key at https://www.virustotal.com/gui/join-us. Never commit a real key.
  VIRUSTOTAL_API_KEY: z.string().min(1).optional(),
  VIRUSTOTAL_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  DASHBOARD_MAX_RANGE_DAYS: z.coerce.number().int().positive().default(90),
  // Caps the number of time-series points /api/dashboard/trends can
  // generate for a given range+interval combination — rejects a
  // pathological request (e.g. hourly buckets over the full max range)
  // rather than silently returning thousands of points.
  DASHBOARD_TRENDS_MAX_BUCKETS: z.coerce.number().int().positive().default(500),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Fails fast on boot if required configuration (including secrets) is
 * missing or malformed, rather than letting the app run in an unsafe state.
 */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const env = parseEnv(process.env);
