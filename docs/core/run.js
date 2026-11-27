import { resolveArgs } from './models.js';

const ALLOWED_PARAMS = new Set(['run', 'srt', 'voice', 'tier', 'device', 'download']);

export function parseRunRequest(hash, { webgpu = true } = {}) {
  const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  if (!params.has('run')) return null;

  for (const key of params.keys()) {
    if (!ALLOWED_PARAMS.has(key)) throw new Error(`Unknown URL parameter "${key}".`);
    if (params.getAll(key).length !== 1) throw new Error(`URL parameter "${key}" must appear only once.`);
  }
  if (params.get('run') !== 'dub') throw new Error('Unsupported operation. Use run=dub.');

  const srt = params.get('srt');
  if (!srt?.trim()) throw new Error('URL runs require a non-empty srt parameter.');
  const download = params.get('download');
  if (download !== null && download !== '1') throw new Error('download must be 1 when provided.');
  const options = resolveArgs({
    voice: params.get('voice') ?? undefined,
    tier: params.get('tier') ?? undefined,
    device: params.get('device') ?? undefined,
  }, { webgpu });

  return { op: 'dub', srt, ...options, download: download === '1' };
}
