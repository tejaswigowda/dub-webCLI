import { MODEL_ID, MODEL_REVISION, VOICE_BYTES } from './models.js';

const BASE = new URL('../vendor/espeak/dist/', import.meta.url);
let phonemizerPromise;
const voices = new Map();

async function spanishPhonemizer() {
  if (!phonemizerPromise) {
    phonemizerPromise = (async () => {
      const espeak = await import('../vendor/espeak/dist/espeak.mjs');
      await espeak.initialize({
        wasm: new URL('wasm/espeak-ng.wasm', BASE).href,
        manifest: new URL('data/manifest.json', BASE).href,
        data: new URL('data/data.data', BASE).href,
      });
      await espeak.setVoice('es');
      return espeak;
    })().catch((err) => {
      phonemizerPromise = null;
      throw err;
    });
  }
  return phonemizerPromise;
}

// Keep punctuation around each phrase; eSpeak itself drops opening punctuation.
export async function spanishPhonemes(text, getPhonemes) {
  const phonemize = getPhonemes ?? (await spanishPhonemizer()).getPhonemes;
  return text.replace(/«/g, '“').replace(/»/g, '”').replace(/\(/g, '«').replace(/\)/g, '»')
    .split(/((?<!\d)[.,]|[.,](?!\d)|[;:!?¡¿—…"«»“”]+)/u)
    .map((part) => {
      if (!part || /^[;:,.!?¡¿—…"«»“”]+$/u.test(part)) return part;
      const leading = part.match(/^\s*/u)[0];
      const trailing = part.match(/\s*$/u)[0];
      const spoken = phonemize(part).map((clause) => clause.phonemes).join(' ').trim();
      return spoken ? leading + spoken + trailing : part.trim() ? '' : part;
    }).join('')
    .replace(/t͡?ʃ/g, 'ʧ').replace(/d͡?ʒ/g, 'ʤ').replace(/d͡?z/g, 'ʣ')
    .replace(/t͡?s/g, 'ʦ').replace(/͡/g, '').replace(/-/g, '')
    .replace(/«/g, '(').replace(/»/g, ')').trim();
}

async function loadVoice(voice) {
  if (voices.has(voice)) return voices.get(voice);
  const url = `https://huggingface.co/${MODEL_ID}/resolve/${MODEL_REVISION}/voices/${voice}.bin`;
  let cache;
  try { cache = await caches.open('kokoro-voices'); } catch { /* Cache Storage is optional. */ }
  let response = await cache?.match(url);
  if (!response) {
    response = await fetch(url);
    if (!response.ok) throw new Error(`Failed to load voice ${voice}: HTTP ${response.status}`);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== VOICE_BYTES) throw new Error(`Invalid voice data for ${voice}: ${bytes.byteLength} bytes`);
  try { await cache?.put(url, new Response(bytes)); } catch { /* Synthesis can proceed without a cache. */ }
  const data = new Float32Array(bytes);
  voices.set(voice, data);
  return data;
}

export async function* spanishStream(tts, splitter, voice, options = {}) {
  const voiceData = await (options.loadVoice ?? loadVoice)(voice);
  for await (const text of splitter) {
    const phonemes = await spanishPhonemes(text, options.getPhonemes);
    if (!phonemes) continue;
    const { input_ids } = tts.tokenizer(phonemes, { truncation: true });
    const offset = 256 * Math.min(Math.max(input_ids.dims.at(-1) - 2, 0), 509);
    const Tensor = input_ids.constructor;
    const { waveform } = await tts.model({
      input_ids,
      style: new Tensor('float32', voiceData.slice(offset, offset + 256), [1, 256]),
      speed: new Tensor('float32', [1], [1]),
    });
    yield { phonemes, audio: { audio: waveform.data, sampling_rate: 24000 } };
  }
}
