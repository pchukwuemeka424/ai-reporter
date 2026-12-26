# CyberShield Intelligence

AI-powered cybersecurity research, intelligence, and editorial automation for Facebook and LinkedIn.

The operating rule is fixed:

1. AI researches, analyses, writes, fact-checks, and safety-reviews.
2. Telegram delivers drafts for human approval.
3. A human copies and publishes manually.

The system never publishes, schedules, or distributes content to Facebook, LinkedIn, or any other social network.

## Architecture

- Next.js App Router dashboard and route handlers
- Application services for research, content, approvals, RAG, and settings
- LangGraph.js daily and revision workflows with nine specialised agents
- MongoDB Atlas for operational data and Vector Search
- Redis + BullMQ workers for the daily job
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

Use the first value for `AUTH_SECRET` / `CRON_SECRET` as needed, and a 64-character hex value for `ENCRYPTION_KEY`.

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

Each Facebook and LinkedIn draft is approved independently. Approved content becomes copy-ready in Content Studio.

## Production deployment

```bash
docker compose -f docker/docker-compose.yml up -d --build
```

Then:

- Point DNS at the VPS and set `APP_DOMAIN` for Caddy HTTPS.
- Install `docker/crontab` on the host, substituting `CRON_SECRET` and `APP_URL`.
- Confirm `GET /api/health` and `GET /api/health/worker`.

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

## Known limitations

- Live research depends on third-party source availability.
- Atlas Vector Search requires an Atlas cluster and index.
- The administrator must supply OpenRouter, Telegram, and Atlas credentials.
- Social metrics are entered manually after publication.
- Publishing is always a human action outside this platform.
