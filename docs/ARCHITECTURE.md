# Krikbuzz Live architecture

One Node process serves the built React app, Express routes and a raw WebSocket endpoint. Copies of that process share PostgreSQL and optionally Redis. The browser never receives service credentials.

```mermaid
flowchart TD
  B["React + Zustand"] -->|HTTP| N["Express and ws"]
  N -->|Ordered events| B
  N -->|Tick, picks, chat and replay| D[(PostgreSQL)]
  N -->|Committed events| R["Redis Pub/Sub"]
  R --> N
  R --> P["Second Node process"]
  P --> D
  N -->|Chat text or verified facts| G["Gemini"]
  B --> C["Cached shell and local snapshot"]
```

## Contract

| Interface | Behavior |
|---|---|
| GET /api/health | Returns `{"status":"ok"}` |
| POST /api/auth/signup | email, password, name. Returns 201 with token and user. Duplicate email returns 409. |
| POST /api/auth/login | email, password. Returns token and user. Invalid credentials return 401. |
| GET /api/matches | matches includes demo, first_seq, last_seq, scorecard and stored summaries |
| GET /api/matches/:id/balls?since=N | balls strictly after N, ordered ascending, up to the captured head |
| /ws?matchId=demo&since=N | Raw JSON ball frames, increasing integer seq. Invalid cursor syntax returns HTTP 400. Future cursors and unknown matches close with 1008. |
| POST /api/matches/:id/predictions | Authenticated innings, over and bucket. One-based over in current innings. Duplicate or closed pick returns 409. |
| GET /api/matches/:id/leaderboard | game_no, through and leaderboard. Ties use user ID. |
| POST /api/matches/:id/chat | Authenticated text. Blocked 422, rate-limited 429, unavailable checks 503. |
| POST /api/matches/:id/ask | question up to 300 characters. Returns answer including specific missing-data refusals. |
| POST /api/matches/:id/simulate | Missing or expired session 401, fan 403. Admin receives the new ball or null if not due. |

The client stores a random bearer token in sessionStorage. The database stores its digest and expiry. Passwords use salted scrypt. Role checks reload the user from PostgreSQL. Never use the local account seeder on a hosted database.

## How a ball becomes visible

```mermaid
sequenceDiagram
  participant N as Winning replica
  participant D as PostgreSQL
  participant R as Redis
  participant H as Socket hubs
  participant G as Gemini
  N->>D: Lock match and check due time
  N->>D: Insert delivery, settle over and advance cursor
  D-->>N: Commit
  N->>R: Publish ball
  R-->>H: Fan out to each room
  N->>G: Choose a verified commentary line
  G-->>N: Fact ID or fallback on failure
  N->>D: Fill missing commentary by match and seq
  N->>R: Publish commentary patch
  R-->>H: Merge by original seq
```

Each replica checks every 250 ms. The winner sets the next due time two seconds ahead using the database clock. Server startup and admin simulation use the same lock. The three-second cadence is a target under normal conditions. Rollback preserves last_seq because increment and insert share a transaction. Stored delivery numbers stay contiguous across game loops.

The simulator supports two 20-over innings, legal bowler wickets, automatic one-run wides and no-balls. A chase, ten wickets or the overs limit ends an innings. It excludes byes, run-outs and other full cricket-law cases. Batting names are simulated squad numbers.

Predictions acquire the same match lock before checking whether the first delivery exists. A wide starts the over without consuming a legal delivery. The unique key is (match_id, user_id, innings, over). Six legal balls or an innings ending settles only rows with NULL points in the same transaction. Bucket distance awards 10, 3 or 0. A new game clears this match's picks and increments game_no. Historical balls and innings remain. The exact prediction payload has no game number, so a stale client cannot pin a pick to an older game.

## Replay and recovery

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant D as PostgreSQL
  participant R as Redis
  F->>H: Connect since 40
  H->>H: Register REPLAYING
  H->>D: Capture head 42 and read 41 through 42
  R-->>H: Queue 42 and 44
  D-->>H: Return 41 and 42
  H-->>F: Send 41 then 42
  H->>H: Remove duplicate 42
  H->>D: Fetch missing 43
  H-->>F: Send 43 then 44
  H->>H: Empty queue then LIVE
```

A socket only advances for its next contiguous ball. Commentary can arrive early and is queued by seq. Leaderboard, summary and chat frames do not advance the cursor. Replay uses 250-row pages and shares identical in-flight reads. Queues above 256 entries or a socket buffer over 1 MiB trigger a reconnect. This prevents unbounded memory use. Heartbeats remove dead sockets.

Redis Pub/Sub can lose messages. Every two seconds a hub checks the database head per active match and replays missing balls even if the final publish was lost. Chat is live-only. The website fetches the current game's history from first_seq through last_seq on reconnect, then opens the socket from that snapshot. The local snapshot includes score, balls and cursor together. The service worker caches only public shell assets. Browser notifications require an open page and permission.

## AI and chat boundaries

- Redis server time and one atomic sorted-set script enforce five valid attempts per user in a rolling ten-second window across replicas and matches. Each attempt has a distinct ID. Only approved messages are persisted and published.
- Ask pins game_no and last_seq. Plain functions calculate runs, wickets, batting rates, bowling figures, partnerships, recent overs and chase state. Supported questions select the relevant facts. Unknown or unsupported questions receive a refusal.
- Gemini selects wording IDs from verified sentences. No unverified free-form response reaches the scorecard. The score plus two selected facts form each innings summary. Timeout, quota, invalid output or a missing key triggers deterministic narration. Chat fails closed.
- The repair task checks recent deliveries and the two most recent games for missing narration. It is bounded, so a long outage can leave older historical narration blank.

## Decisions and limits

| Decision | Reason and trade-off |
|---|---|
| ws over Socket.IO | Plain clients require raw frames. Heartbeats and replay are explicit. |
| PostgreSQL over MongoDB | Relational constraints and one match transaction are easy to inspect. A busy match row can serialize writers. |
| Register before querying | A query-then-subscribe gap can lose a delivery. Buffering costs per-socket memory. |
| Redis over sticky routing | Both hubs see the same events. Durable recovery still requires PostgreSQL. |
| Verified statistics over raw model prompting | Deterministic math prevents fabricated totals. Supported question wording is narrower. |
| Paid managed hosting over sleeping services | Persistent replicas support a continuously advancing demo. The configuration needs billing approval and operational checks. |

At 100,000 fans, memory and descriptor limits can dominate connection setup. During play a 500-byte event every two seconds requires roughly 25 MB/s before overhead. Serialize once per hub, bound slow queues and distribute sockets. A reconnect wave can saturate the database pool. Use jitter, shared reads and indexed recovery. At higher write rates, measure lock waits before redesigning settlement. The 50-client suite tests correctness, not capacity.

Two-second cadence produces 43,200 rows per day. Measure table and index growth before promising an uptime window. No archive job removes contracted replay history. The AI limit is process-local and excludes chat costs. Public launch still needs traffic limits on authentication and Ask, operational monitoring, spending controls and a verified backup restore.
