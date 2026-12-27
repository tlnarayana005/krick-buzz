# Krikbuzz Live | Phase 0 design review

**21–26 December 2026 · Buffer 27 December · Demo through 31 January 2027**

**Recommendation — proceed with one Node app.** Serve the Vite build, Express routes and raw WebSockets on one origin. Run the simulator and short async AI tasks in that process. Deploy two identical copies for G1. Use plain JavaScript, explicit SQL through pg, Redis and the server-only @google/genai SDK. React, Zustand and Tailwind own the mobile UI. No separate queue service, ORM or microservices.

The strongest interview demo is a forced disconnect while a wicket falls. Resume on the other instance, see the wicket exactly once, then show how the score stayed correct while Gemini was unavailable. The schedule is tightest on days 3 and 5. Keep one match screen and one supported simulation format.

## 1 · Decisions

| Choose | Alternative | Why and cost |
|---|---|---|
| ws on Node, browser WebSocket | Socket.IO | A plain client must receive JSON directly at the contracted URL. Socket.IO adds protocol framing. We implement heartbeat, retries and replay. |
| PostgreSQL | MongoDB | One transaction can lock the match, insert a delivery and score predictions. Composite keys and relational constraints are simple to inspect. MongoDB supports transactions too, but the data has little need for flexible documents. |
| Buffer then drain | Query then subscribe | A commit between the query and subscription disappears from both. A short bounded socket queue closes this window. |
| Compute facts, then narrate | Prompt with ball history | SQL and tested functions give reproducible arithmetic and smaller inputs. We must define supported questions and decline others. |
| Redis Pub/Sub | Sticky routing with local broadcast | Fans on instance B need events generated on A. Affinity alone cannot do that. Redis adds an outage mode, so PostgreSQL remains the replay source. |
| Paid Render web replicas, managed Postgres and paid Redis-compatible Key Value in one region | Free Render services or one small VPS | Free web sleeps after 15 idle minutes and free Postgres expires after 30 days. A VPS needs patching, backups and restart supervision. Managed hosting costs more and still needs recovery tests. Confirm two-replica plan eligibility and budget before spending. |

**Operations.** Keep two replicas running, automatic billing and restarts enabled, TLS/WSS, persistent DB backups and environment secrets configured. Use the platform health check and an external probe that verifies advancing demo seq, with alerts on stalls, disk and quota. Reconnect with jitter after deploys. Test killing one replica and restarting Redis. No scheduled manual wake-ups. Outages remain possible. This is a proposal, with no purchases or provisioning.

## 2 · Contract freeze

| Interface | Required behavior |
|---|---|
| GET /api/health | {"status":"ok"} |
| POST /api/auth/signup · POST /api/auth/login | {email,password,name} · {email,password} → {token,user}. Signup always creates fan. Store salted password hashes. Verify Bearer token and load role server-side. Never return the hash. |
| GET /api/matches | Include demo. Propose current score, game number and matching last seq for fast first paint. |
| GET /api/matches/:id/balls?since=<seq> | {"balls":[...]} with every seq strictly greater than since, ascending. Stream the JSON array in DB batches for long histories. |
| /ws?matchId=<id>&since=<seq> | Raw JSON ball frames with "type":"ball" and increasing integer "seq". Commentary patches reference the original seq. |
| POST /api/matches/:id/predictions | {innings,over,bucket}. Accept only 0-5, 6-10 or 11+ as strings. Started over → 409. |
| GET /api/matches/:id/leaderboard | Current game points, descending. Break ties by user ID. |
| POST /api/matches/:id/chat | {text}. Five attempts per user per rolling ten seconds. Gemini abuse rejection → 422. |
| POST /api/matches/:id/ask | {question} → {"answer":"..."} including specific missing-data replies. |
| POST /api/matches/:id/simulate | Check authentication first → 401 if absent, 403 for fan. Admin uses the same guarded simulator path. |

Only specified response fields and statuses are frozen. Proposed defaults include duplicate prediction 409, rate limit 429 and unavailable moderation 503. Confirm unspecified details against any evaluator fixtures.

## 3 · PostgreSQL DDL for review

