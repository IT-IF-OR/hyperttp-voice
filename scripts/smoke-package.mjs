import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  createOpusCodec,
  decryptRtp,
  framePcm,
  PCM_FRAME_BYTES,
  PCM_FRAME_SAMPLES,
  RtpSender,
} from "@hyperttp/voice";
import { createBrowserWebRtcAudio } from "@hyperttp/voice/browser";
import { createWebRtcAudio } from "@hyperttp/voice/webrtc";

assert.equal(typeof createBrowserWebRtcAudio, "function");
assert.equal(typeof createWebRtcAudio, "function");

const pcm = Buffer.alloc(PCM_FRAME_BYTES);
const codec = createOpusCodec();
try {
  const opus = codec.encode(pcm);
  assert.ok(opus.length > 0);
  assert.equal(codec.decode(opus).length, PCM_FRAME_BYTES);

  const key = Buffer.alloc(32, 42);
  const sender = new RtpSender(123, key, { sequence: 7, timestamp: 960, nonce: 10 });
  try {
    const packet = sender.packet(opus);
    assert.equal(packet.readUInt16BE(2), 7);
    assert.equal(packet.readUInt32BE(4), 960);
    assert.equal(packet.readUInt32BE(packet.length - 4), 10);
    assert.deepEqual(decryptRtp(packet, key).subarray(12), opus);
    const next = sender.packet(opus);
    assert.equal(next.readUInt16BE(2), 8);
    assert.equal(next.readUInt32BE(4), 960 + PCM_FRAME_SAMPLES);
    assert.equal(next.readUInt32BE(next.length - 4), 11);
  } finally {
    sender.destroy();
  }
} finally {
  codec.close();
}

async function* source() {
  yield pcm.subarray(0, 127);
  yield pcm.subarray(127);
}
let frames = 0;
for await (const frame of framePcm(source())) {
  assert.deepEqual(frame, pcm);
  frames++;
}
assert.equal(frames, 1);
console.log("Installed package smoke passed: exports, native Opus, RTP and PCM framing.");
