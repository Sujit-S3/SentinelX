import { env } from './env';

/**
 * Every other module imports typed config from here — never `process.env`
 * or `./env` directly (enforced by convention; see docs/architecture.md).
 */
export const config = {
  env: {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    isDevelopment: env.NODE_ENV === 'development',
    isTest: env.NODE_ENV === 'test',
  },
  server: {
    port: env.API_PORT,
    serveClient: env.SERVE_CLIENT,
  },
  cors: {
    origin: env.CORS_ORIGIN,
    clientUrl: env.CLIENT_URL,
  },
  database: {
    url: env.DATABASE_URL,
    connectionLimit: env.DATABASE_CONNECTION_LIMIT,
    poolTimeoutSeconds: env.DATABASE_POOL_TIMEOUT_SECONDS,
    connectTimeoutSeconds: env.DATABASE_CONNECT_TIMEOUT_SECONDS,
  },
  redis: {
    url: env.REDIS_URL,
    maxRetriesPerRequest: env.REDIS_MAX_RETRIES_PER_REQUEST,
    connectTimeoutMs: env.REDIS_CONNECT_TIMEOUT_MS,
  },
  jwt: {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS,
  },
  logging: {
    level: env.LOG_LEVEL ?? (env.NODE_ENV === 'production' ? 'info' : 'debug'),
  },
  auth: {
    publicRegistrationEnabled: env.PUBLIC_REGISTRATION_ENABLED,
    lockout: {
      threshold: env.AUTH_LOCKOUT_THRESHOLD,
      windowSeconds: env.AUTH_LOCKOUT_WINDOW_SECONDS,
      durationSeconds: env.AUTH_LOCKOUT_DURATION_SECONDS,
    },
    rateLimit: {
      windowSeconds: env.RATE_LIMIT_AUTH_WINDOW_SECONDS,
      loginMaxPerIp: env.RATE_LIMIT_LOGIN_MAX_PER_IP,
      loginMaxPerEmail: env.RATE_LIMIT_LOGIN_MAX_PER_EMAIL,
      registerMaxPerIp: env.RATE_LIMIT_REGISTER_MAX_PER_IP,
      refreshMaxPerIp: env.RATE_LIMIT_REFRESH_MAX_PER_IP,
    },
  },
  events: {
    rateLimit: {
      windowSeconds: env.RATE_LIMIT_EVENTS_WINDOW_SECONDS,
      ingestMaxPerIp: env.RATE_LIMIT_EVENTS_INGEST_MAX_PER_IP,
    },
  },
  detection: {
    bruteForce: {
      ipThreshold: env.DETECTION_BRUTE_FORCE_IP_THRESHOLD,
      accountThreshold: env.DETECTION_BRUTE_FORCE_ACCOUNT_THRESHOLD,
      windowSeconds: env.DETECTION_BRUTE_FORCE_WINDOW_SECONDS,
    },
    suspiciousLogin: {
      priorFailuresThreshold: env.DETECTION_SUSPICIOUS_LOGIN_PRIOR_FAILURES_THRESHOLD,
      windowSeconds: env.DETECTION_SUSPICIOUS_LOGIN_WINDOW_SECONDS,
      ipHistoryDays: env.DETECTION_SUSPICIOUS_LOGIN_IP_HISTORY_DAYS,
    },
    impossibleTravel: {
      maxSpeedKmh: env.DETECTION_IMPOSSIBLE_TRAVEL_MAX_SPEED_KMH,
    },
    reputation: {
      cacheTtlSeconds: env.DETECTION_REPUTATION_CACHE_TTL_SECONDS,
    },
    anomaly: {
      baselineWindowHours: env.DETECTION_ANOMALY_BASELINE_WINDOW_HOURS,
      minSamples: env.DETECTION_ANOMALY_MIN_SAMPLES,
      zScoreThreshold: env.DETECTION_ANOMALY_ZSCORE_THRESHOLD,
    },
    dedupeBucketMinutes: env.DETECTION_DEDUPE_BUCKET_MINUTES,
    workerConcurrency: env.DETECTION_WORKER_CONCURRENCY,
    dispatch: {
      maxAttempts: env.DETECTION_DISPATCH_MAX_ATTEMPTS,
      baseBackoffMs: env.DETECTION_DISPATCH_BASE_BACKOFF_MS,
      maxBackoffMs: env.DETECTION_DISPATCH_MAX_BACKOFF_MS,
      pollIntervalMs: env.DETECTION_DISPATCH_POLL_INTERVAL_MS,
      batchSize: env.DETECTION_DISPATCH_BATCH_SIZE,
      staleProcessingMs: env.DETECTION_DISPATCH_STALE_PROCESSING_MS,
    },
  },
  dashboard: {
    maxRangeDays: env.DASHBOARD_MAX_RANGE_DAYS,
    trendsMaxBuckets: env.DASHBOARD_TRENDS_MAX_BUCKETS,
  },
  threatIntel: {
    abuseIpDb: {
      apiKey: env.ABUSEIPDB_API_KEY,
      timeoutMs: env.ABUSEIPDB_TIMEOUT_MS,
    },
    virusTotal: {
      apiKey: env.VIRUSTOTAL_API_KEY,
      timeoutMs: env.VIRUSTOTAL_TIMEOUT_MS,
    },
  },
} as const;

export type AppConfig = typeof config;
