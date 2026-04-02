import {
  RunAnywhere,
  SDKEnvironment,
  ModelManager,
  ModelCategory,
  LLMFramework,
} from '@runanywhere/web'
import { LlamaCPP } from '@runanywhere/web-llamacpp'
import { ONNX } from '@runanywhere/web-onnx'

const MODEL_IDS = [
  'silero-vad-v5',
  'sherpa-onnx-whisper-tiny.en',
  'lfm2-350m-q4_k_m',
  'vits-piper-en_US-lessac-medium',
]

let initPromise = null

/**
 * @param {(phase: string, index: number, total: number) => void} [onProgress]
 */
export async function ensureRunAnywhereReady(onProgress) {
  if (initPromise) return initPromise

  initPromise = (async () => {
    const report = (phase, index, total) => {
      try {
        onProgress?.(phase, index, total)
      } catch {
        /* ignore */
      }
    }

    report('Preparing AI…', 0, MODEL_IDS.length + 2)
    await RunAnywhere.initialize({ environment: SDKEnvironment.Development, debug: false })
    await LlamaCPP.register()
    await ONNX.register()

    RunAnywhere.registerModels([
      {
        id: 'lfm2-350m-q4_k_m',
        name: 'LFM2 350M Q4_K_M',
        repo: 'LiquidAI/LFM2-350M-GGUF',
        files: ['LFM2-350M-Q4_K_M.gguf'],
        framework: LLMFramework.LlamaCpp,
        modality: ModelCategory.Language,
        memoryRequirement: 250_000_000,
      },
      {
        id: 'sherpa-onnx-whisper-tiny.en',
        name: 'Whisper Tiny English',
        url: 'https://huggingface.co/runanywhere/sherpa-onnx-whisper-tiny.en/resolve/main/sherpa-onnx-whisper-tiny.en.tar.gz',
        framework: LLMFramework.ONNX,
        modality: ModelCategory.SpeechRecognition,
        memoryRequirement: 105_000_000,
        artifactType: 'archive',
      },
      {
        id: 'vits-piper-en_US-lessac-medium',
        name: 'Piper TTS',
        url: 'https://huggingface.co/runanywhere/vits-piper-en_US-lessac-medium/resolve/main/vits-piper-en_US-lessac-medium.tar.gz',
        framework: LLMFramework.ONNX,
        modality: ModelCategory.SpeechSynthesis,
        memoryRequirement: 65_000_000,
        artifactType: 'archive',
      },
      {
        id: 'silero-vad-v5',
        name: 'Silero VAD v5',
        url: 'https://huggingface.co/runanywhere/silero-vad-v5/resolve/main/silero_vad.onnx',
        files: ['silero_vad.onnx'],
        framework: LLMFramework.ONNX,
        modality: ModelCategory.Audio,
        memoryRequirement: 5_000_000,
      },
    ])

    let step = 0
    const total = MODEL_IDS.length
    for (const modelId of MODEL_IDS) {
      report(`Loading: ${modelId}`, step, total)
      await ModelManager.downloadModel(modelId)
      await ModelManager.loadModel(modelId, { coexist: true })
      step += 1
    }

    const vad = ModelManager.getLoadedModel(ModelCategory.Audio)
    const stt = ModelManager.getLoadedModel(ModelCategory.SpeechRecognition)
    const llm = ModelManager.getLoadedModel(ModelCategory.Language)
    const tts = ModelManager.getLoadedModel(ModelCategory.SpeechSynthesis)

    if (!vad || !stt || !llm || !tts) {
      throw new Error(
        `Models incomplete (vad:${!!vad} stt:${!!stt} llm:${!!llm} tts:${!!tts}). Connect once to download, then retry.`
      )
    }

    report('Ready', total, total)
  })()

  try {
    await initPromise
  } catch (e) {
    initPromise = null
    throw e
  }
}
