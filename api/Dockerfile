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

USER node
EXPOSE 4000
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && exec node dist/server.js"]