Design only. The demo uses two innings per game, one-based overs and distinct player names per squad. Start with runs, wides, no-balls and bowler wickets on legal balls. Exclude byes and run-outs from this simulator. Every delivery has its own seq, including extras.

```sql
CREATE TABLE users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin'))
);

CREATE TABLE matches (
  id text PRIMARY KEY,
  team_a text NOT NULL,
  team_b text NOT NULL,
  overs_limit smallint NOT NULL DEFAULT 20 CHECK (overs_limit > 0),
  game_no integer NOT NULL DEFAULT 1 CHECK (game_no > 0),
  innings smallint NOT NULL DEFAULT 1 CHECK (innings IN (1,2)),
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  next_ball_at timestamptz NOT NULL DEFAULT now(),
  finished boolean NOT NULL DEFAULT false,
  CHECK (team_a <> team_b)
);

CREATE TABLE innings (
  match_id text NOT NULL REFERENCES matches(id),
  game_no integer NOT NULL CHECK (game_no > 0),
  innings smallint NOT NULL CHECK (innings IN (1,2)),
  ended boolean NOT NULL DEFAULT false,
  highlights text[] CHECK (highlights IS NULL OR (ended AND cardinality(highlights) = 3)),
  PRIMARY KEY (match_id, game_no, innings)
);

CREATE TABLE balls (
  match_id text NOT NULL,
  seq bigint NOT NULL CHECK (seq > 0),
  game_no integer NOT NULL,
  innings smallint NOT NULL,
  "over" smallint NOT NULL CHECK ("over" > 0),
  striker text NOT NULL,
  non_striker text NOT NULL,
  bowler text NOT NULL,
  bat_runs smallint NOT NULL CHECK (bat_runs BETWEEN 0 AND 6),
  extra text NOT NULL DEFAULT 'none' CHECK (extra IN ('none','wide','no_ball')),
  extra_runs smallint NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  wicket boolean NOT NULL DEFAULT false,
  commentary text,
  emitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, game_no, innings)
    REFERENCES innings(match_id, game_no, innings),
  CHECK (striker <> non_striker),
  CHECK ((extra = 'none') = (extra_runs = 0)),
  CHECK (extra <> 'wide' OR bat_runs = 0),
  CHECK (NOT wicket OR (extra = 'none' AND bat_runs = 0))
);
CREATE INDEX balls_by_over ON balls (match_id, game_no, innings, "over", seq);

CREATE TABLE predictions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL,
  user_id bigint NOT NULL REFERENCES users(id),
  game_no integer NOT NULL,
  innings smallint NOT NULL,
  "over" smallint NOT NULL CHECK ("over" > 0),
  bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  points smallint CHECK (points IN (0,3,10)),
  UNIQUE (match_id, user_id, innings, "over"),
  FOREIGN KEY (match_id, game_no, innings)
    REFERENCES innings(match_id, game_no, innings)
);
CREATE INDEX pending_over ON predictions (match_id, game_no, innings, "over")
  WHERE points IS NULL;

CREATE TABLE chat (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  user_id bigint NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (btrim(body) <> ''),
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_recent ON chat (match_id, id DESC);
```

**Loop decision requiring review.** The exact four-column unique key cannot retain identical picks across games. Keep predictions for the current game only. Show final standings until the next tick, then clear that match's predictions, advance game_no and start innings 1 atomically. Keep all balls and innings. A stale pick has no game ID in the contract, so disable offline submissions and refresh at rollover. If prediction history is required, archive completed picks separately before clearing. Never reset seq.

**One writer per tick.** Seed demo and its first innings together. Each replica checks every 250 ms. Lock the match row with SELECT … FOR UPDATE and recheck next_ball_at against the DB clock. Only the due transaction writes last_seq + 1, updates the match, settles any finished over and sets the next due time two seconds ahead. Commit before publishing. Losing replicas skip. No sequence gaps on rollback. Rebuild the score from current-game balls after restart. Convert pg bigint seq to a checked safe JS integer for JSON. Aim for ≤3 s between balls under normal operation.

**Prediction race.** In the same lock order, lock the match before checking the current game, open innings, bounds and first delivery. Reject any started over, even after a wide. Insert before releasing the lock. The first committed delivery closes betting. At six legal balls, chase completion, all out or innings limit, sum bat_runs + extra_runs. Map buckets to 0, 1, 2. Absolute distance 0/1/2 awards 10/3/0. Update only NULL points in the ball transaction. Unplayed overs earn nothing. Sum points by user for standings and publish after commit. No separate mutable totals.

