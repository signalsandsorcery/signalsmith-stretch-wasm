#!/usr/bin/env node
/**
 * Signalsmith Stretch Headless WebAssembly Smoke Test & Pitch/Time-Stretch Verification
 *
 * Verifies:
 *  - Stereo instantiation, input/output latency queries, reset, and source info (MIT)
 *  - 1.0x time / +7.0 semitone pitch shift on a stereo 440 Hz (L) + 660 Hz (R) signal
 *    -> dominant FFT & zero-crossing pitch shifted to ~659.25 Hz (L) and ~988.88 Hz (R)
 *  - 1.0x time / +7.0 semitone pitch shift on a polyphonic 440 Hz + 660 Hz mixed stereo chord
 *    -> dominant spectral peaks at ~659.25 Hz and ~988.88 Hz
 *  - 1.5x time-stretch / 0.0 semitone pitch shift on stereo 440 Hz (L) + 660 Hz (R)
 *    -> 1.5x output duration preserving ~440.0 Hz (L) and ~660.0 Hz (R) pitch
 *  - Finite non-zero RMS, zero NaN/Inf samples, and high realtime throughput
 */

import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const WASM_JS =
  process.env.SIGNALSMITH_WASM_JS ||
  path.join(ROOT, "build-wasm", "signalsmith_stretch.mjs");

const { default: createSignalsmithStretch } = await import(pathToFileURL(WASM_JS).href);

const SAMPLE_RATE = 48000;

function estimateZeroCrossingHz(samples, sampleRate) {
  let firstCross = -1;
  let lastCross = -1;
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    if (prev <= 0 && curr > 0) {
      const frac = -prev / (curr - prev);
      const pos = i - 1 + frac;
      if (firstCross < 0) firstCross = pos;
      lastCross = pos;
      crossings++;
    }
  }
  if (crossings < 2 || lastCross <= firstCross) return 0;
  const cycles = crossings - 1;
  return (cycles * sampleRate) / (lastCross - firstCross);
}

function radix2FFT(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len >> 1; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + (len >> 1)] * wRe - im[i + j + (len >> 1)] * wIm;
        const vIm = re[i + j + (len >> 1)] * wIm + im[i + j + (len >> 1)] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + (len >> 1)] = uRe - vRe;
        im[i + j + (len >> 1)] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function topSpectralPeaksHz(samples, sampleRate, fftSize = 16384, count = 2) {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const len = Math.min(samples.length, fftSize);
  for (let i = 0; i < len; i++) {
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (len - 1)));
    re[i] = samples[i] * hann;
  }
  radix2FFT(re, im);

  const half = fftSize >> 1;
  const mag = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    mag[k] = Math.hypot(re[k], im[k]);
  }

  const peaks = [];
  for (let k = 2; k < half - 2; k++) {
    if (mag[k] > mag[k - 1] && mag[k] > mag[k + 1]) {
      const alpha = Math.log(Math.max(mag[k - 1], 1e-12));
      const beta = Math.log(Math.max(mag[k], 1e-12));
      const gamma = Math.log(Math.max(mag[k + 1], 1e-12));
      const denom = alpha - 2 * beta + gamma;
      const delta = Math.abs(denom) > 1e-12 ? (0.5 * (alpha - gamma)) / denom : 0;
      peaks.push({
        hz: ((k + delta) * sampleRate) / fftSize,
        mag: mag[k],
      });
    }
  }
  peaks.sort((a, b) => b.mag - a.mag);
  return peaks.slice(0, count);
}

function measureBuffer(buf) {
  let sumSq = 0;
  let bad = 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    if (!Number.isFinite(v)) {
      bad++;
    } else {
      sumSq += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
  }
  return { rms: Math.sqrt(sumSq / buf.length), peak, bad };
}

