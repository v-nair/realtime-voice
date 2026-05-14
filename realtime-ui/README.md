# realtime-ui

React + Vite frontend for the OpenAI Realtime Voice demo. Connects directly to OpenAI Realtime WebSocket via ephemeral token for ultra-low-latency voice conversations.

## Features

- Single click to start a live voice conversation
- Server VAD (voice activity detection) — no push-to-talk needed
- Live waveform indicator for user and AI speech
- Whisper transcription panel for both sides
- Clean disconnect + session cleanup

## Setup

```bash
npm install
npm run dev
```

Requires `realtime-api` running on `http://localhost:8011` and microphone permission in browser.

## How It Works

1. POST to `realtime-api` → get ephemeral token
2. Open WebSocket to `wss://api.openai.com/v1/realtime` using token as subprotocol
3. `ScriptProcessorNode` captures mic → resampled to PCM16 at 24 kHz → streamed to WS
4. OpenAI responds with `response.audio.delta` chunks → decoded and played via `AudioContext`
5. `response.audio_transcript.delta` builds the live transcript
