## Portable Docker deployment

The root `docker-compose.yml` is self-contained and runs on any device with Docker and Docker Compose:

```bash
cp .env.example .env
# Fill in AUTH_SECRET, ENCRYPTION_KEY, and your provider credentials.
docker compose up -d --build
docker compose exec web npm run seed
```

The web app, background worker, MongoDB, and Redis all run in containers. MongoDB and Redis use persistent volumes. Stop any native web server or worker before starting this stack. On macOS, remove a previously installed login service with `npm run service:uninstall`.

To back up the containerized database:

```bash
docker compose exec -T mongo mongodump --db cybershield --archive --gzip > cybershield.archive.gz
```

To restore that backup into a new deployment before starting the web app and worker:

```bash
docker compose up -d --wait mongo redis
docker compose exec -T mongo mongorestore --archive --gzip < cybershield.archive.gz
docker compose up -d --build
```

# Deployment

## VPS

1. Install Docker and Docker Compose.
2. Copy the repository and create `.env` from `.env.example`.
3. Set `APP_DOMAIN` for Caddy and point `MONGODB_URI` at Atlas.
4. Run `docker compose -f docker/docker-compose.yml up -d --build`.
5. Keep the worker running. It runs the automation schedules configured on **Live Agents**, queued revisions, Telegram delivery, and publishing of approved posts.
6. Confirm `GET /api/health/worker` returns healthy only while the worker heartbeat is fresh.

Web and worker containers can be restarted independently:

```bash
docker compose -f docker/docker-compose.yml restart web
docker compose -f docker/docker-compose.yml restart worker
```

## HTTPS

Caddy obtains certificates automatically when `APP_DOMAIN` points at the VPS. Caddy forwards WebSocket connections to `/api/live` automatically. If you use another reverse proxy, forward WebSocket upgrades and preserve the original `Host` header. Set `APP_URL` to the public dashboard URL.

## Automatic recovery

Both Docker Compose configurations use `restart: unless-stopped` and run the web server and worker under `scripts/supervisor.mjs`. The supervisor restarts a process whenever it exits and after repeated failed health checks. Enable Docker to start when the VPS boots:

```bash
sudo systemctl enable --now docker
```

To run the production app directly on a VPS without Docker, build it with `npm run build` and use a system service to run `npm run serve`. For example, create `/etc/systemd/system/ai-risk-desk.service`, replacing the user and paths with your own:

```ini
[Unit]
Description=AI Risk Desk
After=network-online.target
Wants=network-online.target

[Service]
User=your-user
WorkingDirectory=/opt/ai-risk-desk
Environment=NODE_ENV=production
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/node /opt/ai-risk-desk/scripts/supervisor.mjs
Restart=always
RestartSec=5
TimeoutStop=20

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ai-risk-desk
```

On macOS, stop existing app and worker processes, then run:

```bash
npm run build
npm run service:install
npm run service:status
```

The login service restarts the supervisor if it stops. Logs are stored in `~/Library/Logs/ai-risk-desk/`. Remove it with `npm run service:uninstall`. MongoDB and Redis must also be available and configured to start automatically. The Mac must remain powered on; closing a laptop lid can still put it to sleep.

Interrupted workflows are recovered using renewable locks and persisted job state. Telegram deliveries use unique records to prevent duplicates. Stopping automation from the dashboard or with Telegram `/stop` leaves the server online, and the stopped state remains saved after a restart. Use **Run automation** or Telegram `/run` to resume.

## Backups

- Enable MongoDB Atlas continuous backup.
- Snapshot the Redis volume.
- Store `.env` in a secrets manager.

## Upgrades

```bash
git pull
docker compose -f docker/docker-compose.yml up -d --build
```