function runStreamingScenario(Module, handle, {
  inFramesTotal,
  stretchRatio,
  semitones,
  tonalityLimitHz,
  genSampleL,
  genSampleR,
}) {
  Module._wasm_stretch_reset(handle);
  Module._wasm_stretch_set_transpose_semitones(handle, semitones, tonalityLimitHz);

  const inChunkMax = 512;
  const outChunkMax = 1024;
  const inLPtr = Module._malloc(inChunkMax * 4);
  const inRPtr = Module._malloc(inChunkMax * 4);
  const outLPtr = Module._malloc(outChunkMax * 4);
  const outRPtr = Module._malloc(outChunkMax * 4);

  const outFramesTotal = Math.round(inFramesTotal * stretchRatio);
  const outL = new Float32Array(outFramesTotal);
  const outR = new Float32Array(outFramesTotal);

  let inPos = 0;
  let outPos = 0;

  const t0 = performance.now();
  while (outPos < outFramesTotal) {
    const outBlock = Math.min(256, outFramesTotal - outPos);
    const targetInPos = Math.min(
      inFramesTotal,
      Math.round(((outPos + outBlock) / outFramesTotal) * inFramesTotal)
    );
    const inBlock = Math.max(0, Math.min(inChunkMax, targetInPos - inPos));

    const inLView = Module.HEAPF32.subarray(inLPtr >> 2, (inLPtr >> 2) + inBlock);
    const inRView = Module.HEAPF32.subarray(inRPtr >> 2, (inRPtr >> 2) + inBlock);
    for (let i = 0; i < inBlock; i++) {
      const idx = inPos + i;
      inLView[i] = genSampleL(idx);
      inRView[i] = genSampleR(idx);
    }

    Module._wasm_stretch_process(handle, inLPtr, inRPtr, inBlock, outLPtr, outRPtr, outBlock);

    outL.set(Module.HEAPF32.subarray(outLPtr >> 2, (outLPtr >> 2) + outBlock), outPos);
    outR.set(Module.HEAPF32.subarray(outRPtr >> 2, (outRPtr >> 2) + outBlock), outPos);

    inPos += inBlock;
    outPos += outBlock;
  }
  const elapsedMs = performance.now() - t0;

  Module._free(inLPtr);
  Module._free(inRPtr);
  Module._free(outLPtr);
  Module._free(outRPtr);

  const outAudioSec = outFramesTotal / SAMPLE_RATE;
  const realtimeFactor = (outAudioSec * 1000) / Math.max(elapsedMs, 0.001);

  return { outL, outR, elapsedMs, realtimeFactor };
}

