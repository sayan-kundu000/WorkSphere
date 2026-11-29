# WorkSphere — Multi-Tenant Project Management & Workflow Automation Platform

WorkSphere is a full-stack multi-tenant SaaS platform built for Orion LMS Project 01 (Assessments 01–15).

## Architecture Overview
- **Frontend (`apps/web`, port `3000`)**: Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query, Zod validation, role-adaptive views, and live SSE updates.
- **Core API (`apps/api`, port `4000`)**: Node.js, Express, TypeScript, JWT access tokens + refresh token rotation with replay family revocation, server-side RBAC, strict `organization_id` tenant isolation, optimistic concurrency control (`version` + `409 Conflict`), BullMQ/Redis + resilient fallback, HMAC webhooks, and Swagger UI at `/api/docs`.
- **Analytics & Streaming (`apps/analytics`, port `8000`)**: Python 3.12, FastAPI, Pydantic, and `worksphere_analytics` streaming CSV/JSON processor (`O(1)` memory per row).
- **Database**: PostgreSQL schema with normalized tables, constraints, indexes, transactions, and embedded PGlite mode (`USE_EMBEDDED_PG=true`) for zero-install local runs.

## Quick Start (Local Development)
1. Copy `.env.example` to `.env` (optional; safe defaults work out of the box).
2. Install dependencies:
   - `npm --prefix apps/api install`
   - `npm --prefix apps/web install`
   - `uv --directory apps/analytics sync --extra dev`
3. Run all services (`localhost:3000`, `localhost:4000`, `localhost:8000`):
   - `npm run dev`
4. Open [http://localhost:3000](http://localhost:3000) and click any demo role (password `WorkSphere123!`).

## Automated Tests
- API + DB + Security + Concurrency: `npm run test:api`
- Python Streaming + FastAPI: `npm run test:analytics`
- Frontend Unit Tests: `npm run test:web`
- E2E Playwright: `npm --prefix apps/web run test:e2e`

## Documentation & Deliverables
- 37-Page Comprehensive Research PDF: `docs/WorkSphere_Documentation_37_Pages.pdf`
- Architecture & ER Diagrams: `docs/architecture.md`
- Incident Drills & RCA: `docs/incident-drills.md`
- Postman Collection: `docs/postman_collection.json`
- OpenAPI Swagger UI: `http://localhost:4000/api/docs`

## Mocked / Sandbox Components
- Email notifications use a sandbox SMTP adapter (`EMAIL_PROVIDER=sandbox_smtp`) backed by persistent `notifications` and `job_executions` tables.
- File attachments use a local S3 key generator (`STORAGE_PROVIDER=local_s3_mock`) storing validated metadata in PostgreSQL.
- Billing webhooks simulate Stripe HMAC-SHA256 webhook verification (`STRIPE_WEBHOOK_SECRET`) with `webhook_events` deduplication.
