FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8080

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY server.py ./
COPY static/ ./static/
COPY data/catalog.db ./data/catalog.db
RUN mkdir -p /app/data/img

EXPOSE 8080

CMD ["python3", "server.py"]