async function main() {
  console.log(`Loading Wasm module: ${WASM_JS}`);
  const Module = await createSignalsmithStretch();

  const sourceInfo = Module.UTF8ToString(Module._wasm_stretch_source_info());
  console.log(`Source info: ${sourceInfo}`);
  if (!sourceInfo.startsWith("MIT ")) {
    throw new Error(`Unexpected wasm_stretch_source_info: ${sourceInfo}`);
  }

  const handle = Module._wasm_stretch_create(SAMPLE_RATE, 0);
  if (!handle) {
    throw new Error("wasm_stretch_create returned 0");
  }

  const inLat = Module._wasm_stretch_input_latency(handle);
  const outLat = Module._wasm_stretch_output_latency(handle);
  console.log(`Configured stereo @ ${SAMPLE_RATE} Hz: inputLatency=${inLat} frames, outputLatency=${outLat} frames`);
  if (inLat <= 0 || outLat <= 0) {
    throw new Error(`Expected positive latencies, got in=${inLat}, out=${outLat}`);
  }

  let failures = 0;
  const skipFrames = inLat + outLat + 4096;

  // Test 1: 1.0x time / +7 semitones pitch shift (440 Hz L -> ~659.255 Hz, 660 Hz R -> ~988.883 Hz)
  {
    const res = runStreamingScenario(Module, handle, {
      inFramesTotal: SAMPLE_RATE * 1.2,
      stretchRatio: 1.0,
      semitones: 7.0,
      tonalityLimitHz: 8000.0,
      genSampleL: (n) => 0.5 * Math.sin((2 * Math.PI * 440 * n) / SAMPLE_RATE),
      genSampleR: (n) => 0.5 * Math.sin((2 * Math.PI * 660 * n) / SAMPLE_RATE),
    });

    const steadyL = res.outL.subarray(skipFrames, res.outL.length - 2048);
    const steadyR = res.outR.subarray(skipFrames, res.outR.length - 2048);
    const statsL = measureBuffer(steadyL);
    const statsR = measureBuffer(steadyR);
    const fftL = topSpectralPeaksHz(steadyL, SAMPLE_RATE, 16384, 1)[0]?.hz ?? 0;
    const zcL = estimateZeroCrossingHz(steadyL, SAMPLE_RATE);
    const fftR = topSpectralPeaksHz(steadyR, SAMPLE_RATE, 16384, 1)[0]?.hz ?? 0;

    const expectedL = 440 * Math.pow(2, 7 / 12); // 659.255 Hz
    const expectedR = 660 * Math.pow(2, 7 / 12); // 988.883 Hz
    const ok =
      statsL.bad === 0 &&
      statsR.bad === 0 &&
      statsL.rms > 0.15 &&
      statsR.rms > 0.15 &&
      Math.abs(fftL - expectedL) < 3.0 &&
      Math.abs(zcL - expectedL) < 5.0 &&
      Math.abs(fftR - expectedR) < 4.0 &&
      res.realtimeFactor > 5.0;

    console.log(
      `[1.0x / +7st Stereo] ok=${ok} fftL=${fftL.toFixed(2)}Hz zcL=${zcL.toFixed(2)}Hz (exp ${expectedL.toFixed(2)}Hz) ` +
        `fftR=${fftR.toFixed(2)}Hz (exp ${expectedR.toFixed(2)}Hz) rmsL=${statsL.rms.toFixed(4)} rmsR=${statsR.rms.toFixed(4)} ` +
        `bad=${statsL.bad + statsR.bad} speed=${res.realtimeFactor.toFixed(1)}x RT (${res.elapsedMs.toFixed(1)}ms)`
    );
    if (!ok) failures++;
  }

  // Test 2: Polyphonic 440 Hz + 660 Hz dyad mixed in both channels at 1.0x / +7 semitones
  {
    const res = runStreamingScenario(Module, handle, {
      inFramesTotal: SAMPLE_RATE * 1.2,
      stretchRatio: 1.0,
      semitones: 7.0,
      tonalityLimitHz: 8000.0,
      genSampleL: (n) =>
        0.35 * Math.sin((2 * Math.PI * 440 * n) / SAMPLE_RATE) +
        0.35 * Math.sin((2 * Math.PI * 660 * n) / SAMPLE_RATE),
      genSampleR: (n) =>
        0.35 * Math.sin((2 * Math.PI * 440 * n) / SAMPLE_RATE + 0.3) +
        0.35 * Math.sin((2 * Math.PI * 660 * n) / SAMPLE_RATE + 0.6),
    });

    const steadyL = res.outL.subarray(skipFrames, res.outL.length - 2048);
    const statsL = measureBuffer(steadyL);
    const peaks = topSpectralPeaksHz(steadyL, SAMPLE_RATE, 16384, 4)
      .map((p) => p.hz)
      .sort((a, b) => a - b);
    const has659 = peaks.some((hz) => Math.abs(hz - 659.255) < 4.0);
    const has989 = peaks.some((hz) => Math.abs(hz - 988.883) < 5.0);
    const ok = statsL.bad === 0 && statsL.rms > 0.2 && has659 && has989;

    console.log(
      `[1.0x / +7st PolyDyad] ok=${ok} peaks=[${peaks.map((h) => h.toFixed(2)).join(", ")}]Hz ` +
        `rms=${statsL.rms.toFixed(4)} speed=${res.realtimeFactor.toFixed(1)}x RT`
    );
    if (!ok) failures++;
  }

  // Test 3: 1.5x time-stretch / 0st pitch shift (440 Hz L + 660 Hz R stays 440 Hz & 660 Hz over 1.5x length)
  {
    const inFrames = SAMPLE_RATE * 1.0;
    const res = runStreamingScenario(Module, handle, {
      inFramesTotal: inFrames,
      stretchRatio: 1.5,
      semitones: 0.0,
      tonalityLimitHz: 0.0,
      genSampleL: (n) => 0.5 * Math.sin((2 * Math.PI * 440 * n) / SAMPLE_RATE),
      genSampleR: (n) => 0.5 * Math.sin((2 * Math.PI * 660 * n) / SAMPLE_RATE),
    });

    const steadyL = res.outL.subarray(skipFrames, res.outL.length - 2048);
    const steadyR = res.outR.subarray(skipFrames, res.outR.length - 2048);
    const statsL = measureBuffer(steadyL);
    const statsR = measureBuffer(steadyR);
    const fftL = topSpectralPeaksHz(steadyL, SAMPLE_RATE, 16384, 1)[0]?.hz ?? 0;
    const fftR = topSpectralPeaksHz(steadyR, SAMPLE_RATE, 16384, 1)[0]?.hz ?? 0;

    const ok =
      res.outL.length === Math.round(inFrames * 1.5) &&
      statsL.bad === 0 &&
      statsR.bad === 0 &&
      statsL.rms > 0.15 &&
      statsR.rms > 0.15 &&
      Math.abs(fftL - 440.0) < 3.0 &&
      Math.abs(fftR - 660.0) < 3.0 &&
      res.realtimeFactor > 5.0;

    console.log(
      `[1.5x / 0st TimeStretch] ok=${ok} outFrames=${res.outL.length} fftL=${fftL.toFixed(2)}Hz (exp 440.00Hz) ` +
        `fftR=${fftR.toFixed(2)}Hz (exp 660.00Hz) rmsL=${statsL.rms.toFixed(4)} rmsR=${statsR.rms.toFixed(4)} ` +
        `bad=${statsL.bad + statsR.bad} speed=${res.realtimeFactor.toFixed(1)}x RT (${res.elapsedMs.toFixed(1)}ms)`
    );
    if (!ok) failures++;
  }

  Module._wasm_stretch_destroy(handle);

  if (failures > 0) {
    console.error(`\nSmoke test FAILED with ${failures} error(s).`);
    process.exit(1);
  }
  console.log("\nAll Signalsmith Stretch Wasm smoke tests PASSED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
