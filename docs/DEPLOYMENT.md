# Deployment

## VPS

1. Install Docker and Docker Compose.
2. Copy the repository and create `.env` from `.env.example`.
3. Set `APP_DOMAIN` for Caddy.
4. Run `docker compose -f docker/docker-compose.yml up -d --build`.
5. Create the administrator with `docker compose -f docker/docker-compose.yml exec web npm run setup:admin`.
6. Keep the worker running. It schedules each active client in that client's timezone, runs queued revisions, and publishes approved posts.
7. Confirm `GET /api/health/worker` returns healthy only while the worker heartbeat is fresh.

Web and worker containers can be restarted independently:

```bash
docker compose -f docker/docker-compose.yml restart web
docker compose -f docker/docker-compose.yml restart worker
```

## HTTPS

Caddy obtains certificates automatically when `APP_DOMAIN` points at the VPS.

## Backups

- Enable MongoDB Atlas continuous backup.
- Snapshot the Redis volume.
- Store `.env` in a secrets manager.

## Upgrades

```bash
git pull
docker compose -f docker/docker-compose.yml up -d --build
```
