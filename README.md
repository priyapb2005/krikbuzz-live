# Krikbuzz Live

A mobile-first, real-time cricket match centre with sub-second WebSocket delivery, gap-free reconnect replay, over predictions with live leaderboard, rate-limited AI-moderated fan chat, and strictly grounded AI commentary, innings summaries, and Q&A.

## Architecture

```mermaid
flowchart LR
  subgraph Client["Mobile-First React PWA"]
    UI["Scoreboard / Feed / Scorecard / Predict / Chat / Ask AI"]
    SW["Service Worker + Local Cache"]
  end

  subgraph Backend["Node.js + Express + ws"]
    API["REST API (/api/*)"]
    WS["WebSocket Hub (/ws?matchId&since)"]
    SIM["Demo Ball Simulator (2.5s loop)"]
    PUB["Pub/Sub Adapter (Local / Redis)"]
    AI["Grounded AI Layer (Gemini/Groq/OpenRouter/OpenAI + Local)"]
    DB[("SQLite (WAL mode)")]
  end

  UI <-->|REST + Bearer JWT| API
  UI <-->|WebSocket| WS
  SW -.->|Offline Scorecard| UI
  SIM -->|ACID Tx + seq| DB
  SIM -->|ball / scored / summary| PUB
  SIM -.->|async non-blocking| AI
  AI -.->|commentary / summary| PUB
  API --> DB
  API --> AI
  API --> PUB
  PUB --> WS
```

## Quick Start

Requires **Node.js 22+** (uses built-in `node:sqlite` — zero native build steps required).

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. The always-live `demo` match (**India vs Australia · T20 Live Classic**, 6 overs/innings) auto-starts and loops forever at 1 ball every 2.5 seconds.

### Default Admin Account
- **Email**: `admin@krikbuzz.live`
- **Password**: `Admin@12345` (override via `ADMIN_EMAIL` / `ADMIN_PASSWORD`)

All public sign-ups (`POST /api/auth/signup`) are always assigned the `fan` role server-side.

### Environment Variables

See `.env.example` for all options:
- `PORT` (default `3000`)
- `SIM_INTERVAL_MS` (default `2500`, capped at `<= 3000`)
- `REDIS_URL` — enables Redis pub/sub fan-out across 2+ instances (**G1**)
- `LLM_PROVIDER` / `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` — optional external LLM; when unset, a strictly grounded local engine handles commentary, moderation, Q&A, and innings summaries with zero hallucinations.

### Multi-Instance Scaling with Redis (G1)

```bash
docker compose up --build
```

Runs 2 backend instances (`api-1`, `api-2`) sharing events through Redis pub/sub behind an Nginx reverse proxy on port `3000`.

## Running Tests

```bash
npm test
```

- `tests/unit.test.mjs` — scrypt password hashing, HMAC JWT tampering, legal-ball cricket math (overs/run rate/extras/bowler figures), prediction bucket scoring, sliding-window rate limiter, chat moderation, and numeric grounding verifier.
- `tests/contract.test.mjs` — full API contract test including:
  - `GET /api/health`
  - Auth & role escalation protection + admin-only `POST /api/matches/:id/simulate`
  - Prediction locking, duplicate rejection, exact 10-pt scoring, and leaderboard updates
  - **50 concurrent WebSocket clients** receiving each ball in **~12 ms max (< 1 s)**
  - **Reconnect replay** verifying missed balls `[8, 9, 10]` arrive strictly in order before live ball `[11]`
  - Fan chat moderation (`422`) and rate limit (`5 / 10s -> 429`)
  - Grounded `Ask the match` answers and out-of-scope refusal

## Required API Contract

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (role always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Includes always-live `demo` match and `mi-vs-csk` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Every ball strictly after `seq`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replay missed balls first, then live `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); locks when over starts |
| `GET /api/matches/:id/leaderboard` | Public | Live rankings (10 exact, 3 adjacent, 0 far) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }`; 5 msgs/10s (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Public/Bearer | `{ question }` → `{ answer, grounded, refused, sources }` |
| `POST /api/matches/:id/simulate` | Admin | Bowls next ball (or `{ action: "four"|"six"|"wicket"|"over"|"start"|"pause"|"reset" }`) |

## Walkthrough Notes

### 1. How a reconnecting fan gets missed balls (zero gaps, zero duplicates)
Every delivery for a match receives a strictly monotonically increasing integer `seq` inside a single SQLite `BEGIN IMMEDIATE` transaction (even across demo match loop resets, `seq` never goes backward). When a fan reconnects to `/ws?matchId=<id>&since=<lastSeq>`, [`MatchWsHub`](server/wsHub.js):
1. Adds the socket to the match room **before** querying the database, with `replaying = true` and `lastSentSeq = since`.
2. Any live ball published during the replay query is pushed into that client's per-socket `buffer`.
3. Queries `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC` and sends every missed ball in order, advancing `lastSentSeq`.
4. Sets `replaying = false` and flushes `buffer`, dropping any event with `seq <= lastSentSeq`.

### 2. How we stop the AI from inventing stats
- **Non-blocking commentary (`M6a`)**: The ball is persisted and fanned out to WebSockets *before* AI runs via `setImmediate`. The prompt contains only that delivery's JSON fields.
- **Grounded Q&A (`M6b`)**: Exact batting, bowling, extras, overs, and fall-of-wickets stats are computed deterministically from stored SQLite deliveries — never asked from LLM memory.
- **Out-of-scope refusal**: Questions about weather, tickets, umpires, career stats, ball speeds, or predictions are refused immediately.
- **Numeric guardrail verifier (`verifyGroundedNumbers`)**: Every number appearing in an external LLM response is extracted and checked against the set of numbers present in the verified JSON match context. If any unverified number appears, the LLM reply is discarded and the deterministic grounded engine answers (or refuses).

### 3. What breaks first at 100,000 concurrent fans (and how to fix it)
1. **Single-process SQLite writes & replay storm on reconnect**: If 30k fans drop on a flaky mobile tower and reconnect together, querying SQLite per socket saturates I/O. *Fix*: Keep the last N hundred balls in a hot Redis ring buffer / in-memory cache per node and move persistent storage to PostgreSQL with read replicas.
2. **Single Node event loop / WebSocket fan-out CPU & RAM**: 100k sockets consume ~1.5–3 GB RAM and serializing `JSON.stringify` repeatedly burns CPU. *Fix*: Pre-serialize each event **once** per room (already done in `wsHub.js`), disable `perMessageDeflate` (already done), and scale horizontally behind L4/L7 load balancers across 10–20 WS gateway nodes subscribed to Redis pub/sub (or NATS/Kafka).
3. **Thundering herd on REST polling & initial page load**: Cache `GET /api/matches`, `GET /api/matches/:id`, and `GET /api/matches/:id/leaderboard` at the CDN/edge with 1–2s `stale-while-revalidate` and jittered client exponential backoff on WS reconnect (already implemented).
4. **LLM rate limits & cost during viral moments**: Only generate **one** commentary line per delivery (shared by all 100k fans), **one** summary per innings, and cache repeated "Ask the match" questions per `(matchId, lastSeq, normalizedQuestion)`.
