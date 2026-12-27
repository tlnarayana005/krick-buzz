# Krikbuzz Live

A mobile-first cricket match centre built with React, Vite, Tailwind, Zustand, Express, raw WebSockets and PostgreSQL. Two simulated teams play repeating T20 games. Fans can follow live deliveries, ask questions, predict overs, compare scores and chat.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the event flows, design trade-offs and scaling limits.

## Project layout

Run npm commands from the project root. One package manifest and lockfile cover both apps. Vite builds the frontend into the root `dist/` folder, which Express serves alongside the API.

| Directory | Contents |
|---|---|
| [frontend/src](frontend/src) | React entry point, components, Zustand state, match updates and styles |
| [frontend/public](frontend/public) and [frontend/pwa](frontend/pwa) | Artwork, app manifest, offline worker and cache generation |
| [backend/src](backend/src) | Express app and server, HTTP routes, database, match simulation, AI and realtime delivery |
| [backend/scripts](backend/scripts) | Database setup and local account seeding |
| [shared](shared) | Cricket scoring and statistics reused by both apps |
| [frontend/tests](frontend/tests), [backend/tests](backend/tests) and [shared/tests](shared/tests) | Tests grouped by owner, with backend unit and integration suites separated |
| [scripts](scripts) | Smoke checks and demo socket watcher |
| [docs](docs) | Original design plan |

Generated output, installed packages, local PostgreSQL data and private settings stay in ignored directories or files.

## Run the prepared Windows project

Open a VS Code terminal in Krikbuzz-Live. Stop an older Node process with Ctrl+C. The prepared machine already has an ignored local database and .env. Do not point this launcher at another database.

```powershell
.\Run-Krikbuzz.cmd
```

Open [the match centre](http://127.0.0.1:3000/). Keep the terminal running. In another terminal, use `npm.cmd run smoke` to check the homepage and three consecutive deliveries. If you change web files, run `npm.cmd run build` before restarting. For development use `npm.cmd run dev` in a second terminal with the backend listening on port 3000. Offline caching is enabled only in the production build.

The launcher reuses PostgreSQL if it is ready on port 55437. Each new database start writes a separate log under `.local\postgres-*-*.log`. If startup fails, check the log named in the terminal.

## Set up a fresh checkout

Use Node 22.12 or newer (tested with Node 24), npm and an empty PostgreSQL database. Start PostgreSQL, copy .env.example to .env, and replace DATABASE_URL with the connection string for your application database. Use an account allowed to create tables. Never commit .env.

```sh
npm ci
npm run setup
npm run build
npm test
npm start
```

Setup creates the seven tables and demo match on a fresh database. On subsequent runs it checks for the demo row and preserves its cursor. Schema changes to existing installations require separate migrations. Only the prepared Windows cluster supports the db:start and db:stop shortcuts.

| Variable | Purpose |
|---|---|
| DATABASE_URL | Required PostgreSQL connection string |
| HOST, PORT | Default to 127.0.0.1 and 3000. Render supplies PORT. |
| REDIS_URL | Shared Redis service for cross-server fan-out and chat limits. Leave blank for local one-server scoring. |
| GEMINI_API_KEY, GEMINI_MODEL | Server-only key and model for moderation and narration. Never prefix secrets with VITE_. |
| AI_DAILY_LIMIT | Default 200 narration attempts per process per UTC day. Restarts reset the counter. Chat moderation is separate. Set 0 for template-only narration. |

Without Gemini, verified match answers, commentary and highlights still work through templates. Chat returns 503 when a required check is unavailable. A configured but unreachable Redis prevents initial startup.

## Test logins

On a **local development database only**, run `npm run seed:local` once while PostgreSQL is running. It creates both accounts together with separate random passwords. Open the ignored file `.local/test-logins.json` on your machine to see them. Never share the file or put its contents in Git. Existing accounts and credentials are never overwritten.

| Email | Role | Expected access |
|---|---|---|
| fan@krikbuzz.test | fan | Submit predictions and chat, receive 403 on simulate |
| admin@krikbuzz.test | admin | Can request a due simulator tick |

You can also sign up from the website. Public signup always creates a fan. For API testing, log in and supply the returned token as `Authorization: Bearer <token>`. Sessions expire after one day. The browser sign-out action clears its stored session.

## Try the demo

- Open Commentary and filter wickets. Switch to Scorecard for batting, bowling and completed innings highlights.
- Choose a bucket before the over's first delivery. Exact predictions earn 10, adjacent predictions 3 and opposite predictions 0. The leaderboard resets with each new game.
- Ask “Who is the top scorer?”, “Last five overs”, “First innings score” or “Bowling figures”. Ask about weather or bowling speed to exercise missing-data refusals. The most recent five overs include a partial over. Unsupported wording may be declined.
- Use the microphone or speaker if available. The browser may process voice online. Text input remains available when connected.
- Use the bell to opt in to wicket alerts while the page is open. These are browser notifications, with no closed-browser push subscription.

## Verification

| Command | What it checks |
|---|---|
| `npm test` | Scoring, rollback behavior, replay, moderation, verified answers, browser state and worker caching |
| `npm run test:api` | All required HTTP routes, role enforcement, duplicate requests, two simultaneous ticks, a forced rollback, live WS frame and rollover |
| `npm run test:live` | Two HTTP servers, 50 socket clients, Redis delivery across reconnects and a shared 5-in-10-second chat limit |
| `npm run test:contract` | The three suites above, stopping on failure |
| `npm run smoke` | Running local server, REST and socket agreement, reconnect and three-ball sample of database emission intervals |
| `npm run watch:demo` | Print the next three ball frames from the running local server |

Use a development database with CREATE SCHEMA privileges for integration tests. They create and remove isolated schemas. test:live also needs REDIS_URL. test:api substitutes moderation and limiter decisions so it does not send chats to a provider. npm test uses simulated Gemini responses.

## Feature status

The production build and 32 unit tests passed locally. The local demo serves the scorecard and commentary. Ask the Match shows whether Gemini selected the wording or the server used a fallback. Chat needs both Redis and Gemini. Live moderation, two-server replay, device permissions and hosted offline reload still need end-to-end checks.

## Deployment

Express serves the built frontend, /api and /ws on one host. The simulator runs continuously in the Node process. A static Vite deployment alone only serves the interface.

1. In Render, select **New > Blueprint** and connect the repository. Use the branch containing [render.yaml](render.yaml).
2. Review the paid resources before deploying. The blueprint requests two web instances, PostgreSQL and Key Value in Singapore. Set GEMINI_API_KEY in the dashboard. The blueprint supplies the database and Redis connections and runs setup before deployment.
3. Open the public service URL in a private window. Run `npm run smoke -- https://YOUR-SERVICE.onrender.com` against the same URL. Check that deliveries advance, reconnect works and a signed-in fan can use chat and predictions.
4. Check billing, backups and storage through 31 January 2027. Monitor the demo sequence as well as /api/health.

## AI usage log

The project brief specified the API, replay protocol, scoring rules and safeguards for match answers. ChatGPT helped refine the design, generated frontend and backend code, and assisted with testing and debugging. At runtime, Gemini moderates chat and selects wording and highlights from verified scorecard facts. The server calculates all statistics.
