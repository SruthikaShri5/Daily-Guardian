import { VoicePipeline } from '@runanywhere/web'
import { AudioCapture, AudioPlayback, VAD, SpeechActivity } from '@runanywhere/web-onnx'

const SAMPLE_RATE = 16000
const MIN_SAMPLES = 4000
const MAX_RECORDING_SAMPLES = SAMPLE_RATE * 30

function mergeFloat32Parts(parts) {
  if (!parts.length) return null
  let len = 0
  for (const p of parts) len += p.length
  const out = new Float32Array(len)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export class VoiceSession {
  constructor() {
    this.mic = null
    this.pipeline = null
    this.vadUnsub = null
    this.active = false
    this._processing = false
    this._recordChunks = []
    this._recordSamples = 0
  }

  _resetRecording() {
    this._recordChunks = []
    this._recordSamples = 0
  }

  _appendRecording(chunk) {
    if (this._recordSamples >= MAX_RECORDING_SAMPLES) return
    let toAdd = chunk
    const room = MAX_RECORDING_SAMPLES - this._recordSamples
    if (chunk.length > room) toAdd = chunk.subarray(0, room)
    this._recordChunks.push(Float32Array.from(toAdd))
    this._recordSamples += toAdd.length
  }

  _mergeRecording() {
    if (this._recordSamples < 1) return null
    const out = new Float32Array(this._recordSamples)
    let o = 0
    for (const c of this._recordChunks) {
      out.set(c, o)
      o += c.length
    }
    return out
  }

  _drainVadSegments() {
    const parts = []
    for (let i = 0; i < 32; i += 1) {
      const seg = VAD.popSpeechSegment()
      if (!seg || !seg.samples?.length) break
      parts.push(seg.samples)
    }
    if (!parts.length) return null
    return mergeFloat32Parts(parts)
  }

  _resolveAudioForProcessing() {
    const vadParts = []
    const first = this._drainVadSegments()
    if (first?.length) vadParts.push(first)
    try {
      VAD.flush()
    } catch {
      /* ignore */
    }
    const second = this._drainVadSegments()
    if (second?.length) vadParts.push(second)
    const fromVad = vadParts.length ? mergeFloat32Parts(vadParts) : null
    const fromRec = this._mergeRecording()
    if (fromVad && fromVad.length >= MIN_SAMPLES) return fromVad
    if (fromRec && fromRec.length >= MIN_SAMPLES) return fromRec
    if (fromVad?.length) return fromVad
    return fromRec
  }

  async startMic(onChunk, onLevel) {
    if (this.mic) {
      try {
        this.mic.stop()
      } catch {
        /* ignore */
      }
    }
    this.mic = new AudioCapture({ sampleRate: SAMPLE_RATE })
    await this.mic.start(onChunk, onLevel)
  }

  stopMic() {
    try {
      this.mic?.stop()
    } catch {
      /* ignore */
    }
    this.mic = null
  }

  teardownVad() {
    try {
      this.vadUnsub?.()
    } catch {
      /* ignore */
    }
    this.vadUnsub = null
  }

  async processSamples(audioData, opts) {
    if (!this.pipeline) this.pipeline = new VoicePipeline()
    const {
      systemPrompt,
      maxTokens = 256,
      temperature = 0.55,
      onState,
      onTranscription,
      onResponseToken,
      onResponseComplete,
      onError,
    } = opts

    return this.pipeline.processTurn(
      audioData,
      {
        maxTokens,
        temperature,
        systemPrompt,
        sampleRate: SAMPLE_RATE,
      },
      {
        onStateChange: (state) => onState?.(state),
        onTranscription,
        onResponseToken,
        onResponseComplete,
        onError: (err) => onError?.(err instanceof Error ? err : new Error(String(err))),
        onSynthesisComplete: async (audio, sampleRate) => {
          try {
            const player = new AudioPlayback({ sampleRate })
            await player.play(audio, sampleRate)
            player.dispose()
          } catch (e) {
            onError?.(e instanceof Error ? e : new Error('TTS failed'))
          }
        },
      }
    )
  }

  async _finalizeSegment(p) {
    if (this._processing) return
    this.stopMic()
    const audio = this._resolveAudioForProcessing()
    if (!audio || audio.length < MIN_SAMPLES) {
      p.onStatus('Speak a bit longer, then tap the mic again to stop.')
      this.teardownVad()
      this.active = false
      this._resetRecording()
      void Promise.resolve(p.onDone({ transcription: '', response: '' })).catch(() => {})
      return
    }
    this._processing = true
    this.teardownVad()
    this.active = false
    this._resetRecording()
    p.onStatus('Thinking…')
    try {
      const result = await this.processSamples(audio, {
        systemPrompt: p.systemPrompt,
        onState: (s) => {
          if (s === 'processingSTT') p.onStatus('Listening…')
          if (s === 'generatingResponse') p.onStatus('Thinking…')
          if (s === 'playingTTS') p.onStatus('Speaking…')
        },
        onTranscription: p.onTranscription,
        onResponseToken: p.onResponseToken,
        onResponseComplete: p.onResponseComplete,
        onError: p.onError,
      })
      void Promise.resolve(p.onDone(result)).catch(() => {})
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e))
      p.onError(err)
      void Promise.resolve(p.onDone({ transcription: '', response: '' })).catch(() => {})
    } finally {
      this._processing = false
    }
  }

  async listenOneTurn(systemPrompt, callbacks) {
    const { onStatus, onAudioLevel, onTranscription, onResponseToken, onResponseComplete, onError, onDone } =
      callbacks
    if (this.active) {
      onError(new Error('Already listening'))
      return
    }
    this.active = true
    this._processing = false
    this._resetRecording()
    VAD.reset()
    this.vadUnsub = VAD.onSpeechActivity(async (activity) => {
      if (activity !== SpeechActivity.Ended) return
      await this._finalizeSegment({
        systemPrompt,
        onStatus,
        onTranscription,
        onResponseToken,
        onResponseComplete,
        onError,
        onDone,
      })
    })
    try {
      await this.startMic(
        (chunk) => {
          this._appendRecording(chunk)
          VAD.processSamples(chunk)
        },
        (level) => onAudioLevel(level)
      )
    } catch (e) {
      this.teardownVad()
      this.stopMic()
      this.active = false
      onError(e instanceof Error ? e : new Error(String(e)))
      onDone({ transcription: '', response: '' })
      return
    }
    onStatus('Listening… tap again when done')
  }

  async manualStopAndProcess(systemPrompt, callbacks) {
    const { onStatus, onTranscription, onResponseToken, onResponseComplete, onError, onDone } = callbacks
    if (!this.active) return
    this.teardownVad()
    try {
      this.stopMic()
    } catch {
      /* ignore */
    }
    this.active = false
    const audio = this._resolveAudioForProcessing()
    if (!audio || audio.length < MIN_SAMPLES) {
      onStatus('No speech captured. Try again.')
      this._resetRecording()
      await onDone?.({ transcription: '', response: '' })
      return
    }
    this._resetRecording()
    onStatus('Thinking…')
    this._processing = true
    try {
      const result = await this.processSamples(audio, {
        systemPrompt,
        onState: (s) => {
          if (s === 'processingSTT') onStatus('Listening…')
          if (s === 'generatingResponse') onStatus('Thinking…')
          if (s === 'playingTTS') onStatus('Speaking…')
        },
        onTranscription,
        onResponseToken,
        onResponseComplete,
        onError,
      })
      await onDone?.(result)
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e))
      onError(err)
      await onDone?.({ transcription: '', response: '' })
    } finally {
      this._processing = false
    }
  }

  cancel() {
    try {
      this.pipeline?.cancel()
    } catch {
      /* ignore */
    }
    this.teardownVad()
    this.stopMic()
    this.active = false
    this._processing = false
    this._resetRecording()
  }
}
