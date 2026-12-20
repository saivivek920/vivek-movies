# Stage 1: Build Vite + TypeScript frontend
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY index.html postcss.config.js tailwind.config.js tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.ts ./
COPY public ./public
COPY src ./src

RUN npm run build

# Stage 2: Minimal production runtime with pure Node server + ffmpeg for synthetic HLS streams
FROM node:22-bookworm-slim AS runner

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=10000

COPY package.json ./
COPY server ./server
RUN rm -rf /app/server/data && mkdir -p /app/server/data
COPY --from=builder /app/dist ./dist

EXPOSE 10000

CMD ["node", "server/index.mjs"]
