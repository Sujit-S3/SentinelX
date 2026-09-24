# Production image for the SPA: build the static Vite bundle, then serve it
# with nginx — never the Vite dev server in production. Multi-stage so the
# final image ships no Node, no devDependencies, no source, just static
# assets + nginx.
#
# Build context is the REPO ROOT — see server/Dockerfile's identical note
# on why (npm workspaces share one root lockfile). Build with:
#   docker build -f client/Dockerfile -t sentinelx-client .
# (docker-compose.prod.yml does this automatically.)
#
# The local dev workflow (`npm run dev:client` on the host, the real Vite
# dev server with HMR) does not use this file at all.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN npm ci
COPY client client

# Vite inlines VITE_-prefixed env vars into the built JS at this step, not
# at container start — there is no server process to read them from later.
# Empty by default: nginx.conf proxies /api/ to the server container on the
# same origin the browser already loaded the page from, so the client makes
# same-origin relative requests and needs no absolute API URL at all (see
# client/src/lib/api/client.ts: an empty VITE_API_URL means axios's baseURL
# is '', i.e. "resolve against the current page"). Override only for a
# deployment topology where the API is reachable at a different origin.
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build -w client

FROM nginx:1.27-alpine AS runtime
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD wget -qO- http://localhost/ >/dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]
