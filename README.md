# AI Reporter

AI Reporter, also called **AI Risk Desk** in the application, is an automated reporting and social media publishing system. It uses a team of AI agents to research AI-related risks, write original posts for LinkedIn and Facebook, check those posts for accuracy and safety, and send them to a human editor for approval. It also prepares a daily research newsletter.

The content is written for businesses, schools, and families. Coverage includes AI in cybersecurity businesses, AI-assisted attacks, phishing, deepfakes, image-AI awareness, vibe coding, and the risks AI poses to children. The desk develops its own stories from editorial topics and uses collected sources as evidence. Its reporting focuses on explaining risks and recommending protective practices.

Every social media post requires human approval of its exact text before publication.

## Contents

- [Automation workflow](#automation-workflow)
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
    A[Scheduled or manual start] --> B[Collect research from feeds]
    B --> C[Assign an original topic]
    M[Editor chooses a topic and angle] --> D
    C --> D[Research the topic]
    D --> E{Evidence verified?}
    E -- No --> X[Stop this topic]
    E -- Yes --> F[Analyse risks and impact]
    F --> G[Plan the angle for each platform]
    G --> H[Write LinkedIn post]
    G --> I[Write Facebook post]
    H --> J[Copy-edit drafts]
    I --> J
    J --> K[Fact-check and safety review]
    K --> L{Quality checks passed?}
    L -- No, revisions remain --> R[Revise failing drafts]
    R --> J
    L -- No, limit reached --> X
    L -- Yes --> T[Send drafts to Telegram and dashboard]
    T --> U{Human decision}
    U -- Request revision --> V[Rewrite and repeat all checks]
    V --> T
    U -- Reject --> W[Discard and cancel pending publication]
    U -- Approve --> P[Schedule for connected LinkedIn or Facebook page]
    U -- Approve, no connected page --> Q[Copy and publish manually]
```

### 1. Collect research and choose a topic

The background worker regularly collects articles from research feeds. The assignment editor chooses a fresh issue based on the editorial pillars, recent research, and the knowledge base. An editor can also start a run manually, enter a topic, and choose from the angles suggested by the topic strategist.

### 2. Research and verify

The research agent extracts and summarizes evidence for the assigned topic. The verification agent confirms that evidence against its sources. If the evidence cannot be verified, the workflow stops that topic, and the daily run can try another assignment.

### 3. Analyse and plan

The risk analysis agent explains the issue in plain language and describes its technical, business, and privacy impact, along with recommended practices. The editorial strategy agent then defines the audience, angle, opening hook, example, and discussion question for each platform.

### 4. Write and edit

Separate writers create a professional LinkedIn briefing and a conversational Facebook post in parallel. Each post ends with a question for the audience. A copy editor improves grammar, clarity, and natural language while preserving the facts.

### 5. Review quality

Fact-checking and safety review run in parallel. The fact checker compares claims with verified evidence, and the safety reviewer blocks unsafe, operational, or exploitative content. An editorial quality agent scores the writing, and the system checks post length, structure, and banned phrases.

Drafts that fail are rewritten and checked again, up to a configurable limit (3 revisions by default). The default minimum quality score is 80. Drafts that still fail after the final revision are withheld from approval.

### 6. Approve and publish

Approved-by-review drafts are delivered to authorized editors through Telegram and are available on the dashboard's **Approvals** page. LinkedIn and Facebook drafts are reviewed independently.

- **Approve** schedules the post for the next available slot on a connected social account. If no account is connected, the post remains ready to copy and mark as published manually.
- **Reject** rejects the draft and cancels any pending publication.
- **Regenerate** or **Edit** creates a revised version, which goes through the checks again and requires a new approval.

An external reviewer can approve a single draft through a private sign-off link that expires after 7 days. Editing approved text sends it back for approval. Approved copy can also be sent by email through SMTP or Resend.

### Daily newsletter

A separate newsletter workflow selects up to five new research stories, skipping stories already used, and writes short summaries explaining why each one matters. It includes links to the original sources and delivers the newsletter through Telegram. The newsletter uses a low-cost model and prefers CheapInference when that provider is configured.

## Daily schedule

The default timezone is `Europe/London`.

| Time | Task |
| --- | --- |
| Every 4 hours | Refresh research feeds |
| 06:00 | Choose topics and generate, check, and revise posts |
| 07:00 | Prepare a newsletter from recent research |
| 08:00 | Send LinkedIn and Facebook posts to Telegram with approval buttons |
| 08:15 | Send the newsletter to Telegram |

Each schedule can be enabled, disabled, edited, or run manually on **Live Agents** (`/dashboard/live`). The same page configures the timezone, Telegram recipient, newsletter model, and daily automation spending limit. On first activation, automation starts with upcoming scheduled times. Content that finishes late is sent as soon as it is ready.

**Stop automation** in the dashboard header or on Live Agents pauses automated work. Running workflows pause at the next agent boundary and keep their completed work. **Run automation** resumes them and sends any pending deliveries for the current day. Authorized Telegram administrators can use `/stop` and `/run`. The selected state persists across restarts.

## Dashboard features

| Page | Purpose |
| --- | --- |
| Overview | See the current state of content and automation |
| Content Studio | Turn a topic into posts, then review, edit, improve, and approve them |
| Post Scores | Compare writing and overall quality scores, including earlier revisions |
| Editorial Calendar | Plan topics and track scheduled content |
| Desk Evidence | Browse the source material collected for reporting |
| Knowledge Base | Upload research documents, guides, and policies, including PDF and DOCX files, for agents to retrieve |
| Live Agents | Watch agents pass work to each other and manage automation schedules |
| Agent Monitor | Review agent status, performance, and execution history |
| Cost Limits | Control AI spending |
| Topics & Pillars | Manage editorial themes and individual topics |
| Approvals | Review, edit, approve, or reject generated content |
| Analytics | Track content performance, audience engagement, and AI usage costs |
| Reports | View and print monthly performance reports |
| Settings | Configure AI models, publishing, content pillars, branding, and mail |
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
| `DAILY_TOPIC_COUNT`, `TOPIC_REPEAT_DAYS` | Number of daily topics and the period before topics repeat |
| `QUALITY_MINIMUM_SCORE`, `MAX_REVISION_ATTEMPTS` | Default quality threshold and revision limit |

### Optional macOS service

To run the app directly on macOS without Docker, stop any existing deployment and run `npm run build && npm run service:install`. Check it with `npm run service:status` and remove it with `npm run service:uninstall`. Logs are in `~/Library/Logs/ai-risk-desk/`.

## Telegram setup

1. Create a bot with BotFather and set `TELEGRAM_BOT_TOKEN`, or save it under **Integrations**.
2. Add your numeric Telegram user ID to `TELEGRAM_AUTHORIZED_USER_IDS`, or save it in the dashboard.
3. Send `/start` to the bot in a private chat.
4. For local use, keep `TELEGRAM_POLLING=true` and run the worker.
5. For webhooks, set `TELEGRAM_POLLING=false` and `TELEGRAM_WEBHOOK_SECRET`. Register `https://your-domain/api/telegram/webhook` with Telegram, using that secret so Telegram sends it in the `X-Telegram-Bot-Api-Secret-Token` header.

Send `/pending` to retrieve drafts waiting for review. See the [Telegram guide](docs/TELEGRAM.md) for all review actions.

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

- Live evidence depends on third-party source availability. When feeds are thin, the desk assigns topics from editorial pillars and the knowledge base.
- Atlas Vector Search requires an Atlas cluster and index.
- Automatic publishing requires LinkedIn and Meta developer app approval. Manual posting works without it.
- Social media metrics are entered manually after publication.
