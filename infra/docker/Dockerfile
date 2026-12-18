# syntax=docker/dockerfile:1.7
# One build, four runtime targets:
#   api     NestJS API            (node dist/main.js)
#   worker  background worker     (same image as api, command node dist/worker.js)
#   web     Next.js app           (standalone server)
#   widget  widget static server  (loader + chat frame with strict headers)
#   tools   migrations and operator scripts (tsx scripts/migrate.ts | scripts/platform-role.ts)
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
# Optional build-time CA for builds behind a TLS-inspecting proxy: `--secret id=ca,src=<bundle>`.
# Mounted only for the network steps; never written into an image layer.
ENV NODE_EXTRA_CA_CERTS=/run/secrets/ca

FROM base AS build
# Public origins are compiled into the web app (NEXT_PUBLIC_*) and the widget loader, so images are built
# per environment. The deploy workflow passes them from GitHub environment variables.
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_API_ORIGIN
ARG NEXT_PUBLIC_WIDGET_ORIGIN
ARG NEXT_PUBLIC_SALES_EMAIL
ARG WIDGET_API_ORIGIN
COPY . .
RUN --mount=type=secret,id=ca --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo build --filter=@socialbot/api... --filter=@socialbot/web... --filter=@socialbot/widget...
# Self-contained production install of the API (workspace packages copied in, dev dependencies dropped).
RUN --mount=type=secret,id=ca --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @socialbot/api deploy --prod --legacy /out/api

FROM build AS tools
ENV NODE_EXTRA_CA_CERTS=
WORKDIR /repo/packages/db
USER node
# Default: release step (migrations + plan catalogue). Other commands:
#   ["./node_modules/.bin/tsx", "scripts/bootstrap.ts"]                          roles and database
#   ["./node_modules/.bin/tsx", "scripts/platform-role.ts", "<email>", "<role>"]  grant a platform role
CMD ["./node_modules/.bin/tsx", "scripts/release.ts"]

FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production NODE_EXTRA_CA_CERTS=
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
EXPOSE 8080
ENV API_PORT=8080
CMD ["node", "dist/main.js"]

FROM api AS worker
CMD ["node", "dist/worker.js"]

FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production PORT=8080 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 8080
CMD ["node", "apps/web/server.js"]

FROM ${NODE_IMAGE} AS widget
ENV NODE_ENV=production WIDGET_PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/widget/dist ./dist
COPY --from=build --chown=node:node /repo/apps/widget/scripts/serve.mjs ./serve.mjs
USER node
EXPOSE 8080
CMD ["node", "serve.mjs"]
