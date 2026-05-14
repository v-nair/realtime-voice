import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openai import AsyncOpenAI, OpenAIError

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

_client: AsyncOpenAI | None = None


def _get_client() -> AsyncOpenAI:
    global _client
    if _client is None:
        _client = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))
    return _client


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not os.getenv("OPENAI_API_KEY"):
        raise RuntimeError("OPENAI_API_KEY is not set")
    logger.info("realtime-api ready")
    yield
    logger.info("Shutting down realtime-api")


app = FastAPI(title="Realtime Voice API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {"status": "ok", "service": "realtime-voice"}


@app.post("/realtime/session")
async def create_realtime_session():
    """
    Create an ephemeral token for direct browser-to-OpenAI Realtime WebSocket connection.
    The browser uses this token to connect directly — the backend never proxies audio.
    """
    try:
        client = _get_client()
        session = await client.beta.realtime.sessions.create(
            model="gpt-4o-realtime-preview-2024-12-17",
            voice="alloy",
            instructions=(
                "You are a helpful voice assistant. Respond naturally and conversationally. "
                "Keep responses concise and clear."
            ),
            input_audio_transcription={"model": "whisper-1"},
            turn_detection={
                "type": "server_vad",
                "threshold": 0.5,
                "prefix_padding_ms": 300,
                "silence_duration_ms": 500,
            },
        )
        return {
            "client_secret": session.client_secret.value,
            "expires_at": session.client_secret.expires_at,
        }
    except OpenAIError as e:
        logger.error("OpenAI Realtime session creation failed: %s", e)
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        logger.exception("Unexpected error creating realtime session")
        raise HTTPException(status_code=500, detail=str(e))
