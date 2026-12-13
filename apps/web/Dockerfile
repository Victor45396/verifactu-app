# syntax=docker/dockerfile:1
# Interfície web: fitxers estàtics servits per nginx amb capçaleres de seguretat.
# Les variables VITE_* es fixen en construir la imatge (són públiques: URL i clau anònima de Supabase).
#   docker build -f apps/web/Dockerfile --build-arg VITE_SUPABASE_URL=... --build-arg VITE_SUPABASE_ANON_KEY=... --build-arg VITE_API_URL=... -t verifactu-web .
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/billing/package.json packages/billing/
# Opcional: CA addicional per a xarxes amb proxy corporatiu (docker build --secret id=ca,src=ca.crt)
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca npm_config_cafile=/run/secrets/ca; fi; \
    pnpm install --frozen-lockfile --filter "@verifactu/web..."
COPY packages/billing packages/billing
COPY apps/web apps/web
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_API_URL
RUN test -n "$VITE_SUPABASE_URL" -a -n "$VITE_SUPABASE_ANON_KEY" -a -n "$VITE_API_URL" || (echo "Falten les variables VITE_*: la imatge sortiria en mode demostració" && exit 1)
RUN pnpm --filter @verifactu/web build

FROM nginx:1.27-alpine
ARG VITE_SUPABASE_URL
ARG VITE_API_URL
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
ENV SUPABASE_ORIGIN=${VITE_SUPABASE_URL} API_ORIGIN=${VITE_API_URL}
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
