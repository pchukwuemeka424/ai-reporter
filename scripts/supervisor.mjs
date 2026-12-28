#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function startSupervisor(definitions, options = {}) {
  const checkInterval = options.checkInterval ?? 15_000;
  const startupGrace = options.startupGrace ?? 90_000;
  const failureLimit = options.failureLimit ?? 3;
  const stopTimeout = options.stopTimeout ?? 10_000;
  const baseDelay = options.baseDelay ?? 1000;
  const maxDelay = options.maxDelay ?? 30_000;
  let stopping = false;

  const services = definitions.map((definition) => ({
    definition,
    child: null,
    failures: 0,
    restarts: 0,
    startedAt: 0,
    timer: null,
    killTimer: null,
    checking: false,
  }));

  const log = (service, message) => console.log(`[supervisor] ${new Date().toISOString()} ${service.definition.name}: ${message}`);

  function signal(service, sig) {
    const child = service.child;
    if (!child?.pid) return;
    try {
      if (process.platform !== "win32") process.kill(-child.pid, sig);
      else child.kill(sig);
    } catch {
      // The process has already exited.
    }
  }

  function terminate(service) {
    if (!service.child) return;
    signal(service, "SIGTERM");
    if (!service.killTimer) {
      const child = service.child;
      service.killTimer = setTimeout(() => {
        service.killTimer = null;
        if (service.child === child) signal(service, "SIGKILL");
      }, stopTimeout);
    }
  }

  function launch(service) {
    if (stopping) return;
    service.timer = null;
    service.failures = 0;
    service.startedAt = Date.now();
    const { command, args, env, cwd } = service.definition;
    const child = spawn(command, args, {
      cwd: cwd ?? root,
      env: { ...process.env, ...env },
      stdio: "inherit",
      detached: process.platform !== "win32",
    });
    service.child = child;
    log(service, `started (pid ${child.pid ?? "unknown"})`);

    let finished = false;
    const exited = (reason) => {
      if (finished) return;
      finished = true;
      if (service.killTimer) clearTimeout(service.killTimer);
      service.killTimer = null;
      service.child = null;
      // Clean up any remaining descendants in the same process group.
      if (child.pid && process.platform !== "win32") {
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* no remaining processes */ }
      }
      if (stopping) return;
      if (Date.now() - service.startedAt > 60_000) service.restarts = 0;
      const delay = Math.min(maxDelay, baseDelay * 2 ** service.restarts);
      service.restarts += 1;
      log(service, `${reason}; restarting in ${delay} ms`);
      service.timer = setTimeout(() => launch(service), delay);
    };
    child.on("error", (error) => exited(`could not start: ${error.message}`));
    child.on("exit", (code, sig) => exited(`exited (${sig ?? code})`));
  }

  const checker = setInterval(() => {
    for (const service of services) {
      if (stopping || !service.child || service.checking || service.killTimer) continue;
      if (!service.definition.check || Date.now() - service.startedAt < startupGrace) continue;
      service.checking = true;
      const child = service.child;
      Promise.resolve()
        .then(() => service.definition.check())
        .then(
          (healthy) => Boolean(healthy),
          () => false,
        )
        .then((healthy) => {
          if (service.child !== child || stopping) return;
          if (healthy) {
            service.failures = 0;
            return;
          }
          service.failures += 1;
          log(service, `health check failed (${service.failures}/${failureLimit})`);
          if (service.failures >= failureLimit) terminate(service);
        })
        .finally(() => {
          service.checking = false;
        });
    }
  }, checkInterval);

  for (const service of services) launch(service);

  return {
    services,
    async stop() {
      stopping = true;
      clearInterval(checker);
      for (const service of services) {
        if (service.timer) clearTimeout(service.timer);
        terminate(service);
      }
      const deadline = Date.now() + stopTimeout + 1000;
      while (services.some((service) => service.child) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    },
  };
}

function loadEnvironment() {
  try {
    require("dotenv").config({ path: path.join(root, ".env"), quiet: true });
  } catch {
    // Environment variables may be provided by the container.
  }
}

async function main() {
  loadEnvironment();
  const args = process.argv.slice(2);
  const only = args.includes("--web") ? "web" : args.includes("--worker") ? "worker" : "all";
  const dev = args.includes("--dev");
  const port = process.env.PORT || "3000";
  const tsx = require.resolve("tsx/cli");
  const productionEnv = dev ? { NODE_ENV: "development" } : { NODE_ENV: "production" };

  const definitions = [];
  if (only === "all" || only === "web") {
    definitions.push({
      name: "web",
      command: process.execPath,
      args: [tsx, path.join(root, "server.ts"), dev ? "--dev" : "--production"],
      env: productionEnv,
      check: async () => {
        const response = await fetch(`http://127.0.0.1:${port}/api/health/live`, { signal: AbortSignal.timeout(5000) });
        return response.ok;
      },
    });
  }

  let redis;
  if (only === "all" || only === "worker") {
    definitions.push({
      name: "worker",
      command: process.execPath,
      args: [tsx, path.join(root, "workers", "index.ts")],
      env: productionEnv,
      check: async () => {
        const Redis = require("ioredis").default ?? require("ioredis");
        if (!redis) {
          redis = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379", {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            connectTimeout: 3000,
          });
          redis.on("error", () => {});
        }
        try {
          if (redis.status === "wait" || redis.status === "end") await redis.connect();
          const heartbeat = await redis.get("worker:heartbeat");
          return Boolean(heartbeat);
        } catch {
          // Redis outages are handled by reconnection; avoid restarting a healthy worker for them.
          return true;
        }
      },
    });
  }

  let caffeinate;
  if (process.platform === "darwin" && only === "all" && !dev) {
    caffeinate = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
    caffeinate.on("error", () => {});
  }

  const supervisor = startSupervisor(definitions);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await supervisor.stop();
    redis?.disconnect();
    caffeinate?.kill();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
