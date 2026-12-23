FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=10000 \
    RENDER=true

COPY web ./web
COPY downloads ./downloads

EXPOSE 10000

CMD ["node", "web/dev-server.mjs"]
