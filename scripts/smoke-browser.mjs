import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bundle = await readFile(new URL("./voice-browser.js", import.meta.url));
const page = `<!doctype html><body>pending<script type="module">
import { createBrowserWebRtcAudio, WebRtcTransport } from '/voice-browser.js';
try {
  if (typeof RTCPeerConnection !== 'function') throw new Error('Native WebRTC unavailable');
  const audio = createBrowserWebRtcAudio({ iceServers: [] });
  if (!(audio.transport instanceof WebRtcTransport)) throw new Error('Wrong transport');
  const closing = audio.close();
  if (audio.close() !== closing) throw new Error('Close must be idempotent');
  await closing;
  let rejected = false;
  try {
    await audio.transport.execute({ protocol: 'webrtc', url: 'webrtc://localhost', method: 'GET', headers: {} });
  } catch (error) {
    if (!/closed/i.test(String(error))) throw error;
    rejected = true;
  }
  if (!rejected) throw new Error('Closed transport accepted a request');
  document.body.textContent = 'VOICE_BROWSER_SMOKE_OK';
} catch (error) {
  document.body.textContent = 'VOICE_BROWSER_SMOKE_FAILED: ' + (error.stack || error);
}
</script>`;
const server = createServer((request, response) => {
  response.setHeader(
    "Content-Type",
    request.url === "/voice-browser.js" ? "text/javascript" : "text/html",
  );
  response.end(request.url === "/voice-browser.js" ? bundle : page);
});
const profile = await mkdtemp(join(tmpdir(), "voice-chromium-"));
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  const output = await new Promise((resolve, reject) => {
    const child = spawn(
      process.env.CHROMIUM_PATH || "chromium",
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        `--user-data-dir=${profile}`,
        "--dump-dom",
        "--timeout=15000",
        "--virtual-time-budget=10000",
        `http://127.0.0.1:${port}/`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`Chromium failed (${code}, ${signal}): ${stderr}`));
      else resolve(stdout);
    });
  });
  assert.match(output, /<body>VOICE_BROWSER_SMOKE_OK<\/body>/, output);
  console.log(
    "Chromium smoke passed: installed browser entry, transport lifecycle and closed-request rejection.",
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
