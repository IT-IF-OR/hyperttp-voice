# Audio and RTP benchmarks

Run from the package root:

```sh
npm run build
node benchmarks/framing.mjs
node benchmarks/audio.ts
node benchmarks/rtp.mjs
```

## PCM framing

`framing.mjs` measures async PCM framing with an active, non-aborted signal:
10,000 output frames per round, two warmup rounds and seven measured rounds.
Aligned input contains one stereo frame per chunk; fragmented input splits each
frame at byte 127; batched input contains eight frames per chunk. Each output
remains a copy, independent of the input. Byte/ownership checks run outside timed
regions; timed loops count output bytes and validate the total afterward.
Construction of the async source/generator is included. Encoding, pacing and sink
work are excluded from framing measurements. Native encoding is measured
separately with the same deterministic byte fixture, not the sine-wave fixture
used by `audio.ts`. Stage costs must not be added to predict runtime cost.

### Local observations

Node.js v26.13.1, Linux x64. Separate runs before and after lazy PCM buffer
allocation and removal of redundant full-frame zeroing:

| Input              | Before, median µs/frame | After, median µs/frame |
| ------------------ | ----------------------: | ---------------------: |
| Aligned            |                   2.753 |                  1.998 |
| Fragmented         |                   3.717 |                  2.825 |
| Eight-frame chunks |                   1.615 |                  1.002 |

A second optimized run measured 1.954 / 2.760 / 1.007 µs/frame respectively.
Native encode-only cost was approximately 183–185 µs/frame on this fixture.
These observations are not cross-runtime guarantees or allocation measurements.

The paced runtime benchmark still takes about two seconds for 100 frames, as
expected at 20 ms/frame. PCM CPU cost varied from 0.917 to 1.247 ms/frame between
runs; **no end-to-end CPU or latency improvement is established** by this framing
optimization. The native codec, scheduler and system load require separate
investigation. Heap/RSS deltas from `audio.ts` are not allocated B/op.

## RTP packet preparation

`rtp.mjs` measures the built `RtpSender.packet()` path including AES-256-GCM.
It uses 30,000 packets per round, two warmup rounds and seven measured rounds
for 3-, 240- and 1,275-byte payloads. Sender construction and destruction, DAVE,
Opus encoding, pacing and UDP are excluded. Byte compatibility, decryption and
output ownership are checked outside timing; total output length is validated
after each timed loop. Nonce counters are unique within each sender; the fixed
fixture key and initial counters are for this offline benchmark only.

On Node.js v26.13.1 / Linux x64, the unchanged RTP implementation measured:

| Payload bytes | Median µs/packet |
| ------------: | ---------------: |
|             3 |            6.761 |
|           240 |            6.862 |
|         1,275 |            7.778 |

Removing the combined input buffer or assembling the output with explicit copies
did not establish a speedup; neither experiment is included in production code.
These are local observations, not allocation estimates or end-to-end voice
latency results.
