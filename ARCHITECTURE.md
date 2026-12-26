# KRIKBUZZ LIVE — Architecture

## 1. System Architecture

```text
                        ┌──────────────────────────────────────────────┐
                        │           Browser Client (React PWA)         │
                        │  Match Centre · Scorecard · Predictions ·    │
                        │  Fan Chat · Ask AI (Voice) · Wicket Alerts   │
                        │  Service Worker (/sw.js) + Offline Cache     │
                        └───────────────────┬──────────────────────────┘
                                            │
                        HTTPS (REST API)    │    WSS (/ws?matchId=...&since=...)
                                            ▼
                        ┌──────────────────────────────────────────────┐
                        │     Node.js + Express + ws Server (server.ts)│
                        │  • Auth/RBAC (scrypt + HMAC JWT + Google)    │
                        │  • REST Endpoints & Rate Limiter (5/10s)     │
                        │  • WebSocket Room Hub + Ordered Replay       │
                        │  • 3s Match Simulator (DB Lease Locking)     │
                        └───────┬──────────────────┬───────────────────┘
                                │                  │
           ┌────────────────────┼────────┐         └────────────────────┐
           ▼                    ▼        ▼                              ▼
┌───────────────────┐  ┌──────────────┐ ┌──────────────────┐  ┌──────────────────┐
│    PostgreSQL     │  │ Redis Pub/Sub│ │  Gemini API      │  │ Web Push (VAPID) │
│ (Cloud SQL/Neon)  │  │ (REDIS_URL)  │ │ (@google/genai)  │  │ Background OS    │
│ • 12 tables       │  │ • Multi-node │ │ • Commentary     │  │ Wicket Alerts    │
│ • Atomic ball tx  │  │   WS fan-out │ │ • Moderation 422 │  │ (404/410 prune)  │
│ • Unique seq idx  │  │ • Graceful   │ │ • Ask the Match  │  │                  │
│ • Lease locking   │  │   fallback   │ │ • Innings Summary│  │                  │
└───────────────────┘  └──────────────┘ └──────────────────┘  └──────────────────┘
```

### Real-Time Ball & Reconnect Replay Flow

1. **Delivery Tick (`src/server/simulator.ts`)**:
   - Acquires a DB lease on `match_state` (`lease_owner`, `lease_expires_at`) so concurrent server instances never emit duplicate deliveries.
   - Inside a single PostgreSQL transaction: inserts `ball_events` (`UNIQUE(match_id, seq)`), inserts initial deterministic `ai_commentary`, updates `innings` totals, scores completed-over `predictions` into `prediction_scores`, and advances `match_state`.
   - **Broadcasts immediately** (`publishMatchEvent`) — never delayed by AI latency.
   - **Asynchronously** enriches commentary via Gemini (`gemini-3.5-flash-lite`) when viewers are connected or on key events (`W`, `6`, `4`, end of over), updates DB inside a transaction checking the row still exists, and emits `{ type: "commentary" }`.
   - On wickets, asynchronously dispatches VAPID Web Push notifications to subscribed browsers.
   - On innings completion, generates and broadcasts a 3-highlight AI innings summary (`{ type: "innings_summary" }`).

2. **Ordered WebSocket Reconnect Replay (`/ws?matchId=<id>&since=<seq>`)**:
   - Marks the client `replaying = true` and buffers any incoming live events.
   - Queries PostgreSQL for all deliveries with `seq > since` in ascending order and sends them with `replay: true`.
   - Flushes buffered live events while deduplicating against `client.deliveredSeqs`.
   - Switches `replaying = false` for zero-gap, zero-duplicate live streaming (verified at **50/50 clients, 3 ms max fan-out spread**).

3. **Multi-Instance Scaling (`src/server/realtime.ts`)**:
   - When `REDIS_URL` is configured, every event is delivered locally immediately and published to Redis channel `krikbuzz:ws:events`. Sibling instances ignore their own `originId` echoes and deliver to their local rooms.
   - If `REDIS_URL` is unset or drops, the hub falls back seamlessly to single-instance local delivery.

---

## 2. Data Model (PostgreSQL + Drizzle ORM)

Schema defined in `src/db/schema.ts`:

