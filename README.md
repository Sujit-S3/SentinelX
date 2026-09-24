# SentinelX — Enterprise SOC Security Monitoring & Threat Detection Platform

<div align="center">

![SentinelX Hero Banner](docs/assets/sentinelx-banner.jpg)

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Job%20Queue-FF4088?style=for-the-badge)](https://bullmq.io/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)

**Engineered by Sujit** &bull; *SOC-Grade Detection Engine &bull; Zero Hardcoded Mocks &bull; Append-Only Audit Trails &bull; Production-Hardened*

</div>

---

## Why I Built SentinelX

When looking at typical portfolio "security dashboards", I found that almost all of them were purely cosmetic. They render hardcoded statistics, fake charts, and static UI cards with zero detection logic or database transactions backing them up.

I built **SentinelX** to solve this. I wanted an authentic, production-grade Security Operations Center (SOC) platform where:
- **Every metric and chart is a live database query** calculated in real time.
- **Every alert exists because a real detection rule** ingested and evaluated raw security telemetry.
- **Every state transition follows an enforceable state machine** with role-based access control (RBAC) and immutable audit logging.
- **Durable dispatch survives queue outages** through transactional outbox patterns.

I designed, architected, and fully implemented both the backend event streaming and detection engine, as well as the responsive web console.

---

## System Architecture & Threat Detection Pipeline

I structured SentinelX around a decoupled, asynchronous event-driven architecture to guarantee high throughput and zero data loss under heavy ingest loads.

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
    Server-->>Client: 202 Accepted (Durable Ingest)
    Queue->>Worker: Consume Event
    Worker->>Detector: Run Detection Engine (Brute Force, Geo, Anomaly, Reputation)
    alt Threat Detected
        Detector->>Classifier: Evaluate Findings & Calculate Score
        Classifier->>DB: Upsert Deduplicated Alert (Constraint-based)
        DB-->>Analyst: Live WebSocket / Polling Alert Feed
        Analyst->>Server: Triage -> Promote to Incident -> Isolate / Resolve
    end
```

### Architectural Highlights

1. **Transactional Outbox Dispatch:** I made sure detection coverage survives a Redis restart or queue failure. Raw security events and their dispatch outbox rows are committed within the exact same database transaction.
2. **Deterministic Deduplication:** Alerts are deduplicated using database unique constraints (`ruleId` + dimension hash + sliding time window), eliminating duplicate noise without relying on flaky in-memory caches.
3. **Pluggable Threat Intelligence:** I engineered clean adapter contracts (`IIpReputationProvider`, `IDomainReputationProvider`, `IGeoLocationProvider`) allowing immediate integration with commercial threat feeds (AbuseIPDB, VirusTotal) with zero detector refactoring.

---

## Interactive SOC Operations Center

I designed the analyst console to deliver low-latency incident triage, granular threat inspection, and rapid containment workflows.

![SentinelX SOC Dashboard Preview](docs/assets/soc-dashboard.jpg)

### Core Workflows I Implemented

- **Live Telemetry & Aggregation:** Five live-queried dashboard endpoints delivering volume trends, severity breakdowns (Critical, High, Medium, Low), incident status distributions, and top source IPs.
- **Alert Triage & State Machine:** Full alert lifecycle management (`OPEN` &rarr; `TRIAGED` &rarr; `RESOLVED` / `DISMISSED`) protected against race conditions using strict conditional state checking.
- **Incident Investigation Workbench:** Direct promotion of correlated alerts into formal incidents. Analysts can assign responders, log append-only investigation notes, and manage containment states.
- **Granular RBAC (`ADMIN`, `ANALYST`, `VIEWER`):** Enforced server-side across all controllers and independently validated with automated penetration checks.
- **Immutable Audit Trail:** An append-only log capturing every privilege change, incident modification, and triage decision for compliance and forensic reconstruction.

---

## Detection Engines I Built

I wrote and tuned four specialized detection engines operating within the BullMQ worker pipeline:

| Detector | Logic & Algorithm | Threat Addressed |
|---|---|---|
| **Brute Force Detector** | Sliding-window threshold aggregation over Redis/PostgreSQL counting failed authentication attempts within a temporal window. | Credential stuffing, dictionary attacks, brute force authentication. |
| **Impossible Travel Detector** | Great-circle distance (Haversine formula) calculation across consecutive logins against elapsed time to compute physical travel velocity. | Account takeover, credential theft, session hijacking across geographic locations. |
| **Reputation Provider** | Real-time IP and domain threat intelligence cache lookup comparing inbound traffic against reputation feeds. | Malicious botnets, known C2 servers, tor exit nodes, compromised proxy ranges. |
| **Anomaly Baseline Detector** | Compares current event volume spikes against dynamic historical baseline standard deviations. | Volume anomalies, DDoS indicators, data exfiltration bursts, stealth scans. |

---

## My Tech Stack

### Backend
- **Runtime:** Node.js (v18+) with TypeScript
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

| Test Suite | Total Tests | Status | Coverage Focus |
|---|:---:|:---:|---|
| **Backend Suite** | **786** | PASS | Detectors, API endpoints, RBAC enforcement, Outbox pipeline, Auth |
| **Frontend Suite** | **63** | PASS | State machine forms, Dashboard aggregations, Theme transitions |
| **Total Automated Tests** | **849** | PASS | 100% Passing & Live Docker-verified |

---

## Getting Started Locally

Here is how you can clone and run my project on your local machine:

### Prerequisites
- Node.js 18+ & npm 9+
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
*(Update `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `server/.env` with your generated values)*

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

I also created a production-ready, hardened multi-container Docker configuration:

```bash
# Spin up the complete hardened stack
docker compose -f docker-compose.prod.yml up --build -d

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
│   └── tests/                  # Client component and page integration tests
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
│   └── tests/                  # 786 backend unit and integration tests
├── docs/                       # Technical specifications, schema, and threat models
│   ├── assets/                 # Architecture diagrams, banners, and screenshots
│   ├── api.md                  # Comprehensive API documentation
│   ├── architecture.md         # In-depth system design & Phase 11 validation
│   ├── database-schema.md      # Schema relationships, indexes, and constraints
│   ├── security.md             # Implemented cryptographic and defensive controls
│   └── threat-model.md         # STRIDE threat model & residual risk assessment
├── docker-compose.yml          # Local PostgreSQL & Redis infrastructure
├── docker-compose.prod.yml     # Complete containerized production deployment
└── package.json                # Workspaces configuration and scripts
```

---

## Detailed Technical Documentation

I've documented every architectural, security, and algorithmic decision across dedicated specifications:
- [System Architecture & Data Flow](docs/architecture.md) &bull; *Complete design and Phase 11 live verification results*
- [Frontend Architecture](docs/frontend-architecture.md) &bull; *Design tokens, state management, and accessibility*
- [Database Schema Reference](docs/database-schema.md) &bull; *Entity relationships, indices, and constraints*
- [API Specification](docs/api.md) &bull; *Endpoint reference, request payloads, and response formats*
- [Threat Model (STRIDE)](docs/threat-model.md) &bull; *Threat analysis, mitigations, and security boundaries*
- [Security Controls Reference](docs/security.md) &bull; *Cryptographic standards, session handling, and CORS policy*
- [Testing Guide](docs/testing.md) &bull; *Running test suites and verifying detector assertions*
- [Deployment Guide](docs/deployment.md) &bull; *Production Docker, environment hardening, and operations*

---

## Author

**Sujit**
- GitHub: [@Sujit-S3](https://github.com/Sujit-S3)
- Portfolio: [Sujit-S3](https://github.com/Sujit-S3/Sujit-S3)
