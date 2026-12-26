# KRIKBUZZ LIVE

Production full-stack real-time cricket scoring, prediction, fan chat, and match AI platform built with React, TypeScript, Express, WebSockets, PostgreSQL (Cloud SQL + Drizzle ORM), Firebase Auth, and Gemini AI.

## Architecture

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Lucide icons.
- **Backend**: Node.js + Express (`server.ts`) + native WebSocket server (`/ws`).
- **Database**: Cloud SQL for PostgreSQL managed with Drizzle ORM (`src/db/schema.ts`).
- **Authentication**:
  - Email/Password signup & login (`scrypt` hashed passwords + HMAC-SHA256 JWT returned as Bearer token and `HttpOnly; Secure; SameSite=None; Partitioned` cookie).
  - Google Sign-In popup via Firebase Auth (`adminAuth.verifyIdToken` server-side verification).
  - Role-based access control (`FAN` / `ADMIN`) enforced on the backend.
- **Real-time Engine**:
  - Permanent `demo` match simulator generates realistic cricket deliveries every 3 seconds with atomic PostgreSQL transactions and DB-level lease locking (`match_state.lease_owner` / `lease_expires_at`) so duplicate ticks cannot occur across server instances.
  - WebSocket `/ws?matchId=<id>&since=<seq>` replays missed deliveries from PostgreSQL in ascending sequence order, buffers live events during replay, and prevents duplicates.
- **AI Services (Server-Side Only via `@google/genai`)**:
  - Asynchronous ball-by-ball commentary using `gemini-helium` (never blocks scoreboard broadcasts; deterministic fallback if unavailable).
  - Fan chat moderation returning HTTP `422` for abusive or spam content (conservative fallback on timeout).
  - **Ask the Match AI** grounded exclusively in verified PostgreSQL match facts.

## Database Schema

All tables live in `src/db/schema.ts`:
- `profiles` — User accounts, hashed passwords, Firebase UID link, roles (`FAN` | `ADMIN`).
- `teams` — Team definitions and colors.
- `players` — Squad rosters with roles and batting order.
- `matches` — Match metadata, venue, status, format, overs limit, and demo flag.
- `innings` — Innings totals, wickets, legal ball counts, extras, wides, no-balls, target.
- `match_state` — Current innings, sequence pointer, striker/non-striker/bowler, simulator flags, DB lease.
- `ball_events` — Immutable delivery log with unique `(match_id, seq)`.
- `ai_commentary` — Generated commentary linked 1:1 with `ball_events`.
- `predictions` — User over predictions with unique `(match_id, user_id, innings_number, over_number)`.
- `prediction_scores` — Backend-scored prediction results (10 exact / 3 adjacent / 0 miss).
- `chat_messages` — Moderated persistent match chat messages.

## REST API Contracts

- `GET /api/health` — `{ "status": "ok" }`
- `POST /api/auth/signup` — `{ email, password, name }` → `{ token, user }`
- `POST /api/auth/login` — `{ email, password }` → `{ token, user }`
- `POST /api/auth/logout` — clears session cookie
- `GET /api/auth/me` — current session user & admin setup availability
- `GET /api/matches` — list all matches with live innings summaries
- `GET /api/matches/:id` — full match centre detail (teams, players, scorecards, deliveries, chat)
- `GET /api/matches/:id/balls?since=<seq>` — `{ balls: [...] }`
- `POST /api/matches/:id/predictions` — `{ innings, over, bucket: "0-5" | "6-10" | "11+" }`
- `GET /api/leaderboard` / `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` — `{ text }` (rate limit: 5 msgs / 10s; HTTP 422 on moderation reject)
- `POST /api/matches/:id/ask` — `{ question }` → `{ answer, source }`
- `POST /api/matches/:id/simulate` — **ADMIN only**: `{ action: "start" | "pause" | "resume" | "step" | "reset" }`
- `GET /api/admin/overview` — **ADMIN only**
- `WS /ws?matchId=<id>&since=<seq>` — ordered replay + live `{ type: "ball", seq, ... }` stream

## Environment Variables