| Table | Purpose | Key Constraints / Indexes |
| :--- | :--- | :--- |
| `profiles` | User accounts & roles (`FAN` \| `ADMIN`) | `email UNIQUE`, `uid UNIQUE`, `profiles_email_idx` |
| `teams` | Team metadata & colors | `id PK` |
| `players` | Squad rosters, roles & batting order | `id PK`, `team_id FK`, `players_team_idx` |
| `matches` | Match fixtures, format, overs, status, demo flag | `id PK`, `team_a_id/team_b_id FK` |
| `innings` | Runs, wickets, `legal_balls`, extras, target | `UNIQUE(match_id, innings_number)` |
| `match_state` | Current innings, `last_seq`, crease players, simulator lease | `match_id PK`, `lease_owner`, `lease_expires_at`, `sim_seed` (INT4-masked) |
| `ball_events` | Immutable sequenced delivery log | `UNIQUE(match_id, seq)`, `ball_events_match_innings_over_idx` |
| `ai_commentary` | Generated commentary linked 1:1 to deliveries | `ball_event_id UNIQUE FK` |
| `predictions` | Fan over-bucket predictions (`0-5`, `6-10`, `11+`) | `UNIQUE(match_id, user_id, innings_number, over_number)` |
| `prediction_scores` | Backend-computed scores (`10` exact, `3` adjacent, `0` miss) | `prediction_id UNIQUE FK`, `prediction_scores_match_user_idx` |
| `chat_messages` | Moderated persistent fan chat | `chat_messages_match_created_idx` |
| `push_subscriptions` | Browser Web Push endpoints & VAPID keys | `endpoint UNIQUE` |

### Domain Invariants
- **Overs & Run Rate**: Computed strictly from `legal_balls` (`Math.floor(b / 6) + "." + (b % 6)`). Wides and no-balls add runs/extras without incrementing `legal_balls`.
- **Prediction Locking**: Server rejects predictions with `409 Conflict` if `innings < currentInnings`, `over < currentOver`, or `over === currentOver && legalBalls % 6 > 0`.
- **PRNG Seed Safety**: `sim_seed` is masked with `& 0x7fffffff` so values always stay within signed PostgreSQL `INT4`.

---

## 3. Key Trade-Offs

| Decision | Trade-Off & Rationale |
| :--- | :--- |
| **PostgreSQL lease locking vs. external job queue** | Avoids adding BullMQ/worker infrastructure while preventing duplicate ticks across multiple instances via atomic `UPDATE ... WHERE lease_expires_at < NOW()`. |
| **Deterministic commentary first, async Gemini enrichment** | Guarantees sub-10 ms scoreboard updates and zero blocking even if Gemini is slow or rate-limited; enriches live moments asynchronously. |
| **`gemini-3.5-flash-lite` + 429 circuit breaker** | Calling `gemini-helium` on every 3-second tick exhausted Free Tier daily quota rapidly. Switching to `gemini-3.5-flash-lite` with viewer-aware throttling and a 5-minute circuit breaker keeps AI fast and reliable. |
| **Optional Redis Pub/Sub (`REDIS_URL`)** | Enables true horizontal WebSocket fan-out across 2+ instances while allowing zero-config local/single-instance startup when Redis is absent. |
| **In-memory chat rate limiter (`5 msgs / 10s`)** | Ultra-low latency with zero Redis read overhead on chat writes. Trade-off: per-instance window (would move to Redis `INCR`/`EXPIRE` at high multi-region scale). |
| **Structured `SQL_*` preferred over `DATABASE_URL` when both exist** | Prevents an external deployment's `DATABASE_URL` secret from hijacking AI Studio's managed Cloud SQL instance while automatically using `DATABASE_URL` on Render/Railway/Fly.io/Neon. |
| **Custom lightweight service worker (`/sw.js`)** | Avoids Vite plugin bundler friction while reliably caching the SPA shell, latest match scorecards for offline viewing, and handling background VAPID `push` events. |
| **Split Vercel frontend vs. single-host Node server** | Vercel excels at static SPAs but cannot hold persistent `/ws` sockets or a 3s simulator loop. The repo supports both single-host deployment (`render.yaml` / Cloud Run) and split Vercel (`VITE_API_URL`) + Node backend (`CORS_ORIGIN`). |
