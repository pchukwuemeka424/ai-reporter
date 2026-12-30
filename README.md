# AI Reporter

AI Reporter, also called **AI Risk Desk** in the application, is a content research and editorial assistant. A team of AI agents researches one subject a day and writes a single consultant-style post, which is checked for accuracy, safety, depth and originality and then sent to a human editor for approval. The same approved text is used on LinkedIn and Facebook. A separate workflow prepares a daily research newsletter.

Posts are written for a global audience of professionals, business owners, technology practitioners and everyday technology users. Coverage spans cybersecurity, threats and vulnerabilities, AI and its governance, adoption and security, data protection and data loss prevention, deepfakes, children's online safety, digital transformation, emerging technology risks, business technology and everyday technology.

Every social media post requires human approval of its exact text before publication.

## Contents

- [Automation workflow](#automation-workflow)
- [One post per day](#one-post-per-day)
- [Upgrading an existing installation](#upgrading-an-existing-installation)
- [Daily schedule](#daily-schedule)
- [Dashboard features](#dashboard-features)
- [Architecture](#architecture)
- [Quick start with Docker](#quick-start-with-docker)
- [Local development](#local-development)
- [Telegram setup](#telegram-setup)
- [Production deployment](#production-deployment)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Limitations](#limitations)

## Automation workflow

```mermaid
flowchart TD
    A[Scheduled or manual start] --> Z{Date free and no job running?}
    Z -- No --> S[Return existing state]
    Z -- Yes --> B[Collect research from feeds]
    B --> C[Assign one subject tied to specific sources]
    M[Editor chooses a topic, angle and free date] --> D
    C --> D[Research the subject]
    D --> E{Evidence verified?}
    E -- No --> X[Discard and log the reason]
    E -- Yes --> F[Analyse mechanism, trade-offs and impact]
    F --> G[Choose one central idea and a fresh structure]
    G --> H[Write and copy-edit one post]
    H --> I[Validate wording and check for duplicates]
    I --> K[Fact-check, safety review and quality scoring]
    K --> L{All checks passed?}
    L -- No, rewrites remain --> H
    L -- No, limit reached --> X
    L -- Yes --> T[Save one post and send it for review]
    T --> U{Human decision}
    U -- Regenerate --> V[Rewrite in place and repeat all checks]
    V --> T
    U -- Reject --> W[Keep as rejected]
    U -- Delete --> Y[Remove from the calendar and cancel publication]
    U -- Approve --> P[Publish the same text to LinkedIn and Facebook]
```

### 1. Collect research and choose a topic

The background worker regularly collects articles from research feeds, including CISA's Known Exploited Vulnerabilities catalogue and ENISA. Each category also has standing reference sources. The assignment editor rotates through categories, prefers the one used least recently, and ties the day's subject to one to three sources about that same subject. An editor can also start a run manually, enter a topic, and choose from the angles suggested by the topic strategist.

### 2. Research and verify

The research agent extracts evidence and the verification agent confirms it against its sources. Breaking news and current vulnerabilities need a recent, dated source from a reliable publisher. If the evidence cannot be verified, that topic is dropped and the run can try one other.

### 3. Analyse and plan

The analyst covers how the subject works, why it matters, trade-offs, opportunities and implementation challenges. The strategist picks one central idea and a structure, opening and closing that differ from recent posts. A closing question is optional.

### 4. Write and edit

One writer produces a single post of at most 3,000 characters for both LinkedIn and Facebook. A copy editor improves grammar and clarity while preserving the facts.

Posts default to a global audience. Countries, currencies, national laws and regulators are allowed only when the subject requires them and the evidence supports them, or when an editor chose that region. Vendors, products and international standards may be named.

### 5. Review quality

Deterministic checks run first and reject generic AI phrasing, emojis, headings, long bullet lists, placeholders, cut-off text, unnecessary regional references, and any CVE identifier or statistic missing from the evidence. Duplicate detection follows, comparing the post with all earlier posts, including deleted ones:

- a SHA-256 fingerprint of the normalised text
- word sequence and vocabulary similarity, stricter for approved posts
- semantic similarity from embeddings, with borderline matches judged by the quality reviewer
- repeated openings, conclusions and structures

If embeddings are unavailable, stricter wording checks apply.

The fact checker accepts established technical explanation and general examples, and rejects unsupported statistics, incidents, research and invented client stories. The safety reviewer blocks unsafe content. The quality reviewer scores depth, accuracy, originality and writing, and flags hype, generic phrasing and mixed subjects. The default minimum quality score is 80.

A failing post is rewritten up to twice. If it still fails, it is discarded and the reason is logged on the job. No post is saved.

### 6. Approve and publish

Telegram and the dashboard act on the same record, which stores whether the approval came from Telegram or the dashboard and when.

- **Approve** creates one publication for each connected platform on the post's date, at a configured slot or 09:00. A post approved after its date waits until it is moved. Without a connected account, the post is ready to copy and mark as published manually.
- **Reject** keeps the post as rejected. Nothing new is generated automatically.
- **Regenerate** replaces the text in place and keeps the earlier version in its history. It also works on rejected posts. If the new version fails, the previous version is restored with the reason.
- **Edit** changes the text directly. Editing approved text sends it back for approval.
- **Delete** removes the post from every view, cancels its publications and invalidates its Telegram buttons and sign-off links.

An external reviewer can approve a single post through a private sign-off link that expires after 7 days. That decision is recorded as a dashboard approval with a note. Approved copy can also be sent by email through SMTP or Resend.

### Daily newsletter

A separate newsletter workflow selects up to five new research stories, skipping stories already used, and writes short summaries explaining why each one matters. It includes links to the original sources and delivers the newsletter through Telegram. The newsletter uses a low-cost model and prefers CheapInference when that provider is configured.

## One post per day

Each client has at most one post per calendar date. A unique index on `dailyKey` (`clientId:date`) enforces this in MongoDB. Scheduled, manual and chosen-topic runs share one job per date, which a worker claims atomically.

The scheduler skips dates that already have a post and dates whose post was deleted. Manual generation accepts any free date in the next 90 days and defaults to the next free one. A failed run does not occupy the date. Scheduled runs make up to three attempts, and up to three manual retries are allowed per date.

Each post keeps separate `generationStatus`, `approvalStatus` and `publishingStatus` fields. The older `status` field is kept in step for reports and analytics.

## Upgrading an existing installation

Existing drafts must be migrated to one post per date. Generation stays paused until this is done. Installations with nothing to delete migrate automatically.

```bash
npm run migrate:daily-posts              # preview only
npm run migrate:daily-posts -- --apply   # apply
```

With Docker, build the new image and run the migration before starting it:

```bash
docker compose stop worker web
docker compose build
docker compose run --rm --no-deps web npm run migrate:daily-posts
docker compose run --rm --no-deps web npm run migrate:daily-posts -- --apply
docker compose up -d
```

The migration keeps one post per date, preferring published, approved, pending and then rejected posts, followed by the highest quality score. **All other drafts and their approval, feedback, Telegram and sign-off records are permanently deleted.** Audit logs are kept. It also clears stored country values, moves default voice, audience and depth settings to the new defaults, and builds the new indexes. Back up the database first.

## Daily schedule

The default timezone is `Europe/London`.

| Time | Task |
| --- | --- |
| Every 4 hours | Refresh research feeds |
| 06:00 | Choose a subject and generate the day's post |
| 07:00 | Prepare a newsletter from recent research |
| 08:00 | Send the day's post to Telegram with approval buttons |
| 08:15 | Send the newsletter to Telegram |

Each schedule can be enabled, disabled, edited, or run manually on **Live Agents** (`/dashboard/live`). The same page configures the timezone, Telegram recipient, newsletter model, and daily automation spending limit. On first activation, automation starts with upcoming scheduled times. Content that finishes late is sent as soon as it is ready.

**Stop automation** in the dashboard header or on Live Agents pauses automated work. Running workflows pause at the next agent boundary and keep their completed work. **Run automation** resumes them and sends any pending deliveries for the current day. Authorized Telegram administrators can use `/stop` and `/run`. The selected state persists across restarts.

## Dashboard features

| Page | Purpose |
| --- | --- |
| Overview | See the current state of content and automation |
| Content Studio | Turn a topic into a post for a free date, then review, edit, improve, and approve it |
| Post Scores | Compare writing, depth and overall quality scores |
| Editorial Calendar | See saved posts by date and status; open one to edit, approve, reject, regenerate, move or delete it |
| Desk Evidence | Browse the source material collected as evidence |
| Knowledge Base | Upload research documents, guides, and policies, including PDF and DOCX files, for agents to retrieve |
| Live Agents | Watch agents pass work to each other and manage automation schedules |
| Agent Monitor | Review agent status, performance, and execution history |
| Cost Limits | Control AI spending |
| Topics & Pillars | Manage editorial themes and individual topics |
| Approvals | Review, edit, approve, reject, regenerate or delete posts |
| Analytics | Track content performance, audience engagement, and AI usage costs |
| Reports | View and print monthly performance reports |
| Settings | Configure AI models, audience region, depth, length, publishing, content pillars, branding, and mail |
| Integrations | Connect AI providers, Telegram, LinkedIn, Facebook, and email |
| Team & Access | Manage Telegram approvers |
| Audit Logs | Review approvals, publishing, and sign-off events |

Live Agents shows daily content, revision, and newsletter workflows, with a run selector, message timeline, and details for each node. Dashboard pages receive updates through WebSockets, and agent events are retained for 30 days.

### Cost limits

**Cost Limits** sets daily and monthly spending limits in USD for all AI calls, including manual and automated work. Individual limits can be set for each agent, the newsletter writer, and knowledge base embeddings. Leave a limit empty for no additional limit, or enter `0` to block those calls. Limits reset according to the automation timezone.

Before each AI request, including retries and fallback models, the app reserves the estimated maximum cost and blocks the request if the remaining budget is insufficient. Custom input and output prices per million tokens can be added for each model.

## Architecture

- **Web app:** Next.js App Router, React, TypeScript, and Tailwind CSS, served by a custom server with WebSocket support
- **AI workflows:** LangGraph.js for daily content and revision workflows
- **AI providers:** OpenRouter (default), OpenAI, Anthropic, Ollama, CheapInference, and custom providers; each agent can use its own model
- **Database:** MongoDB for operational data, with optional MongoDB Atlas Vector Search for retrieving relevant knowledge
- **Background jobs:** Redis and BullMQ for schedules, revisions, Telegram delivery, and publishing
- **Approvals and publishing:** Telegram Bot API, LinkedIn API, and Meta Graph API

```mermaid
flowchart LR
    UI[Dashboard] --> Web[Next.js web server]
    Web <--> DB[(MongoDB)]
    Web <--> Redis[(Redis and BullMQ)]
    Redis <--> Worker[Background worker]
    Worker <--> DB
    Worker --> AI[AI providers]
    Worker <--> TG[Telegram]
    Worker --> Social[LinkedIn and Facebook]
    Feeds[Research feeds] --> Worker
    Web -. WebSocket updates .-> UI
```

## Quick start with Docker

Docker Compose runs MongoDB, Redis, the web app, and the worker together on macOS, Windows, or Linux.

1. Clone the repository:

   ```bash
   git clone https://github.com/pchukwuemeka424/ai-reporter.git
   cd ai-reporter
   ```

2. Create the environment file:

   ```bash
   cp .env.example .env
   ```

3. Generate two separate secrets by running this command twice:

   ```bash
   openssl rand -hex 32
   ```

   Use the first value for `AUTH_SECRET` (CSRF and Telegram callback signing) and the second for `ENCRYPTION_KEY`. Add an API key for your AI provider, such as `OPENROUTER_API_KEY`, and optionally the Telegram credentials.

4. Start the services and seed default settings:

   ```bash
   docker compose up -d --build
   docker compose exec web npm run seed
   ```

5. Open `http://localhost:3000`. Configure the brand, audience, models, and integrations in the dashboard.

Containers restart automatically unless stopped manually. Configure Docker Desktop to start when you sign in, or enable Docker at boot on Linux with `sudo systemctl enable --now docker`.

```bash
docker compose ps
docker compose logs -f web worker
docker compose stop
docker compose up -d
```

MongoDB and Redis data persist in Docker volumes. `docker compose down` keeps these volumes; `docker compose down -v` deletes them. Run only one deployment with the same Telegram bot to avoid duplicate processing.

Compose overrides `MONGODB_URI` and `REDIS_URL` so the containers talk to each other. MongoDB and Redis are published only on the local machine. If their ports are already in use, set other ports in `.env`:

```dotenv
MONGO_PORT=27018
REDIS_PORT=6380
WEB_PORT=3000
```

If you change `WEB_PORT`, update `APP_URL` to match.

## Local development

Requires Node.js 24, MongoDB, and Redis.

1. Create `.env` and generate secrets as described above.
2. Start MongoDB and Redis. With Docker, you can run:

   ```bash
   docker compose up -d --wait mongo redis
   ```

3. Install dependencies and seed defaults:

   ```bash
   npm install
   npm run seed
   ```

4. Start the web app and worker in separate terminals:

   ```bash
   npm run dev
   ```

   ```bash
   npm run worker
   ```

   Alternatively, `npm run serve:dev` runs both under the supervisor.

For semantic search with MongoDB Atlas, point `MONGODB_URI` at Atlas and run `npm run atlas:index`. Set `ATLAS_VECTOR_SEARCH_ENABLED=true` once the index is ready.

### Environment variables

See [`.env.example`](.env.example) for the full list.

| Variable | Purpose |
| --- | --- |
| `APP_URL`, `APP_TIMEZONE` | Dashboard address and default timezone |
| `MONGODB_URI`, `MONGODB_DB` | MongoDB connection and database |
| `REDIS_URL` | Redis connection |
| `AUTH_SECRET`, `ENCRYPTION_KEY` | Request and callback signing, and encryption of stored credentials |
| `DEFAULT_LLM_PROVIDER`, `DEFAULT_MODEL`, `FALLBACK_MODEL` | Default and fallback AI configuration |
| `OPENROUTER_API_KEY` and other provider keys | Credentials for AI providers |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_AUTHORIZED_USER_IDS` | Telegram bot and users allowed to approve content |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | LinkedIn publishing integration |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | Facebook publishing integration |
| `TOPIC_REPEAT_DAYS` | Period before topics repeat |
| `DAILY_TOPIC_COUNT` | Ignored. Always one post per day |
| `QUALITY_MINIMUM_SCORE`, `MAX_REVISION_ATTEMPTS` | Default quality threshold and revision limit (at most two rewrites per attempt) |

### Optional macOS service

To run the app directly on macOS without Docker, stop any existing deployment and run `npm run build && npm run service:install`. Check it with `npm run service:status` and remove it with `npm run service:uninstall`. Logs are in `~/Library/Logs/ai-risk-desk/`.

## Telegram setup

1. Create a bot with BotFather and set `TELEGRAM_BOT_TOKEN`, or save it under **Integrations**.
2. Add your numeric Telegram user ID to `TELEGRAM_AUTHORIZED_USER_IDS`, or save it in the dashboard.
3. Send `/start` to the bot in a private chat.
4. For local use, keep `TELEGRAM_POLLING=true` and run the worker.
5. For webhooks, set `TELEGRAM_POLLING=false` and `TELEGRAM_WEBHOOK_SECRET`. Register `https://your-domain/api/telegram/webhook` with Telegram, using that secret so Telegram sends it in the `X-Telegram-Bot-Api-Secret-Token` header.

Send `/today` to open today's post or `/pending` to retrieve posts waiting for review. See the [Telegram guide](docs/TELEGRAM.md) for all review actions.

## Production deployment

```bash
docker compose -f docker/docker-compose.yml up -d --build
```

This stack runs Redis, the web app, the worker, and Caddy, with MongoDB hosted on Atlas. Point DNS at the server, set `APP_DOMAIN` for Caddy HTTPS, and set `APP_URL` to the dashboard URL.

The dashboard does not include a user login. Keep it on a trusted network or place it behind an authenticating reverse proxy before exposing it to other users.

Check `GET /api/health` and `GET /api/health/worker` to monitor the services. The worker health check fails if the worker heartbeat stops. Interrupted workflows are recovered from persisted job state, and unique delivery records prevent duplicate Telegram deliveries.

See the [deployment guide](docs/DEPLOYMENT.md) for VPS setup, backups, and upgrades. Keep `.env` and its credentials out of version control.

## Project structure

```text
server.ts              Custom web server and WebSocket support
workers/               Background worker for automation, revisions, and publishing
src/app/               Dashboard pages and API routes
src/components/        Dashboard and UI components
src/agents/            Research, writing, editing, and review agents
src/workflows/         LangGraph daily content and revision workflows
src/services/          Automation, research, approvals, publishing, and reporting
src/lib/               Database, queues, AI providers, retrieval, and integrations
src/models/            MongoDB data models
src/config/            Environment validation and default settings
scripts/               Seeding, indexing, migration, and service management
docker/                Container image and VPS deployment configuration
tests/                 Unit, integration, and end-to-end tests
```

## Testing

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
```

GitHub Actions runs type checking, linting, unit and integration tests, and the production build on pushes and pull requests.

## Limitations

- Evidence depends on third-party source availability. When feeds are thin, subjects come from each category's standing reference sources.
- Regional reference detection uses a fixed list of countries, currencies, laws and regulators, backed by the quality reviewer.
- Atlas Vector Search requires an Atlas cluster and index.
- Automatic publishing requires LinkedIn and Meta developer app approval. Manual posting works without it.
- Social media metrics are entered manually for each platform after publication.