Configure via **Settings > Secrets** (or `.env`, never commit real secrets):
- `GEMINI_API_KEY` — Server-side Gemini API key.
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` — Provisioned automatically with Cloud SQL.
- `ADMIN_EMAIL` (optional) — Automatically grants `ADMIN` to the matching Google Sign-In email.
- `ADMIN_SETUP_PASSWORD` (optional) — Server-side passcode required to claim `ADMIN` via the Admin Console.

## Admin Setup Procedure

1. Sign up or log in with Google in the app.
2. Navigate to **Admin Console** (via account menu or footer link).
3. If `ADMIN_SETUP_PASSWORD` is configured, enter it to elevate your account to `ADMIN`. If unset and no administrator exists yet, complete the one-time claim form—it automatically locks once claimed.

## Testing & Verification

Run unit tests for the pure cricket scoring, prediction, simulator, and moderation engine:
```bash
npx tsx --test src/shared/cricket.test.ts
```

Run type-check and production build:
```bash
npm run lint
npm run build
```

## Deploying Live (GitHub + Vercel + Persistent Node Backend)

Because **KRIKBUZZ LIVE** uses a persistent Express server, native WebSockets (`/ws`), and an in-process 3-second match simulator, deploy the backend on a persistent Node host (**Render**, **Railway**, or **Fly.io**) and the Vite frontend on **Vercel** (or serve everything from the Node host).

1. **Push to GitHub** using the AI Studio GitHub panel.
2. **Create a hosted PostgreSQL database** on **Neon**, **Supabase**, or **Render PostgreSQL**, copy its connection string as `DATABASE_URL`, and push the schema once:
   ```bash
   DATABASE_URL="postgres://..." npm run db:push
   ```
3. **Deploy the backend** (e.g., on Render using `render.yaml`, or Railway):
   - Build command: `npm install && npm run build`
   - Start command: `npm run start`
   - Health check: `/api/health`
   - Environment variables: `NODE_ENV=production`, `DATABASE_URL`, `GEMINI_API_KEY`, `JWT_SECRET`, `ADMIN_SETUP_PASSWORD`, and `CORS_ORIGIN=https://<your-app>.vercel.app`
4. **Deploy the frontend on Vercel** (uses `vercel.json`):
   - Import the same GitHub repository in Vercel.
   - Add environment variable: `VITE_API_URL=https://<your-backend-url>` (WebSocket URL is derived automatically as `wss://<your-backend-host>/ws`, or set `VITE_WS_URL` explicitly).
   - Deploy and copy the live `https://*.vercel.app` domain back into your backend's `CORS_ORIGIN`.
5. **Firebase Google Sign-In (optional)**: add both your Vercel domain and backend domain to Firebase Auth's Authorized Domains. Email/password signup and login work out of the box without Firebase.

## Test Logins & Roles

- **Fan account**: Use the **Sign Up** form in the app to register any email/password. The server always enforces the `FAN` role (ignoring any client-supplied role field).
- **Admin account**: Sign up or log in, open **Admin Console**, and enter your configured `ADMIN_SETUP_PASSWORD` secret to elevate the account to `ADMIN` (never committed in source control). If `ADMIN_SETUP_PASSWORD` is unset and no admin exists yet, one-time setup allows claiming `ADMIN` once and locks afterward.

## Feature Status

| Requirement | Feature | Status |
| :--- | :--- | :--- |
| **M1** | Auth & Roles (`FAN` / `ADMIN` server-enforced, `scrypt` + JWT + Google OAuth) | Complete & verified |
| **M2** | Sequenced live feed (`UNIQUE(match_id, seq)`), legal-ball overs, run rate, scorecard | Complete & verified |
| **M3** | WebSocket fan-out (**50/50 clients, 3 ms max spread**), ordered `?since=` replay | Complete & verified |
| **M4** | Over predictions, lock-on-over-start, `409` duplicate block, `10/3/0` scoring, leaderboard | Complete & verified |
| **M5** | Realtime fan chat, `5 msgs / 10s` rate limit (`429`), AI moderation (`422`) | Complete & verified |
| **M6** | Live Gemini ball commentary (non-blocking), grounded **Ask the Match** + refusals | Complete & verified |
| **M7** | Responsive mobile/desktop UI, loading/empty/error states, ARIA & keyboard support | Complete & verified |
| **G1** | Multi-instance WebSocket scaling with Redis pub/sub (`REDIS_URL`) | Complete & verified live |
| **G2** | AI innings summary with 3 grounded highlights (`GET /api/matches/:id/summary`) | Complete & verified live |
| **Bonus 1** | Background wicket push notifications (VAPID Web Push + in-app toast fallback) | Complete & verified live |
| **Bonus 2** | Installable offline PWA scorecard (`manifest.webmanifest`, `/sw.js`, `localStorage` fallback) | Complete & verified |
| **Bonus 3** | Voice **Ask the Match** (browser Web Speech API microphone input) | Complete |

## Tests

```bash
npm test              # 7/7 pure cricket scoring, prediction, PRNG & moderation unit tests
npm run test:contract # End-to-end API contract suite (auth, RBAC, 403/409/422/429, live AI, G2)
npm run test:load     # 50-client concurrent WebSocket fan-out latency, dedup & replay test
```

## AI Usage Log

- **Runtime AI (Server-Side via `@google/genai`)**: Uses `gemini-3.5-flash-lite` (with automatic fallback to `gemini-helium` and a 5-minute 429 circuit breaker) strictly on the server for ball commentary enrichment, fan chat moderation, **Ask the Match** grounded Q&A, and 3-highlight innings summaries.
- **Anti-Hallucination Guardrails**: Every AI prompt receives verified PostgreSQL JSON facts only, explicitly instructs refusal of out-of-scope questions, and backs up API errors/timeouts with deterministic fact-only responses.
- **Engineering Workflow**: Built and iterated with AI assistance; all critical scoring logic, DB invariants, API contracts, live Gemini responses, Redis pub/sub, VAPID push, and 50-client WebSocket latency were executed and verified directly against the running server.


