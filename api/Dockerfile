FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS build
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY prisma.config.ts tsconfig*.json ./
COPY prisma/ ./prisma/
COPY src/ ./src/
RUN ./node_modules/.bin/prisma generate && npm run build

FROM base AS migrate
COPY --from=build /app/node_modules ./node_modules
COPY prisma.config.ts provision-runtime.mjs ./
COPY prisma/ ./prisma/
USER node
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && exec node provision-runtime.mjs"]

FROM base AS runtime-dependencies
COPY package*.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json ./
COPY --from=runtime-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
