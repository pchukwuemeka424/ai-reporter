# CyberShield Intelligence

Agency tool for verified cybersecurity posts. One dashboard runs many client brands on Facebook and LinkedIn.

The operating rule is fixed:

1. AI researches, analyses, writes, fact-checks, and safety-reviews.
2. Telegram delivers drafts for human approval.
3. An approved post can be scheduled and published. Nothing is published without human approval of that exact text.

Copy-and-mark-as-published remains available for any client without a connected page.

## Architecture

- Next.js App Router dashboard and route handlers
- Application services for research, content, approvals, RAG, and settings
- LangGraph.js daily and revision workflows with nine specialised agents
- MongoDB Atlas for operational data and Vector Search
- Redis + BullMQ workers for each client's daily job, queued revisions, and scheduled publishing
- Telegram Bot API for private editorial approval
- OpenRouter as the default LLM provider, with OpenAI, Anthropic, and Ollama adapters

## Local development

1. Copy environment configuration:

```bash
cp .env.example .env
```

2. Generate secrets:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Use the first value for `AUTH_SECRET`, and a 64-character hex value for `ENCRYPTION_KEY`.

3. Start MongoDB and Redis, then install and seed:

```bash
npm install
npm run seed
npm run setup:admin
```

4. Create the Atlas Vector Search index after pointing `MONGODB_URI` at Atlas:

```bash
npm run atlas:index
```

Set `ATLAS_VECTOR_SEARCH_ENABLED=true` once the index is ready.

5. Start the app and worker:

```bash
npm run dev
npm run worker
```

## Telegram setup

1. Create a bot with BotFather and set `TELEGRAM_BOT_TOKEN`.
2. Add your numeric Telegram user ID to `TELEGRAM_AUTHORIZED_USER_IDS`.
3. For local use, keep `TELEGRAM_POLLING=true` and run the worker.
4. For production, set `TELEGRAM_WEBHOOK_URL` to `https://your-domain/api/telegram/webhook` and `TELEGRAM_WEBHOOK_SECRET`.
5. Register the webhook with Telegram using the bot token and secret header `X-Telegram-Bot-Api-Secret-Token`.

Each Facebook and LinkedIn draft is approved independently. After approval, a connected page can receive the post in the client's next free slot. Without a connected page, approved content stays copy-ready in Content Studio.

A client can also approve one draft through a private sign-off link that expires after 7 days. Editing approved text sends it back for approval.

LinkedIn and Meta developer access is required before automatic publishing can be used. Until those apps are approved, keep using manual posting. Apply early: approval is up to those networks and may be refused.

## Production deployment

```bash
docker compose -f docker/docker-compose.yml up -d --build
```

Then:

- Point DNS at the VPS and set `APP_DOMAIN` for Caddy HTTPS.
- Confirm `GET /api/health` and `GET /api/health/worker`. The worker health check fails if the worker heartbeat stops. The worker runs each client's schedule and the publish queue.

Web and worker containers restart independently. Redis uses append-only persistence. MongoDB Atlas remains external.

## Backups

- Atlas: enable continuous cloud backup on the cluster.
- Redis: persist the `redis-data` volume.
- Application secrets: store `.env` outside git.

## Tests

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

GitHub Actions runs the same checks when a remote is configured. This checkout has no git remote, so CI cannot run until one is added.

## Known limitations

- Live research depends on third-party source availability.
- Atlas Vector Search requires an Atlas cluster and index.
- The administrator must supply OpenRouter, Telegram, and Atlas credentials.
- Social metrics are entered manually after publication.
- Automatic publishing needs LinkedIn and Meta app approval. Manual posting works without it.
- Nothing is published without human approval of that exact text.