## 4 · Event paths

### Live ball fan-out

```mermaid
flowchart TD
  T["Due simulator on A or B"] --> D["Postgres locks match and commits ball"]
  D --> R["Redis match channel"]
  R --> A["Node A · ws hub"]
  R --> B["Node B · ws hub"]
  A --> X["Fans on A"]
  B --> Y["Fans on B"]
  D -.-> C["Async commentary"]
  C --> R
```

Subscribe each hub before accepting sockets. Publish ball, approved chat, leaderboard and commentary through Redis, including to the writer's own hub. Serialize once per event per hub. Measure p95 commit-to-socket enqueue against 100 ms and separately test end-to-end delivery under 1 s. Neither is a measured result yet.

### Reconnect with overlapping delivery

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub B
  participant D as Postgres
  participant R as Redis
  F->>H: /ws?matchId=demo&since=40
  H->>H: Register REPLAYING with cursor 40
  H->>D: Read head and fetch through head in order
  R-->>H: Buffer 42 and 43
  D-->>H: 41 and 42
  H-->>F: 41 then 42
  H->>H: Drop duplicate 42
  H-->>F: 43
  H->>H: Empty queue, switch to LIVE
  R-->>H: 44
  H-->>F: 44
```

- Capture a fixed head after registration. Page through (since, head] in ascending order. In both states drop seq ≤ cursor and send only cursor + 1. If 44 arrives before 43, hold 44 and fetch the gap. Drain in sequence and switch to LIVE without an intervening await.
- Redis can lose even the final event after a DB commit. Check the DB head once per active match per hub every two seconds and on Redis recovery. Share missing rows across sockets. Bound queues and socket buffered bytes. Close slow peers for replay instead of silently dropping frames.
- The client saves score and last **applied** seq together. Reconnect with backoff and jitter. Ignore duplicate balls and merge commentary by seq without advancing the cursor. This gives one application per ball after recovery, without promising exactly-once network delivery.

### Commentary without blocking delivery

```mermaid
sequenceDiagram
  participant N as Node
  participant D as Postgres
  participant R as Redis
  participant G as Gemini
  N->>D: Commit ball and state
  D-->>N: Committed seq
  N->>R: Publish ball immediately
  N->>G: Async verified delivery facts
  alt Valid reply within deadline
    G-->>N: Commentary
  else Timeout, invalid output or quota
    N->>N: Render factual template
  end
  N->>D: Fill missing commentary for match and seq
  N->>R: Publish commentary patch if updated
