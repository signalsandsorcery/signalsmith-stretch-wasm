# Source & License Information

- **Repository:** `https://github.com/signalsandsorcery/signalsmith-stretch-wasm`
- **Upstream:** [Signalsmith-Audio/signalsmith-stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch) & [Signalsmith-Audio/linear](https://github.com/Signalsmith-Audio/linear) (`v0.6.6`)
- **License:** MIT (`LICENSE.txt`)

## Rebuilding the WebAssembly Module

```bash
source /path/to/emsdk/emsdk_env.sh
./scripts/build-wasm.sh
node scripts/smoke-test-wasm.mjs
```

Outputs in `build-wasm/`:
- `signalsmith_stretch.wasm` (SIMD128 `-O3` WebAssembly binary)
- `signalsmith_stretch.mjs` (ES6 module factory `createSignalsmithStretch`)
- `signalsmith_stretch.worklet.mjs` (AudioWorklet global registry shim)

## Exported Stereo C ABI

| Function | Signature | Description |
|---|---|---|
| `wasm_stretch_create` | `(float sample_rate, int32_t preset_cheaper) -> int32_t` | Creates a stereo stretcher instance (`0` = default preset, non-zero = cheaper preset). |
| `wasm_stretch_destroy` | `(int32_t handle)` | Destroys the stretcher instance. |
| `wasm_stretch_reset` | `(int32_t handle)` | Clears internal STFT and phase buffers. |
| `wasm_stretch_set_transpose_semitones` | `(int32_t handle, float semitones, float tonality_limit_hz)` | Sets pitch shift in semitones and optional tonality limit in Hz (`0` = full range). |
| `wasm_stretch_input_latency` | `(int32_t handle) -> int32_t` | Analysis input latency in frames. |
| `wasm_stretch_output_latency` | `(int32_t handle) -> int32_t` | Synthesis output latency in frames. |
| `wasm_stretch_process` | `(int32_t handle, const float* in_l, const float* in_r, int32_t in_samples, float* out_l, float* out_r, int32_t out_samples)` | Processes `in_samples` stereo input frames into `out_samples` stereo output frames. |
| `wasm_stretch_source_info` | `() -> const char*` | License, repository URL, and source commit identifier. |
