import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { RtpSender, decryptRtp, encryptRtp } from "../dist/rtp.js";

const key = Buffer.alloc(32, 42);
const count = 30_000;
const rounds = 7;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(
  JSON.stringify({
    node: process.version,
    platform: process.platform,
    count,
    rounds,
    note: "Synchronous RTP packet preparation including AES-GCM; excludes DAVE, codec, pacing and UDP. No allocation estimate.",
  }),
);
for (const size of [3, 240, 1275]) {
  const opus = Buffer.alloc(size, 0x5a);
  // Validate bytes and ownership outside timed regions.
  const sender = new RtpSender(123, key, { sequence: 7, timestamp: 960, nonce: 10 });
  try {
    const packet = sender.packet(opus);
    const header = Buffer.from("80780007000003c00000007b", "hex");
    assert.deepEqual(packet, encryptRtp(Buffer.concat([header, opus]), key, 10));
    assert.deepEqual(decryptRtp(packet, key), Buffer.concat([header, opus]));
    const saved = Buffer.from(packet);
    sender.packet(opus);
    assert.deepEqual(packet, saved);
  } finally {
    sender.destroy();
  }
  const times = [];
  for (let round = -2; round < rounds; round++) {
    const sender = new RtpSender(123, key, { sequence: 7, timestamp: 960, nonce: 10 });
    let bytes = 0;
    try {
      const start = performance.now();
      for (let i = 0; i < count; i++) bytes += sender.packet(opus).length;
      const elapsed = performance.now() - start;
      assert.equal(bytes, count * (size + 32));
      if (round >= 0) times.push((elapsed * 1000) / count);
    } finally {
      sender.destroy();
    }
  }
  console.log(
    JSON.stringify({
      opusBytes: size,
      medianUsPerPacket: median(times),
      roundsUsPerPacket: times,
    }),
  );
}