```

Only the writer starts generation. Cap concurrent calls, use a short timeout and fall back on overload. Repair stale NULL commentary with templates after a crash. On innings close, save and publish three grounded highlights keyed by game and innings. Use the same fallback rule. Buffer early patches until the ball arrives and refresh recent balls on resume for missed patches.

**Ask the Match.** Pin game, innings and seq. Compute leaders, bowling figures, over totals, partnership since last wicket, fall of wickets, last five overs and chase state using the same score functions as the UI. Count legal balls separately from deliveries. Pass the question as untrusted input and only relevant verified JSON facts. Instruct Gemini to use only supplied numbers and identify missing data. Have it choose allowed fact IDs and phrasing templates. Validate against the requested metric and fill values server-side. Reject unsupported claims even if the number exists elsewhere. Example — “How fast was that ball?” → “Bowling speed isn't recorded.” No raw feed, model-generated SQL or unverified prose. Reuse facts for G2.

**Chat.** One atomic Redis sorted-set operation via Lua uses server time, removes entries at least 10 seconds old, checks count, inserts a unique request ID and expires the user key. Count attempts across matches and replicas. Moderate before saving or publishing. Fail closed if moderation or rate limiting is unavailable. Keep AI calls outside DB locks.

## 5 · What breaks at 100,000 fans?

For a single small instance, expect connection limits or memory to fail first while connecting, then CPU or bandwidth during broadcasts. Actual order depends on host limits, traffic and slow clients. The screenshots' per-node capacity estimate needs measurement.

| Pressure | Concrete response |
|---|---|
| 100k sockets and growing send queues | Measure open descriptors, RSS and buffered bytes. Heartbeat dead connections, bound queues, distribute sockets over replicas. |
| One 500-byte frame × 100k every 2 s ≈ 25 MB/s before overhead | Encode once, send in batches yielding to the event loop, measure lag and egress. Chat and commentary add traffic. |
| 100k reconnects in 10 s ≈ 10k replay requests/s | Jitter retries, cap DB pool, share recent ordered balls per hub, use indexed DB recovery for older cursors. New UI sessions start from a consistent snapshot. |
| Bursty picks contend on one match row and scoring delays the next ball | Measure lock waits and settlement duration. Keep transactions short and score with one set-based update. At scale use per-over shared locks for picks and exclusive locks for closure, then benchmark again. |
| One call per 2 s = 43,200 commentary requests/day before chat or Ask | Share commentary across fans. Set a daily budget, use templates when idle or exhausted, cache identical questions by game and seq and reserve quota for moderation. |

At this cadence 42 days produce about 1.81 million balls. Measure actual DB size including indexes and commentary, then provision headroom. Never truncate contracted replay history. The 50-client test checks correctness, not 100k capacity.

## 6 · Build gates

Stop for review after every phase. Keep each commit dated when actually made.

| Date | Phase and exit test |
|---|---|
| Dec 21 | **1 · Core.** Schema, seed, signup/login, RBAC, health, matches, REST replay, admin simulate, demo and scorecard. Test extras, wickets, chase, rollback, restart and loop. |
| Dec 22 | **2 · Transport.** Raw ws, G1 and buffer-and-drain. Split 50 clients across two instances, delay replay, drop a publish and reconnect across nodes. Compare each applied seq to PostgreSQL. |
| Dec 23 | **3 · Fan actions.** Race duplicate picks against first ball, test all nine bucket pairs and partial overs, live standings, cross-node sliding window and Gemini 422. Sixth attempt blocked, expired slot reusable. |
| Dec 24 | **4 · AI.** M6a patches, G2 three highlights and M6b. Test quota, slow replies, wrong player with a valid number, prompt injection, unknown weather, speed and historical records. |
| Dec 25 | **5 · Mobile.** React, Vite, Zustand, Tailwind. Loading, empty, error, keyboard, focus and ARIA. Cache shell with service worker and public snapshot in IndexedDB. Show offline timestamp. Opt-in wicket notifications only on new live balls. SpeechRecognition feeds Ask, optional speech playback, text fallback. Closed-app push needs separate delivery infrastructure. |
| Dec 26 | **6 · Release.** Test every contracted route and WS frame. Incognito HTTPS/WSS, two replicas, restart, offline reload and sustained cadence. README.md with AI usage log, safe demo login instructions, .env.example placeholders, test evidence and final ARCHITECTURE.md. No real credentials in Git. |
| Dec 27 | **Buffer.** Reproduce and fix failures, rerun release checks, freeze scope. |

## 7 · Phase 0 walkthrough

**File ownership.** This document owns the proposed schema, wire contract, failure cases and review gates. No migration or application files yet.

**Three invariants.** Ball identity survives game resets. Prediction admission and the first delivery share a lock. A socket never advances past a missing seq.

**Interview practice**

1. Why can a unique constraint prevent duplicate picks but still admit a late prediction?
2. If the writer crashes after committing ball 43 and before publishing it, how does a fan recover even if ball 44 never arrives?

**Suggested commit** — `docs: define Krikbuzz Live contract, schema and replay design`

- [ ] Agree on game resets, over numbering, simulator scope and hosting budget.
- [ ] Walk through the 40–44 example and the first-ball race aloud.
- [ ] Review the staged diff for this document only and check for secrets. Run the DDL against fresh PostgreSQL in Phase 1.

**Primary references** — [Render free limits](https://render.com/docs/free) · [WebSockets](https://render.com/docs/websocket) · [Hosting plans](https://render.com/pricing) · [Redis delivery semantics](https://redis.io/docs/latest/develop/pubsub/) · [PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html) · [Gemini limits](https://ai.google.dev/gemini-api/docs/rate-limits)
