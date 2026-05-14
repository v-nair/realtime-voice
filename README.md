# Realtime Voice

Full-duplex voice conversation with GPT-4o using the **OpenAI Realtime API** — demonstrating ephemeral token auth, server-side VAD, direct browser WebSocket connections, and PCM16 audio streaming.

## What This Demonstrates

| Concept | Implementation |
| --- | --- |
| **OpenAI Realtime API** | `gpt-4o-realtime-preview` via WebSocket |
| **Ephemeral token auth** | Backend issues short-lived tokens; no API key in browser |
| **Server VAD** | OpenAI detects speech boundaries automatically |
| **PCM16 audio streaming** | `ScriptProcessorNode` → resample to 24 kHz → base64 |
| **Direct browser WebSocket** | Token passed as WS subprotocol; backend never proxies audio |
| **Whisper transcription** | Real-time `input_audio_transcription` via Whisper-1 |

## vs. voice-chat (P9)

| Feature | voice-chat (P9) | realtime-voice (P13) |
| --- | --- | --- |
| Protocol | REST: Whisper → GPT-4o → TTS | WebSocket: Realtime API end-to-end |
| Latency | ~2–4 s (3 sequential API calls) | ~300 ms (streaming duplex) |
| VAD | Manual record/stop | Server-side automatic |
| Architecture | Server processes audio | Browser connects directly to OpenAI |

## Quick Start

```bash
# Backend
cd realtime-api
cp .env.example .env  # add your OPENAI_API_KEY
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8011

# Frontend (new terminal)
cd realtime-ui
npm install && npm run dev
```

Open `http://localhost:5173`, allow microphone, click **Start**.

## Project Structure

```text
realtime-voice/
├── realtime-api/        # FastAPI backend (port 8011)
│   └── app/
│       └── main.py      # Single endpoint: POST /realtime/session
└── realtime-ui/         # React + Vite frontend
    └── src/
        └── App.jsx      # WebSocket + Web Audio API + transcript UI
```
