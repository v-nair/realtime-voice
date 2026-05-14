# realtime-api

FastAPI backend for Realtime Voice — issues ephemeral tokens for direct browser-to-OpenAI Realtime API WebSocket connections.

## Architecture

```text
Browser ──POST /realtime/session──▶ realtime-api ──▶ OpenAI /v1/realtime/sessions
                                                         ↓ ephemeral token (60s TTL)
Browser ◀─── { client_secret } ───────────────────────────
Browser ──wss://api.openai.com/v1/realtime──▶ OpenAI (direct, no server proxy)
         (Authorization via WebSocket subprotocol)
```

The backend **never proxies audio** — it only generates the short-lived token. The browser connects directly to OpenAI, keeping latency minimal and the backend stateless.

## Setup

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # add OPENAI_API_KEY
uvicorn app.main:app --reload --port 8011
```

## Docker

```bash
docker-compose up --build
```

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Health check |
| `POST` | `/realtime/session` | Create ephemeral token |
