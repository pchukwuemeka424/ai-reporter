FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Placeholders so `next build` can prerender. Runtime secrets come from Compose.
ENV MONGODB_URI=mongodb://127.0.0.1:27017/cybershield
ENV REDIS_URL=redis://127.0.0.1:6379
ENV AUTH_SECRET=build-time-placeholder-secret
ENV ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000000
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN addgroup -S cybershield && adduser -S cybershield -G cybershield
COPY --from=builder /app/package.json ./
COPY --from=builder /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/src ./src
COPY --from=builder /app/workers ./workers
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/server.ts ./
COPY --from=builder /app/tsconfig.json ./
COPY --from=builder /app/next.config.ts ./
USER cybershield
EXPOSE 3000
CMD ["node", "scripts/supervisor.mjs", "--web"]
