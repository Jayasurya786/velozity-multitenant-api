# Multi-Tenant REST API Assessment Solution

## Stack Choices
- Runtime: Node.js + TypeScript
- Framework: Fastify (chosen for low overhead hooks, schema-first ergonomics, and strong perf under high concurrency)
- Database: PostgreSQL + Prisma (explicit query structure remains visible in code while maintaining type-safe access)
- Redis: ioredis for counters and queue connection
- Queue: BullMQ (Redis-backed, robust retries, worker model, dead-letter workflow support)

## Features Implemented
- Multi-tenant API key auth with tenant resolution from key only
- Tenant-scoped query layer via tenant-scoped data access wrapper
- Owner and Member role permissions
- API key hashing with Argon2id, one-time raw key reveal
- API key rotation with exactly 15-minute overlap window for old key
- Three-tier Redis-backed sliding-window rate limits:
  - Global: 1000 req/min per tenant
  - Endpoint: configurable req/min per tenant per route
  - Burst: 50 req/5 sec per API key
- 429 payload includes tier, limit, count, and reset seconds
- Rate limit headers on responses: X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset
- Queue-only transactional email delivery (no sync send)
- Email triggers:
  - User invited
  - API key rotated
  - 80% global usage warning (one email/hour max)
- Queue retries with exponential backoff (3 max) and dead-letter queue
- Email delivery logs in DB
- Template system separated from send logic
- Tamper-evident audit chain hash per tenant (SHA-256 linked chain)
- Audit verification endpoint
- Append-only audit logs via DB trigger
- Audit filtering + cursor pagination
- Internal-key-protected health and metrics endpoints
- Integration tests for sliding window and audit chain verification

## Setup (Docker Preferred)
1. Copy `.env.example` to `.env` and fill values.
2. Start dependencies:
   - `docker compose up -d`
3. Install packages:
   - `npm install`
4. Generate Prisma client:
   - `npm run prisma:generate`
5. Apply schema/migrations:
   - `npm run prisma:migrate`
6. Seed test data:
   - `npm run seed`
7. Start server:
   - `npm run dev`

## API Documentation
- Swagger UI: `/docs`
- OpenAPI JSON: `/openapi.json`

## Architectural Decisions
- Fastify chosen over Express for lower overhead and hook lifecycle control, which simplifies global auth/rate-limit instrumentation.
- BullMQ selected for mature retry controls, separate worker process pattern, and natural dead-letter handling.
- Sliding window uses Redis sorted sets and per-request timestamps to avoid fixed-window boundary exploits.
- Audit chain stores `previousHash` and `chainHash`; hash input is canonicalized JSON + previous hash + timestamped entry payload.
- Append-only constraint enforced in PostgreSQL with triggers that reject UPDATE/DELETE on `audit_logs`.
- Tenant isolation is enforced at query construction: tenant-aware scoped model wrapper injects tenant constraints into every data access call for tenant-bound models.

## Sliding Window Explanation
Each scope uses a Redis ZSET keyed by scope identity. For each request:
1. Remove timestamps older than `now - window`.
2. Insert current timestamp.
3. Count members in window.
4. Compute reset from oldest timestamp remaining in the set.
This creates a true sliding window where eligibility changes continuously, not in fixed buckets.

## Audit Chain Mechanism
For every write action, system fetches the latest audit entry hash for that tenant. New record stores:
- `previousHash`: prior entry hash or `GENESIS`
- `chainHash`: SHA-256 over canonicalized content + `previousHash`
Verification recomputes sequentially and reports first broken entry.

## Known Limitations
- Email transport is SMTP-test-oriented and logs preview URL; production transport hardening is not included.
- Queue worker runs in-process for simplicity; production should run worker separately.
- Query scoping is implemented via scoped access layer conventions; adding DB-level RLS would provide stronger defense-in-depth.

## Assessment Explanation (196 words)
The hardest part was implementing a correct sliding-window limiter that remains fair at boundary conditions while also supporting three different scopes with different identities and windows. Fixed windows are simpler, but they allow burst abuse around minute boundaries; to avoid this, I used Redis sorted sets with timestamped events and cleaned out stale entries for each check. This made reset-time calculations precise and enabled informative 429 responses.

Tenant isolation is enforced at query level by using a tenant-scoped data access wrapper that injects tenant constraints directly into model queries for tenant-bound tables. The tenant is resolved only from API key verification (never from client-supplied tenant IDs), and route handlers use scoped model delegates so read and write paths cannot accidentally omit tenant filters. Audit and metrics calculations also use resolved tenant context.

If I had more time, I would add PostgreSQL Row-Level Security in addition to the scoped query layer. That would provide database-native isolation guarantees independent of application logic, reducing the blast radius of accidental coding mistakes and making isolation provable even for future ad hoc SQL paths.
