ARG NODE_IMAGE=node:22-bookworm
ARG NODE_RUNTIME_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/package.json apps/web/package.json

FROM manifests AS api-build
RUN --mount=type=cache,target=/root/.npm \
    --mount=type=cache,target=/root/.cache \
    PRISMA_SKIP_POSTINSTALL_GENERATE=1 npm ci --include-workspace-root --workspace @matrix/api --no-audit --no-fund
COPY apps/api apps/api
RUN --mount=type=cache,target=/root/.cache \
    npm --workspace @matrix/api run db:generate && npm --workspace @matrix/api run build

FROM manifests AS worker-build
RUN --mount=type=cache,target=/root/.npm \
    npm ci --include-workspace-root --workspace @matrix/worker --no-audit --no-fund
COPY apps/worker apps/worker
RUN npm --workspace @matrix/worker run build

FROM manifests AS api-deps
COPY apps/api/prisma apps/api/prisma
RUN --mount=type=cache,target=/root/.npm \
    --mount=type=cache,target=/root/.cache \
    PRISMA_SKIP_POSTINSTALL_GENERATE=1 npm ci --omit=dev --include-workspace-root --workspace @matrix/api --no-audit --no-fund \
    && npm --workspace @matrix/api run db:generate

FROM manifests AS worker-deps
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --include-workspace-root --workspace @matrix/worker --no-audit --no-fund

FROM ${NODE_RUNTIME_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app

FROM runtime AS api
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=api-deps /app/node_modules ./node_modules
COPY --from=api-deps /app/apps ./apps
COPY --from=api-build /app/apps/api/dist ./apps/api/dist
COPY --from=api-build /app/apps/api/templates ./apps/api/templates
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy --schema apps/api/prisma/schema.prisma && node apps/api/dist/seed.js && exec node apps/api/dist/main.js"]

FROM runtime AS worker
COPY --from=worker-deps /app/node_modules ./node_modules
COPY --from=worker-deps /app/apps ./apps
COPY --from=worker-build /app/apps/worker/dist ./apps/worker/dist
CMD ["node", "apps/worker/dist/index.js"]

FROM manifests AS web-build
RUN --mount=type=cache,target=/root/.npm \
    npm ci --include-workspace-root --workspace @matrix/web --no-audit --no-fund
COPY apps/web apps/web
# Web and Worker use the same stage names.
COPY apps/worker/src/stage-presentation.ts apps/worker/src/stage-presentation.ts
RUN npm --workspace @matrix/web run build

FROM nginx:1.27-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
