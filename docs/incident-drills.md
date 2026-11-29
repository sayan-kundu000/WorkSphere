# WorkSphere Incident Drills & Root-Cause Analysis (Assessment 15)

| Drill | Fault Injected | Observed Behavior | Recovery & Prevention |
| :--- | :--- | :--- | :--- |
| **1. Database Latency** | `SIMULATE_DB_LATENCY_MS=300` | `/api/v1/ready` reports elevated `db.latencyMs`; requests stay bounded without hanging. | Connection pool timeouts (5s) + indexed tenant queries prevent cascading exhaustion. |
| **2. Redis Outage** | Redis stopped (`USE_IN_MEMORY_QUEUE=false` with offline Redis) | API logs structured warning and degrades gracefully to resilient in-memory retry queue backed by `job_executions`. | `idempotency_key` unique constraint prevents lost or duplicate notifications across recovery. |
| **3. Duplicate Jobs** | Same `idempotencyKey` queued 3x with transient failure | `processNotificationJob` fails once, retries, inserts 1 `notifications` row, and short-circuits subsequent replays. | `UNIQUE (idempotency_key)` on both `notifications` and `job_executions`. |
| **4. External Email Failure** | Downstream SMTP failure (`simulateTransientFailOnce=true`) | Exponential backoff retries up to 3 attempts; permanent failures land in `dead_letter` status in `job_executions`. | Dead-letter records inspected in Audit & Ops tab and replayable safely. |
| **5. Stale Task Update** | Concurrent `PATCH` with old `expectedVersion` | API returns `409 Conflict` with `serverVersion` and `latestTask`; UI shows warning banner without silent overwrite. | `SELECT ... FOR UPDATE` + `WHERE version = $expectedVersion` atomic check. |
| **6. Cross-Tenant Access** | Acme JWT sends `x-organization-id: <novaId>` | `authenticate` middleware verifies `memberships` row and returns `403 FORBIDDEN`. | Every SQL query filters explicitly by `req.auth.organizationId`. |
