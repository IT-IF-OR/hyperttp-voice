import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { createOpusCodec, createVoiceRuntime, PCM_FRAME_BYTES } from "../dist/index.js";

const frames = Number(process.env.BENCH_FRAMES ?? 100);
const rounds = Number(process.env.BENCH_ROUNDS ?? 3);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 20) {
  throw new Error("BENCH_ROUNDS must be an integer in 1..20");
}
if (!Number.isSafeInteger(frames) || frames < 1 || frames > 30_000) {
  throw new Error("BENCH_FRAMES must be an integer in 1..30000");
}

const pcm = Buffer.alloc(PCM_FRAME_BYTES);
for (let i = 0; i < 960; i++) {
  const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 48_000) * 4000);
  pcm.writeInt16LE(sample, i * 4);
  pcm.writeInt16LE(sample, i * 4 + 2);
}
const codec = createOpusCodec({ channels: 2, bitrate: 96_000 });
let opus: Buffer;
try {
  opus = codec.encode(pcm);
  if (codec.decode(opus).length !== PCM_FRAME_BYTES) throw new Error("Invalid decoded frame");
} finally {
  codec.close();
}

async function* source(packet: Buffer, count: number) {
  for (let i = 0; i < count; i++) yield packet;
}

async function measure(format: "pcm" | "opus", count = frames, report = true) {
  let packets = 0;
  let bytes = 0;
  const runtime = createVoiceRuntime(
    {
      sendOpus(packet: Buffer) {
        packets++;
        bytes += packet.length;
      },
    },
    { channels: 2, bitrate: 96_000, diagnostics: true },
  );
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  await delay(30);
  histogram.reset();
  const memoryBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  const start = performance.now();
  try {
    await runtime.play(
      source(format === "pcm" ? pcm : opus, count),
      format === "pcm" ? { format: "pcm" } : { format: "opus", samples: 960 },
    );
    const wallMs = performance.now() - start;
    const cpu = process.cpuUsage(cpuBefore);
    const memoryAfter = process.memoryUsage();
    histogram.disable();
    if (packets !== count || bytes === 0) throw new Error(`Invalid ${format} output`);
    const diagnostics = runtime.diagnostics;
    if (!diagnostics) throw new Error("Runtime diagnostics are unavailable");
    const summary = {
      format,
      wallMs,
      cpuMsPerFrame: (cpu.user + cpu.system) / 1000 / packets,
      oneCorePercent: ((cpu.user + cpu.system) / 1000 / wallMs) * 100,
      processMsPerFrame: diagnostics.processMs / packets,
      eventLoopP99Ms: histogram.count ? histogram.percentile(99) / 1e6 : null,
    };
    if (report)
      console.log(
        JSON.stringify(
          {
            format,
            frames: packets,
            bytes,
            wallMs,
            cpu: {
              userMs: cpu.user / 1000,
              systemMs: cpu.system / 1000,
              oneCorePercent: ((cpu.user + cpu.system) / 1000 / wallMs) * 100,
            },
            memory: {
              before: memoryBefore,
              after: memoryAfter,
              rssDeltaBytes: memoryAfter.rss - memoryBefore.rss,
              heapUsedDeltaBytes: memoryAfter.heapUsed - memoryBefore.heapUsed,
            },
            eventLoopDelayMs: histogram.count
              ? {
                  mean: histogram.mean / 1e6,
                  p99: histogram.percentile(99) / 1e6,
                  max: histogram.max / 1e6,
                }
              : null,
            diagnostics: runtime.diagnostics,
          },
          null,
          2,
        ),
      );
    return summary;
  } finally {
    histogram.disable();
    await runtime.destroy();
  }
}

console.log(
  JSON.stringify({
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    rounds,
    frames,
    warmupFrames: 25,
    note: "Paced 20ms runtime, in-process sink; construction and destroy excluded; heap deltas are not allocation B/op",
  }),
);
await measure("pcm", 25, false);
await measure("opus", 25, false);
const results: Awaited<ReturnType<typeof measure>>[] = [];
for (let round = 0; round < rounds; round++) {
  const formats = round % 2 === 0 ? (["pcm", "opus"] as const) : (["opus", "pcm"] as const);
  for (const format of formats) results.push(await measure(format));
}
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
console.table(
  ["pcm", "opus"].map((format) => {
    const rows = results.filter((row) => row.format === format);
    return {
      format,
      "median wall ms": median(rows.map((row) => row.wallMs)),
      "median CPU ms/frame": median(rows.map((row) => row.cpuMsPerFrame)),
      "median one-core %": median(rows.map((row) => row.oneCorePercent)),
      "median processing ms/frame": median(rows.map((row) => row.processMsPerFrame)),
      "median event-loop p99 ms": median(
        rows.flatMap((row) => (row.eventLoopP99Ms === null ? [] : [row.eventLoopP99Ms])),
      ),
    };
  }),
);
