import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { initialize, setVoice, getPhonemes } from '../docs/vendor/espeak/dist/espeak.mjs';
import { spanishPhonemes, spanishStream } from '../docs/core/spanish.js';
import { synthesizeText } from '../docs/core/synth.js';
import { resolveArgs } from '../docs/core/models.js';

const assets = new URL('../docs/vendor/espeak/dist/', import.meta.url);
test('real eSpeak Spanish phonemes preserve punctuation and handle numbers', async () => {
  const file = (name) => fileURLToPath(new URL(name, assets));
  await initialize({ wasm: file('wasm/espeak-ng.wasm'), manifest: file('data/manifest.json'), data: file('data/data.data') });
  await setVoice('es');
  const out = await spanishPhonemes('¡Hola, el niño está aquí! ¿Son 32 grados?', getPhonemes);
  assert.match(out, /^¡ˈola,/u);
  assert.match(out, /nˈiɲo/);
  assert.match(out, /estˈa akˈi!/);
  assert.match(out, /¿.*ɣɾˈaðos\?$/u);
  assert.ok(!out.includes('32'));
  const decimal = await spanishPhonemes('3,5', getPhonemes);
  assert.ok(!decimal.includes('3') && !decimal.includes('5'));
  assert.match(await spanishPhonemes('muchacho', getPhonemes), /ʧ/);
});

test('Spanish inference uses requested voice and style selected by token length', async () => {
  class Tensor {
    constructor(type, data, dims) { Object.assign(this, { type, data, dims }); }
  }
  const ids = new Tensor('int64', [], [1, 5]);
  const voice = Float32Array.from({ length: 256 * 510 }, (_, i) => Math.floor(i / 256));
  let inputs;
  const tts = {
    tokenizer: (phonemes, opts) => {
      assert.equal(phonemes, '¡ˈola!');
      assert.equal(opts.truncation, true);
      return { input_ids: ids };
    },
    model: async (args) => { inputs = args; return { waveform: { data: Float32Array.of(0.1, 0.2) } }; },
  };
  let loaded;
  const stream = spanishStream(tts, ['¡Hola!'], 'ef_dora', {
    loadVoice: async (v) => { loaded = v; return voice; },
    getPhonemes: () => [{ phonemes: 'ˈola' }],
  });
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.equal(loaded, 'ef_dora');
  assert.equal(inputs.style.data.length, 256);
  assert.equal(inputs.style.data[0], 3);
  assert.deepEqual(inputs.speed.dims, [1]);
  assert.equal(chunks[0].audio.sampling_rate, 24000);
  assert.equal(chunks[0].audio.audio.length, 2);
});

test('English continues through original Kokoro stream; Spanish voices validate', async () => {
  class Splitter {
    push(text) { this.text = text; }
    close() {}
  }
  const tts = { async *stream(splitter, { voice }) {
    assert.equal(splitter.text, 'Hello.');
    assert.equal(voice, 'af_heart');
    yield { phonemes: 'həlˈoʊ', audio: { audio: Float32Array.of(0.25), sampling_rate: 24000 } };
  } };
  assert.deepEqual((await synthesizeText(tts, Splitter, 'Hello.', 'af_heart')).samples, Float32Array.of(0.25));
  assert.equal(resolveArgs({ voice: 'ef_dora', tier: 'best' }).voice, 'ef_dora');
  assert.equal(resolveArgs({ voice: 'em_alex' }).voice, 'em_alex');
  await assert.rejects(synthesizeText(tts, Splitter, 'Hola', 'es_invalid'), /Unknown voice/);
});

test('failed or malformed Spanish voice downloads fail instead of synthesizing', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(null, { status: 404 });
    await assert.rejects(async () => { for await (const _ of spanishStream({}, [], 'ef_dora')) {} }, /HTTP 404/);
    globalThis.fetch = async () => new Response(new Uint8Array(4));
    await assert.rejects(async () => { for await (const _ of spanishStream({}, [], 'ef_dora')) {} }, /Invalid voice data/);
  } finally {
    globalThis.fetch = original;
  }
});
