# syntax=docker/dockerfile:1
# Imatge de l'API o del worker (mateix codi, diferent ordre d'inici).
#   docker build --build-arg APP=api    -t verifactu-api .
#   docker build --build-arg APP=worker -t verifactu-worker .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NODE_ENV=production TZ=Europe/Madrid
RUN corepack enable
WORKDIR /app

FROM base AS deps
ARG APP=api
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/billing/package.json packages/billing/
COPY packages/verifactu/package.json packages/verifactu/
COPY packages/aeat-client/package.json packages/aeat-client/
COPY packages/db-tests/package.json packages/db-tests/
# Opcional: CA addicional per a xarxes amb proxy corporatiu (docker build --secret id=ca,src=ca.crt)
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca npm_config_cafile=/run/secrets/ca; fi; \
    pnpm install --frozen-lockfile --prod --filter "@verifactu/${APP}..."

FROM base AS runtime
ARG APP=api
ENV APP=${APP}

COPY --from=deps /app /app
COPY packages/billing packages/billing
COPY packages/verifactu packages/verifactu
COPY packages/aeat-client packages/aeat-client
COPY apps/${APP} apps/${APP}
RUN rm -rf apps/*/test packages/*/test && chown -R node:node /app
USER node
EXPOSE 8787
CMD ["sh", "-c", "cd apps/$APP && exec node --import tsx src/$( [ \"$APP\" = worker ] && echo main || echo server ).ts"]
