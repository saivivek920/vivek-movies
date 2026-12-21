FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=10000 \
    RENDER=true

COPY web ./web
COPY downloads ./downloads

EXPOSE 10000

CMD ["node", "web/dev-server.mjs"]
