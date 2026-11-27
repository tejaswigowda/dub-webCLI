import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SRT = '1\n00:00:00,000 --> 00:00:02,000\nHello & welcome.\n';
const workerStub = () => {
  window.__synthJobs = [];
  window.Worker = class {
    constructor() { this.listeners = new Set(); }
    addEventListener(type, listener) { if (type === 'message') this.listeners.add(listener); }
    removeEventListener(type, listener) { if (type === 'message') this.listeners.delete(listener); }
    postMessage(message) {
      if (message.type !== 'synth') return;
      window.__synthJobs.push(message);
      const emit = (data) => setTimeout(() => {
        for (const listener of this.listeners) listener({ data });
      }, 0);
      emit({ type: 'loaded' });
      message.jobs.forEach((job, index) => emit({
        type: 'cue',
        i: job.i,
        k: index + 1,
        of: message.jobs.length,
        samples: new Float32Array(2400).fill(0.1),
        sampleRate: 24000,
        truncated: false,
      }));
      emit({ type: 'done' });
    }
  };
};

let server;
let browser;

before(async () => {
  server = spawn(process.execPath, ['server.js', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
  const started = Date.now();
  while (Date.now() - started < 10_000) {
    try {
      if ((await fetch(ORIGIN)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
});

after(async () => {
  await browser?.close();
  server?.kill('SIGTERM');
});

test('URL run synthesizes inline SRT, returns artifacts, and handles invalid requests', async () => {
  const context = await browser.newContext({ acceptDownloads: true });
  await context.addInitScript(workerStub);
  const page = await context.newPage();
  const requests = [];
  const downloaded = [];
  let resolveDownloads;
  const downloadsReady = new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(downloaded), 10_000);
    resolveDownloads = () => { clearTimeout(timeout); resolve(downloaded); };
  });
  page.on('request', (request) => requests.push(request.url()));
  page.on('download', (download) => {
    downloaded.push(download.suggestedFilename());
    if (downloaded.length === 2) resolveDownloads();
  });

  const fragment = new URLSearchParams({
    run: 'dub',
    srt: SRT,
    voice: 'em_alex',
    tier: 'default',
    device: 'wasm',
    download: '1',
  });
  await page.goto(`${ORIGIN}/#${fragment}`);
  await page.waitForFunction(() => document.body.dataset.webcliStatus === 'done');
  const result = await page.evaluate(async () => {
    const output = window.__webcli_result;
    const bytes = new Uint8Array(await (await fetch(output.artifact.url)).arrayBuffer());
    return {
      ok: output.ok,
      op: output.op,
      artifact: output.artifact,
      report: output.meta.report,
      reportArtifact: output.meta.reportArtifact,
      riff: String.fromCharCode(...bytes.slice(0, 4)),
      size: bytes.byteLength,
      workerJob: window.__synthJobs[0]?.jobs[0],
    };
  });
  assert.equal(result.ok, true);
  assert.equal(result.op, 'dub');
  assert.equal(result.artifact.mime, 'audio/wav');
  assert.equal(result.artifact.name, 'dub.wav');
  assert.equal(result.riff, 'RIFF');
  assert.equal(result.artifact.size, result.size);
  assert.equal(result.reportArtifact.mime, 'application/json');
  assert.equal(result.report.ok, true);
  assert.equal(result.report.voice, 'em_alex');
  assert.equal(result.workerJob.text, 'Hello & welcome.');
  assert.deepEqual((await downloadsReady).sort(), ['dub.wav', 'report.json']);
  assert.ok(requests.every((url) => new URL(url).origin === ORIGIN), requests.join('\n'));

  const invalidPage = await context.newPage();
  await invalidPage.goto(`${ORIGIN}/#run=dub`);
  await invalidPage.waitForFunction(() => document.body.dataset.webcliStatus === 'error');
  assert.equal(await invalidPage.evaluate(() => window.__webcli_result.ok), false);
  assert.match(await invalidPage.evaluate(() => window.__webcli_result.error), /srt parameter/);
  assert.deepEqual(await invalidPage.evaluate(() => window.__synthJobs), []);
  await context.close();
});
