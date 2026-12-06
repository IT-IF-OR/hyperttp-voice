import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { framePcm, PCM_FRAME_BYTES } from "../dist/audio.js";
import { createOpusCodec } from "../dist/codec.js";

const frames = 10_000;
const rounds = 7;
const pcm = Buffer.alloc(PCM_FRAME_BYTES * 8);
for (let i = 0; i < pcm.length; i++) pcm[i] = i % 251;
const fixtures = {
  aligned: [pcm.subarray(0, PCM_FRAME_BYTES)],
  fragmented: [pcm.subarray(0, 127), pcm.subarray(127, PCM_FRAME_BYTES)],
  batched: [pcm],
};
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
async function* source(chunks, count) {
  for (let i = 0; i < count; i++) yield* chunks;
}
// Validate bytes and independent output ownership outside timed regions.
for (const chunks of Object.values(fixtures)) {
  const output = [];
  for await (const frame of framePcm(source(chunks, 1))) output.push(frame);
  assert.deepEqual(Buffer.concat(output), Buffer.concat(chunks));
  const original = Buffer.from(chunks[0]);
  chunks[0].fill(0);
  assert.notDeepEqual(output[0], chunks[0]);
  chunks[0].set(original);
}
console.log(
  JSON.stringify({
    node: process.version,
    frames,
    rounds,
    note: "Framing includes async iteration, copying and cancellation; excludes codec/pacing/sink. No allocation estimate.",
  }),
);
for (const [name, chunks] of Object.entries(fixtures)) {
  const count = name === "batched" ? frames / 8 : frames;
  const signal = new AbortController().signal;
  const times = [];
  for (let round = -2; round < rounds; round++) {
    let received = 0;
    const start = performance.now();
    for await (const frame of framePcm(source(chunks, count), { signal })) received += frame.length;
    const elapsed = performance.now() - start;
    assert.equal(received, frames * PCM_FRAME_BYTES);
    if (round >= 0) times.push((elapsed * 1000) / frames);
  }
  console.log(JSON.stringify({ name, medianUsPerFrame: median(times), roundsUsPerFrame: times }));
}
const codec = createOpusCodec({ channels: 2, bitrate: 96_000 });
try {
  const input = pcm.subarray(0, PCM_FRAME_BYTES);
  const times = [];
  for (let round = -1; round < rounds; round++) {
    const start = performance.now();
    let bytes = 0;
    for (let i = 0; i < 1000; i++) bytes += codec.encode(input).length;
    const elapsed = performance.now() - start;
    assert.ok(bytes > 0);
    if (round >= 0) times.push(elapsed);
  }
  console.log(JSON.stringify({ name: "native-encode-only", medianUsPerFrame: median(times) }));
} finally {
  codec.close();
}
