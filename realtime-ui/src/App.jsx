import { useCallback, useEffect, useRef, useState } from 'react'

const API = 'http://localhost:8011'
const REALTIME_MODEL = 'gpt-4o-realtime-preview-2024-12-17'
const SAMPLE_RATE = 24000

function float32ToPCM16Base64(float32Array) {
  const buffer = new ArrayBuffer(float32Array.length * 2)
  const view = new DataView(buffer)
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]))
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

function downsample(buffer, fromRate, toRate) {
  if (fromRate === toRate) return buffer
  const ratio = fromRate / toRate
  const newLength = Math.round(buffer.length / ratio)
  const result = new Float32Array(newLength)
  for (let i = 0; i < newLength; i++) result[i] = buffer[Math.round(i * ratio)]
  return result
}

function base64ToFloat32(base64, sampleRate) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const dataView = new DataView(bytes.buffer)
  const samples = bytes.length / 2
  const float32 = new Float32Array(samples)
  for (let i = 0; i < samples; i++) float32[i] = dataView.getInt16(i * 2, true) / 32768
  return float32
}

export default function App() {
  const [status, setStatus] = useState('idle')
  const [transcript, setTranscript] = useState([])
  const [userSpeaking, setUserSpeaking] = useState(false)
  const [aiSpeaking, setAiSpeaking] = useState(false)
  const [error, setError] = useState('')

  const wsRef = useRef(null)
  const audioCtxRef = useRef(null)
  const processorRef = useRef(null)
  const streamRef = useRef(null)
  const nextPlayTimeRef = useRef(0)
  const currentAiItemRef = useRef('')

  const appendTranscript = useCallback((role, text, itemId) => {
    setTranscript(prev => {
      const existing = prev.findIndex(m => m.itemId === itemId)
      if (existing >= 0) {
        const updated = [...prev]
        updated[existing] = { ...updated[existing], text: updated[existing].text + text }
        return updated
      }
      return [...prev, { role, text, itemId, id: Date.now() + Math.random() }]
    })
  }, [])

  const playPCM16Chunk = useCallback((base64) => {
    const audioCtx = audioCtxRef.current
    if (!audioCtx) return
    const float32 = base64ToFloat32(base64, SAMPLE_RATE)
    const audioBuffer = audioCtx.createBuffer(1, float32.length, SAMPLE_RATE)
    audioBuffer.copyToChannel(float32, 0)
    const source = audioCtx.createBufferSource()
    source.buffer = audioBuffer
    source.connect(audioCtx.destination)
    const now = audioCtx.currentTime
    const startTime = Math.max(now, nextPlayTimeRef.current)
    source.start(startTime)
    nextPlayTimeRef.current = startTime + audioBuffer.duration
  }, [])

  const stopSession = useCallback(() => {
    processorRef.current?.disconnect()
    processorRef.current = null
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    wsRef.current?.close()
    wsRef.current = null
    audioCtxRef.current?.close()
    audioCtxRef.current = null
    nextPlayTimeRef.current = 0
    setStatus('idle')
    setUserSpeaking(false)
    setAiSpeaking(false)
  }, [])

  const startSession = useCallback(async () => {
    setError('')
    setStatus('connecting')
    setTranscript([])

    try {
      const tokenRes = await fetch(`${API}/realtime/session`, { method: 'POST' })
      if (!tokenRes.ok) throw new Error(`Token fetch failed: ${tokenRes.status}`)
      const { client_secret } = await tokenRes.json()

      const audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE })
      audioCtxRef.current = audioCtx
      nextPlayTimeRef.current = 0

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream

      const ws = new WebSocket(
        `wss://api.openai.com/v1/realtime?model=${REALTIME_MODEL}`,
        ['realtime', `openai-insecure-api-key.${client_secret}`, 'openai-beta.realtime-v1']
      )
      wsRef.current = ws

      ws.onopen = () => {
        setStatus('connected')
        ws.send(JSON.stringify({
          type: 'session.update',
          session: {
            modalities: ['text', 'audio'],
            voice: 'alloy',
            input_audio_format: 'pcm16',
            output_audio_format: 'pcm16',
            input_audio_transcription: { model: 'whisper-1' },
            turn_detection: {
              type: 'server_vad',
              threshold: 0.5,
              prefix_padding_ms: 300,
              silence_duration_ms: 600,
            },
          },
        }))

        const source = audioCtx.createMediaStreamSource(stream)
        const bufferSize = 4096
        const processor = audioCtx.createScriptProcessor(bufferSize, 1, 1)
        processorRef.current = processor
        processor.onaudioprocess = (e) => {
          if (ws.readyState !== WebSocket.OPEN) return
          const inputData = e.inputBuffer.getChannelData(0)
          const native = audioCtx.sampleRate
          const resampled = downsample(inputData, native, SAMPLE_RATE)
          const b64 = float32ToPCM16Base64(resampled)
          ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: b64 }))
        }
        source.connect(processor)
        processor.connect(audioCtx.destination)
      }

      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data)
        switch (msg.type) {
          case 'input_audio_buffer.speech_started':
            setUserSpeaking(true)
            setAiSpeaking(false)
            nextPlayTimeRef.current = 0
            break
          case 'input_audio_buffer.speech_stopped':
            setUserSpeaking(false)
            break
          case 'conversation.item.input_audio_transcription.completed':
            appendTranscript('user', msg.transcript, msg.item_id || `user-${Date.now()}`)
            break
          case 'response.audio_transcript.delta':
            if (!currentAiItemRef.current) currentAiItemRef.current = `ai-${Date.now()}`
            appendTranscript('assistant', msg.delta, currentAiItemRef.current)
            setAiSpeaking(true)
            break
          case 'response.audio.delta':
            playPCM16Chunk(msg.delta)
            break
          case 'response.done':
            setAiSpeaking(false)
            currentAiItemRef.current = ''
            break
          case 'error':
            setError(msg.error?.message || 'Realtime API error')
            setStatus('error')
            break
          default:
            break
        }
      }

      ws.onerror = () => {
        setError('WebSocket connection failed')
        setStatus('error')
        stopSession()
      }

      ws.onclose = () => {
        if (status === 'connected') setStatus('idle')
      }
    } catch (err) {
      setError(err.message)
      setStatus('error')
      stopSession()
    }
  }, [appendTranscript, playPCM16Chunk, stopSession, status])

  useEffect(() => () => stopSession(), [stopSession])

  const isActive = status === 'connected' || status === 'connecting'

  return (
    <div className="app">
      <header className="header">
        <div className="header-left">
          <span className="logo">🎙️</span>
          <div>
            <h1>Realtime Voice</h1>
            <p>OpenAI Realtime API · Ephemeral token · Server-VAD · Whisper transcription</p>
          </div>
        </div>
        <div className="status-badge" data-status={status}>
          <span className="status-dot" />
          {status === 'connecting' ? 'Connecting…' : status === 'connected' ? 'Live' : status === 'error' ? 'Error' : 'Idle'}
        </div>
      </header>

      <div className="main">
        <div className="transcript-panel">
          {transcript.length === 0 && status !== 'connected' && (
            <div className="empty">
              <span>🗣️</span>
              <p>Click Start to begin a voice conversation with GPT-4o Realtime.</p>
              <p className="sub">Requires microphone permission and the backend running on port 8011.</p>
            </div>
          )}
          {transcript.length === 0 && status === 'connected' && (
            <div className="empty">
              <span className={userSpeaking ? 'pulse' : ''}>🎤</span>
              <p>{userSpeaking ? 'Listening…' : 'Start speaking — server VAD will detect your voice automatically.'}</p>
            </div>
          )}
          <div className="messages">
            {transcript.map(msg => (
              <div key={msg.id} className={`message ${msg.role}`}>
                <div className="avatar">{msg.role === 'user' ? '👤' : '🤖'}</div>
                <div className="bubble">{msg.text}</div>
              </div>
            ))}
          </div>

          {(userSpeaking || aiSpeaking) && (
            <div className="indicator">
              <div className={`wave-bars ${userSpeaking ? 'user' : 'ai'}`}>
                {[...Array(5)].map((_, i) => <span key={i} style={{ animationDelay: `${i * 0.1}s` }} />)}
              </div>
              <span>{userSpeaking ? 'Listening…' : 'Speaking…'}</span>
            </div>
          )}
        </div>

        <div className="controls">
          {error && <div className="error-msg">⚠️ {error}</div>}
          <button
            className={`btn-main ${isActive ? 'active' : ''}`}
            onClick={isActive ? stopSession : startSession}
            disabled={status === 'connecting'}
          >
            {status === 'connecting' ? (
              <><span className="spinner" /> Connecting…</>
            ) : isActive ? (
              <><span>⏹</span> Stop</>
            ) : (
              <><span>▶</span> Start</>
            )}
          </button>
          {transcript.length > 0 && !isActive && (
            <button className="btn-clear" onClick={() => setTranscript([])}>Clear</button>
          )}
        </div>
      </div>
    </div>
  )
}
