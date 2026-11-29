# WorkSphere Architecture, ER Diagram & Data Flow

## System Architecture

```mermaid
flowchart LR
  User["Browser (Next.js App Router :3000)"] --> Nginx["Nginx Reverse Proxy (:80/:443)"]
  Nginx --> Web["Next.js Web UI (:3000)"]
  Nginx --> API["Express Core API (:4000)"]
  API --> PG[("PostgreSQL / PGlite")]
  API --> Redis[("Redis + BullMQ")]
  API --> Analytics["FastAPI Analytics (:8000)"]
  API -. "SSE /events/stream" .-> User
```

## Entity-Relationship Diagram

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : joins
  ORGANIZATIONS ||--o{ PROJECTS : owns
  PROJECTS ||--o{ MILESTONES : contains
  PROJECTS ||--o{ TASKS : tracks
  TASKS ||--o{ COMMENTS : receives
  TASKS ||--o{ ATTACHMENTS : stores
  TASKS ||--o{ ACTIVITY_EVENTS : logs
  ORGANIZATIONS ||--o{ WORKFLOW_RULES : automates
  ORGANIZATIONS ||--o{ NOTIFICATIONS : delivers
  ORGANIZATIONS ||--o{ AUDIT_LOGS : records
```

## Optimistic Concurrency Control Flow

1. Client loads Task `T` with `version = 1`.
2. User A and User B both open Task `T` (`expectedVersion = 1`).
3. User A submits `PATCH /api/v1/tasks/:id` with `expectedVersion: 1`. Inside `BEGIN ... SELECT ... FOR UPDATE ... COMMIT`, Express verifies `version === 1`, updates fields, increments `version = 2`, inserts `activity_events`, and returns `200 OK`.
4. User B submits `PATCH /api/v1/tasks/:id` with stale `expectedVersion: 1`. Express detects `current.version (2) !== 1`, aborts safely, and returns `409 Conflict` with `latestTask` so User B never silently overwrites User A's work.
