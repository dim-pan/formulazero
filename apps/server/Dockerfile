# Build context is the repo root (the server bundles code from packages/ and supabase/functions/_shared).
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/sim/package.json packages/sim/
COPY packages/net/package.json packages/net/
RUN npm ci -w @fz/server --ignore-scripts --no-audit --no-fund
COPY packages packages
COPY supabase/functions/_shared supabase/functions/_shared
COPY apps/server apps/server
RUN npm run build -w @fz/server

# Runtime: the single bundled file, nothing else.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/apps/server/dist dist
USER node
CMD ["node", "dist/index.mjs"]
