# Production image for the API server. Multi-stage: compile TypeScript to
# plain JS and install only production dependencies into the final layer —
# no tsx/ts-node, no dev watcher, no devDependencies ship at runtime.
#
# Build context is the REPO ROOT (not server/), because this is an npm
# workspaces monorepo — installing from server/ alone would ignore the
# shared root package-lock.json. Build with:
#   docker build -f server/Dockerfile -t sentinelx-server .
# (docker-compose.prod.yml does this automatically.)
#
# The local dev workflow (`npm run dev:server` on the host, against
# docker-compose.yml's postgres+redis) does not use this file at all — it
# is unaffected by anything below.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN npm ci

FROM deps AS build
WORKDIR /app
COPY server server
RUN npm run prisma:generate -w server
RUN npm run build -w server

# A second, production-only install: keeps the runtime image free of
# TypeScript/vitest/eslint and `@prisma/client`'s `devOptional` Prisma CLI
# peer/tooling tree (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`),
# which are only needed in the `build` and `migrate` stages.
FROM node:22-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN npm ci --omit=dev --omit=optional --workspace=server
# Prisma's generated client + query engine live under node_modules/.prisma —
# `prisma generate` needs the `prisma` CLI (a devDependency, correctly
# absent from this production install), so the engine built in the `build`
# stage (against the same node:22-alpine base, hence the same platform ABI)
# is copied in rather than regenerated here.
COPY --from=build /app/node_modules/.prisma /app/node_modules/.prisma

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S sentinelx && adduser -S sentinelx -G sentinelx

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY server/package.json ./package.json

USER sentinelx
EXPOSE 4000

# server.ts binds and starts listening only after Database/Redis connect
# successfully (see src/server.ts) — a process that's still running has
# already passed that bar, so a plain liveness probe is enough here;
# docker-compose.prod.yml's healthcheck hits /health/ready over HTTP for a
# stronger, dependency-aware signal on top of this.
CMD ["node", "dist/server.js"]
