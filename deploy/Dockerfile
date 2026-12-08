# One build for the whole monorepo; each service is a target on top of it,
# so the three app images share their layers (built once, stored once).
#
#   docker compose -f deploy/docker-compose.yml up -d --build
#
# Builds for the machine it runs on: build on the server (Arm on Oracle's
# Ampere VMs) and Prisma picks the right engine by itself.

FROM node:22-bookworm-slim AS build
# openssl for Prisma; python3/make/g++ in case bcrypt has to compile.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@8.15.6
ENV TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

COPY . .
RUN pnpm install --frozen-lockfile

# The browser's URLs for the API and the live server are baked into the web
# bundle at build time.
ARG NEXT_PUBLIC_HTTP_BACKEND_URL
ARG NEXT_PUBLIC_WS_BACKEND_URL
ENV NEXT_PUBLIC_HTTP_BACKEND_URL=$NEXT_PUBLIC_HTTP_BACKEND_URL \
    NEXT_PUBLIC_WS_BACKEND_URL=$NEXT_PUBLIC_WS_BACKEND_URL
RUN NODE_ENV=production pnpm exec turbo run build \
  --filter=web --filter=http-backend --filter=ws-backend

# --- runtime targets -------------------------------------------------------

FROM build AS migrate
WORKDIR /app/packages/db-config
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM build AS http
ENV NODE_ENV=production
WORKDIR /app/apps/http-backend
USER node
EXPOSE 3030
CMD ["node", "dist/index.js"]

# The live server runs on Bun (src/bun.ts): about half the memory of the
# Node build under load, and it gives memory back when rooms empty (see the
# load test in docs/conventions.md). Bun runs the TypeScript as is. To go
# back to Node, use CMD ["node", "dist/index.js"]: it's still built above.
FROM oven/bun:1.4.5-slim AS bun
FROM build AS ws
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
ENV NODE_ENV=production
WORKDIR /app/apps/ws-backend
USER node
EXPOSE 8080
CMD ["bun", "src/bun.ts"]

FROM build AS web
ENV NODE_ENV=production
WORKDIR /app/apps/web
# next start writes its cache under .next.
RUN chown -R node:node .next
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start", "-p", "3000", "-H", "0.0.0.0"]
