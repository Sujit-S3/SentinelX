# SentinelX — Enterprise SOC Security Monitoring & Threat Detection Platform

<div align="center">

![SentinelX Hero Banner](docs/assets/sentinelx-banner.jpg)

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Job%20Queue-FF4088?style=for-the-badge)](https://bullmq.io/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)

**Engineered by Sujit** &bull; _Real Rule-Based Detection &bull; Synthetic Training Fixtures &bull; Append-Only Audit Trails &bull; On-Demand Hosted Pilot_

</div>

---

## Why I Built SentinelX

When looking at typical portfolio "security dashboards", I found that almost all of them were purely cosmetic. They render hardcoded statistics, fake charts, and static UI cards with zero detection logic or database transactions backing them up.

I built **SentinelX** to solve this. I wanted an authentic Security Operations Center (SOC) training platform where:

- **Every metric and chart is a live database query** calculated in real time.
- **Every alert exists because a real detection rule** ingested and evaluated raw security telemetry.
- **Every state transition follows an enforceable state machine** with role-based access control (RBAC) and immutable audit logging.
- **Durable dispatch survives queue outages** through transactional outbox patterns.

I designed, architected, and fully implemented both the backend event streaming and detection engine, as well as the responsive web console.

---

## System Architecture & Threat Detection Pipeline

I structured SentinelX around a decoupled, asynchronous event-driven architecture to decouple ingestion from detection and reduce the risk of lost queue dispatches; production load limits have not been established.

![SentinelX Detection Pipeline](docs/assets/threat-detection-pipeline.jpg)

### End-to-End Event Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Client as Auth / Client / API
    participant Server as Express API (SecurityEventService)
    participant DB as PostgreSQL (Prisma)
    participant Queue as Redis + BullMQ Queue
    participant Worker as Detection Worker
    participant Detector as Multi-Vector Threat Detectors
    participant Classifier as SeverityClassifier
    actor Analyst as SOC Analyst (React Console)

    Client->>Server: POST /api/events (Security Event Telemetry)
    Note over Server,DB: Atomic Transaction: Event + Outbox Record
    Server->>DB: Save SecurityEvent + DetectionDispatch Outbox Row
    Server->>Queue: Push Event to Ingestion Job Queue
    Server-->>Client: 201 Created (Durable Ingest)
    Queue->>Worker: Consume Event
    Worker->>Detector: Run Detection Engine (Brute Force, Geo, Anomaly, Reputation)
    alt Threat Detected
        Detector->>Classifier: Evaluate Findings & Calculate Score
        Classifier->>DB: Upsert Deduplicated Alert (Constraint-based)
        DB-->>Analyst: TanStack Query Polling Alert Feed
        Analyst->>Server: Triage -> Promote to Incident -> Isolate / Resolve
    end
```

### Architectural Highlights

1. **Transactional Outbox Dispatch:** I made sure detection coverage survives a Redis restart or queue failure. Raw security events and their dispatch outbox rows are committed within the exact same database transaction.
2. **Deterministic Deduplication:** Alerts are deduplicated using database unique constraints (`ruleId` + dimension hash + sliding time window), eliminating duplicate noise without relying on flaky in-memory caches.
3. **Pluggable Threat Intelligence:** I engineered clean adapter contracts (`IIpReputationProvider`, `IDomainReputationProvider`, `IGeoLocationProvider`) with deterministic zero-config mock defaults, plus optional real adapters for **AbuseIPDB** (`ABUSEIPDB_API_KEY`) and **VirusTotal** (`VIRUSTOTAL_API_KEY`) activated purely via environment variables (geolocation remains mock-only).

---

## Interactive SOC Operations Center

I designed the analyst console to deliver low-latency incident triage, granular threat inspection, and rapid containment workflows.

![SentinelX SOC Dashboard Preview](docs/assets/soc-dashboard.jpg)

### Core Workflows I Implemented

- **Live Telemetry & Aggregation:** Five live-queried dashboard endpoints delivering volume trends, severity breakdowns (Critical, High, Medium, Low), incident status distributions, and top source IPs.
- **Alert Triage & State Machine:** Full alert lifecycle management (`OPEN` &rarr; `ACKNOWLEDGED` &rarr; `RESOLVED` / `FALSE_POSITIVE`) protected against race conditions using strict conditional state checking.
- **Incident Investigation Workbench:** Direct promotion of correlated alerts into formal incidents. Analysts can assign responders, log append-only investigation notes, and manage containment states.
- **Granular RBAC (`ADMIN`, `ANALYST`, `VIEWER`):** Enforced server-side across all controllers and independently validated with automated penetration checks.
- **Immutable Audit Trail:** An append-only log capturing every privilege change, incident modification, and triage decision for compliance and forensic reconstruction.

---

## Detection Engines I Built

I wrote and tuned six specialized detection rules operating within the BullMQ worker pipeline:

| Detector                       | Logic & Algorithm                                                                                                                                                                                                  | Threat Addressed                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| **Brute Force Detector**       | Sliding-window threshold aggregation over PostgreSQL counting failed authentication attempts per IP and per account within a temporal window.                                                                      | Credential stuffing, dictionary attacks, brute force authentication.               |
| **Suspicious Login Detector**  | Flags successful logins preceded by failed-login bursts or originating from a source IP not seen in the user's recent login history.                                                                               | Credential compromise, unauthorized access from unfamiliar infrastructure.         |
| **Impossible Travel Detector** | Great-circle distance (Haversine formula) calculation across consecutive logins against elapsed time to compute physical travel velocity (using `IGeoLocationProvider`, currently deterministic mock geo anchors). | Account takeover, credential theft, session hijacking across geographic locations. |
| **IP Reputation Detector**     | Cache-first IP threat intelligence lookup (`ReputationCache` + deterministic mock by default, or live AbuseIPDB when `ABUSEIPDB_API_KEY` is configured).                                                           | Malicious botnets, known C2 servers, compromised hosts.                            |
| **Domain Reputation Detector** | Cache-first domain threat intelligence lookup (`ReputationCache` + deterministic mock by default, or live VirusTotal v3 when `VIRUSTOTAL_API_KEY` is configured).                                                  | Phishing domains, malware distribution, known C2 domains.                          |
| **Anomaly Baseline Detector**  | Compares current event volume spikes against dynamic historical hourly baseline z-scores.                                                                                                                          | Volume anomalies, API abuse bursts, stealth scans.                                 |

---

## My Tech Stack

### Backend

- **Runtime:** Node.js (v22+) with TypeScript 6.x
- **Web Framework:** Express 4.x
- **Database & ORM:** PostgreSQL 16 with Prisma ORM
- **Queue & In-Memory Store:** Redis 7 with BullMQ and ioredis
- **Security & Cryptography:** Argon2id password hashing, rotating JWT pairs (in-memory access tokens, `httpOnly`/`SameSite=Strict` refresh tokens)
- **Validation & Documentation:** Zod, `zod-to-openapi`, Swagger UI
- **Logging:** Structured JSON logging via Pino

### Frontend

- **Framework:** React 19 with TypeScript and Vite
- **Styling:** Tailwind CSS v4 with custom dark/light theme tokens
- **Routing & State:** React Router v7 and TanStack Query v5
- **Visualizations:** Recharts and Framer Motion
- **Analyst UX:** `cmdk` quick command palette, keyboard shortcuts, accessible ARIA primitives

### Infrastructure & DevOps

- **Containerization:** Docker & Docker Compose (Development & Hardened Production)
- **Testing:** Vitest, Supertest, React Testing Library
- **CI/CD:** GitHub Actions automated test & lint pipeline

---

## Live-Verified Testing Suite

I believe strongly in test-driven resilience. Every service, detector, state transition, and authorization boundary in SentinelX is backed by automated tests:

| Test Suite                | Total Tests | Status | Coverage Focus                                                                                                          |
| ------------------------- | :---------: | :----: | ----------------------------------------------------------------------------------------------------------------------- |
| **Backend Suite**         |   **809**   |  PASS  | Detectors, API endpoints, OpenAPI contract, RBAC enforcement, Outbox pipeline, Auth, Zod 4 bounds                       |
| **Frontend Suite**        |   **83**    |  PASS  | State machine forms, Dashboard aggregations, Theme transitions, 20 `axe-core` page/theme checks                         |
| **Total Automated Tests** |   **892**   |  PASS  | 100% Passing, verified 2027-01-02 (DB/Redis mocked at the Vitest boundary; see docs/testing.md for what is not covered) |

Run them from the repository root after `npm install`. The backend suite needs the Prisma client generated first:

```bash
npm run prisma:generate -w server
npm test            # backend + frontend suites
npm run test:server # backend only
npm run test:client # frontend only
npm run lint
npm run typecheck
```

---

## Getting Started Locally

Here is how you can clone and run my project on your local machine:

### Prerequisites

- Node.js 22+ & npm 10+
- Docker & Docker Compose
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/Sujit-S3/SentinelX.git
cd SentinelX
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Setup Environment Variables

```bash
cp .env.example .env
cp .env.example server/.env

# Generate secure random keys for JWT secrets:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

_(Update `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `server/.env` with your generated values)_

### 4. Start Infrastructure (PostgreSQL & Redis)

```bash
docker compose up -d
docker compose ps
```

### 5. Run Database Migrations & Seeds

```bash
cd server
npx prisma migrate deploy
npx prisma db seed
cd ..
```

The seed creates one demo account per role (public registration only ever
creates `VIEWER` accounts) plus sample failed-login events so the
brute-force detector raises a real alert on first run:

| Role    | Email                     | Password (local dev only) |
| ------- | ------------------------- | ------------------------- |
| ADMIN   | `admin@sentinelx.local`   | `Admin@12345`             |
| ANALYST | `analyst@sentinelx.local` | `Analyst@12345`           |
| VIEWER  | `viewer@sentinelx.local`  | `Viewer@12345`            |

Override with `SEED_ADMIN_PASSWORD` / `SEED_ANALYST_PASSWORD` /
`SEED_VIEWER_PASSWORD`. The seed refuses to run with
`NODE_ENV=production` unless `SEED_ALLOW_PRODUCTION=true` is set.

### 6. Start the Development Servers

Open two terminal windows:

```bash
# Terminal 1: Backend API (runs on http://localhost:4000)
npm run dev:server

# Terminal 2: Frontend Client (runs on http://localhost:5173)
npm run dev:client
```

Visit **`http://localhost:5173`** to access the live SOC dashboard.
Interactive OpenAPI / Swagger documentation is available at **`http://localhost:4000/api/docs`**.

---

## Production Docker Deployment

The real authenticated application has a restricted, on-demand HTTPS pilot on Render with PostgreSQL and Valkey on Aiven. Public signup is disabled and the pilot uses synthetic training data only. It is not a continuously monitored production SOC and may sleep on free-tier hosting. See [On-demand hosting](docs/on-demand-hosting.md) and [Deployment Guide](docs/deployment.md).

For an account-free evaluation, run the local Docker workflow above and review the [verified integration CI](https://github.com/Sujit-S3/SentinelX/actions/runs/52065212946). The self-hosted Docker configuration is also available:

```bash
# Build images, apply migrations, and spin up the complete hardened stack
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml run --rm migrate
docker compose -f docker-compose.prod.yml up -d

# Verify all containers are healthy
docker compose -f docker-compose.prod.yml ps
```

---

## Project Structure

```text
SentinelX/
├── client/                     # React 19 Frontend SPA (Vite + Tailwind CSS v4)
│   ├── src/
│   │   ├── components/         # Reusable UI primitives, command palette, navigation
│   │   ├── features/           # Alerts, Incidents, Dashboard, Audit Logs
│   │   ├── layouts/            # Main SOC shell & responsive navigation
│   │   ├── lib/                # API client, query hooks, theme manager
│   │   └── routes/             # Protected routes and role-based views
│   └── src/test/               # Client tests (plus co-located *.test.tsx beside pages/routes)
├── server/                     # Node.js + Express API Backend
│   ├── prisma/                 # Schema definitions, migrations, and seed scripts
│   ├── src/
│   │   ├── config/             # Environment, database, and Redis connections
│   │   ├── controllers/        # Request handling and response mapping
│   │   ├── detection/          # Detectors (Brute force, travel, anomaly, reputation)
│   │   ├── jobs/               # BullMQ worker processors & scheduled jobs
│   │   ├── middleware/         # Auth, RBAC, Rate-limiting, Error handler
│   │   ├── openapi/            # Auto-generated OpenAPI v3 documentation
│   │   ├── repositories/       # Prisma database access layer
│   │   └── services/           # Business logic, state machines, outbox dispatch
│   └── tests/                  # 809 backend unit and integration tests
├── docs/                       # Technical specifications, schema, and threat models
│   ├── assets/                 # Architecture diagrams, banners, and screenshots
│   ├── api.md                  # Comprehensive API documentation
│   ├── architecture.md         # In-depth system design
│   ├── database-schema.md      # Schema relationships, indexes, and constraints
│   ├── security.md             # Implemented cryptographic and defensive controls
│   └── threat-model.md         # STRIDE threat model & residual risk assessment
├── .github/workflows/ci.yml    # GitHub Actions CI pipeline
├── .dockerignore               # Docker build context exclusions
├── docker-compose.yml          # Local PostgreSQL & Redis infrastructure
├── docker-compose.prod.yml     # Complete containerized production deployment
└── package.json                # Workspaces configuration and scripts
```

---

## Detailed Technical Documentation

I've documented every architectural, security, and algorithmic decision across dedicated specifications:

- [System Architecture & Data Flow](docs/architecture.md) &bull; _Complete design and data flow_
- [Frontend Architecture](docs/frontend-architecture.md) &bull; _Design tokens, state management, and accessibility_
- [Database Schema Reference](docs/database-schema.md) &bull; _Entity relationships, indices, and constraints_
- [API Specification](docs/api.md) &bull; _Endpoint reference, request payloads, and response formats_
- [Threat Model (STRIDE)](docs/threat-model.md) &bull; _Threat analysis, mitigations, and security boundaries_
- [Security Controls Reference](docs/security.md) &bull; _Cryptographic standards, session handling, and CORS policy_
- [Testing Guide](docs/testing.md) &bull; _Running test suites and verifying detector assertions_
- [Deployment Guide](docs/deployment.md) &bull; _Production Docker, environment hardening, and operations_

---

## Author

**Sujit**

- GitHub: [@Sujit-S3](https://github.com/Sujit-S3)
- Portfolio: [Sujit-S3](https://github.com/Sujit-S3/Sujit-S3)


## Actual walkthrough — one alert, three roles

The screenshots below were captured from a separate local instance of the real application, running the committed detection engine, PostgreSQL, Redis and browser UI. Twelve **synthetic** failed-login events from a documentation-range IP produced a real alert; they are not records of a real attack.

| Dashboard | Analyst acknowledgement |
| --- | --- |
| ![Real dashboard showing one open synthetic brute-force alert and 12 failed login events](docs/media/real-dashboard.jpg) | ![Actual alert detail showing Acknowledged status and related synthetic events](docs/media/real-acknowledged.jpg) |

![Admin audit logs showing the Analyst acknowledgement and Admin resolution of the same fictional alert](docs/media/real-audit.jpg)

**Walkthrough:** Viewer inspects the warning without mutation controls, Analyst acknowledges it, Admin resolves the alert and reviews the recorded actions in Audit Logs. The API rejected Viewer mutations, and the final resolved status and audit entries persisted. Optional threat-intelligence adapters and deterministic defaults are described above. No real credentials or security telemetry are shown.

For the complete reproducible workflow, see [Testing Guide](docs/testing.md) and [On-demand hosting](docs/on-demand-hosting.md#acceptance-before-use).
