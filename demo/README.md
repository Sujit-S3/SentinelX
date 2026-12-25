# SentinelX portfolio sandbox

This independent, static, read-only showcase uses fictional training data. It is not the full SentinelX application, a security service, a live API, or actual network monitoring. It does not authenticate users, ingest events, execute detection rules, perform triage changes, collect data, or connect to PostgreSQL, Redis, or any external service. All addresses are reserved documentation ranges (RFC 5737), and every case/event is invented.

The dashboard calculates its displayed totals from bundled fixtures and supports filtering, searching, incident-linked alert inspection, and an architecture overview describing the separately runnable project. The client and server source are unmodified.

## Preview and verify

From the repository root with the normal npm dependencies installed:

```sh
node --test demo/tests/demo.test.js
python3 -m http.server 8080 --directory demo/public
```

Open http://localhost:8080. Verify the overview numbers, search for DEMO-010, inspect its Details, select Incidents (six linked alert records), and open Architecture. All actions remain in the browser. No other services or secrets are required.

## Public static hosting

In Vercel, import the SentinelX GitHub repository. Choose project root `demo` and framework **Other**. The included `demo/vercel.json` sets the public output directory and disables build/install commands. The output is only the contents of `demo/public`. No secrets or environment variables are required. Do not configure any backend rewrite, API proxy, or production account credentials on this project. Validate the deployed site at its actual URL: HTTP 200 at /; successful CSS/JS/SVG responses; CSP denies network connections; /api/ and non-public files are not served; all interactive filters and dialog work. The project canonical and sitemap refer to the assigned public domain https://sentinelx-demo-one.vercel.app/; change both if the permanent public domain changes.

## Full SentinelX deployment (separate from this sandbox)

The actual app runs the Express HTTP server, a continuously operating BullMQ worker, and a transactional outbox dispatcher polling PostgreSQL, plus an authenticated React console. See [Deployment Guide](../docs/deployment.md) for the existing production Docker stack.

Free static hosting is a suitable fit for the portfolio sandbox, not the continuously operating full-stack system:

- [Render free service limits](https://render.com/docs/free): sleeping web services share 750 free instance-hours per workspace/month; free PostgreSQL expires after 30 days; free Key Value is in-memory only. A sleeping server cannot guarantee continuous detection.
- [Neon Free limits](https://neon.com/docs/introduction/plans): limited monthly compute and mandatory inactivity suspension; a continuously polling database workload can exceed the free allowance.
- [Upstash BullMQ guidance](https://upstash.com/docs/redis/integrations/bullmq): workers continuously access Redis even when idle, potentially consuming free command allowances.

A full production deployment needs an always-running Node process with sufficient memory, persistent PostgreSQL, persistent Redis (no eviction for BullMQ jobs), private connectivity or TLS, HTTPS single-origin frontend/API routing for the application's strict refresh cookie, and appropriate logs/backups. The existing Docker Compose production topology uses one public reverse-proxy entry point; that is the recommended shape on a suitable host. Configure strong separate JWT secrets and trusted origin, migrate the database deliberately, and create authorized personnel accounts privately. Never run the development seed with its documented sample admin credentials on a public instance; never publish real telemetry or secrets. Confirm backup/restore, health, registration authorization, session refresh, detection, alert state transitions, and audit persistence on isolated synthetic data before exposing a full instance.

No paid resources were provisioned for the sandbox. Actual long-running full-stack availability has not been verified on a free cloud host.
