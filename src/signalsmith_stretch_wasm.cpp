/*
 * Signalsmith Stretch Headless WebAssembly C ABI Wrapper
 * Derived from Signalsmith Stretch (https://github.com/Signalsmith-Audio/signalsmith-stretch)
 *
 * Released under the MIT License. See LICENSE.txt in the repository root.
 */

#include <cerrno>
#include <cstdint>
#include <memory>
#include <vector>

#include "signalsmith-stretch/signalsmith-stretch.h"

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define WASM_EXPORT EMSCRIPTEN_KEEPALIVE

// AudioWorkletGlobalScope may not support getentropy() via WASI; provide a lightweight
// fallback solely for seeding SignalsmithStretch's internal spectral phase PRNG.
// clang-format off
EM_JS(void, stretch_wasm_fill_random, (unsigned char *buf, int len), {
    const view = HEAPU8.subarray(buf, buf + len);
    const c = globalThis.crypto;
    if (c && typeof c.getRandomValues === "function") {
        try { c.getRandomValues(view); return; } catch (e) {}
    }
    for (let i = 0; i < len; i++) view[i] = (Math.random() * 256) | 0;
});
// clang-format on

extern "C" int getentropy(void *buffer, size_t length)
{
    if (length > 256)
    {
        errno = EIO;
        return -1;
    }
    stretch_wasm_fill_random(static_cast<unsigned char *>(buffer), static_cast<int>(length));
    return 0;
}
#else
#define WASM_EXPORT
#endif

namespace
{

struct WasmStretchInstance
{
    float sampleRate{48000.0f};
    signalsmith::stretch::SignalsmithStretch<float> stretch{0x53545245L};
};

std::vector<std::unique_ptr<WasmStretchInstance>> g_instances;

WasmStretchInstance *getInstance(int32_t handle)
{
    if (handle <= 0 || static_cast<size_t>(handle) > g_instances.size())
    {
        return nullptr;
    }
    return g_instances[static_cast<size_t>(handle - 1)].get();
}

} // namespace

extern "C"
{

    WASM_EXPORT int32_t wasm_stretch_create(float sample_rate, int32_t preset_cheaper)
    {
        if (!(sample_rate > 0.0f))
        {
            sample_rate = 48000.0f;
        }

        try
        {
            auto inst = std::make_unique<WasmStretchInstance>();
            inst->sampleRate = sample_rate;
            if (preset_cheaper != 0)
            {
                inst->stretch.presetCheaper(2, sample_rate);
            }
            else
            {
                inst->stretch.presetDefault(2, sample_rate);
            }

            for (size_t i = 0; i < g_instances.size(); ++i)
            {
                if (!g_instances[i])
                {
                    g_instances[i] = std::move(inst);
                    return static_cast<int32_t>(i + 1);
                }
            }
            g_instances.push_back(std::move(inst));
            return static_cast<int32_t>(g_instances.size());
        }
        catch (...)
        {
            return 0;
        }
    }

    WASM_EXPORT void wasm_stretch_destroy(int32_t handle)
    {
        if (handle <= 0 || static_cast<size_t>(handle) > g_instances.size())
        {
            return;
        }
        g_instances[static_cast<size_t>(handle - 1)].reset();
    }

    WASM_EXPORT void wasm_stretch_reset(int32_t handle)
    {
        WasmStretchInstance *inst = getInstance(handle);
        if (!inst)
        {
            return;
        }
        inst->stretch.reset();
    }

    WASM_EXPORT void wasm_stretch_set_transpose_semitones(int32_t handle, float semitones,
                                                          float tonality_limit_hz)
    {
        WasmStretchInstance *inst = getInstance(handle);
        if (!inst)
        {
            return;
        }
        const float normalizedLimit =
            (tonality_limit_hz > 0.0f && inst->sampleRate > 0.0f)
                ? (tonality_limit_hz / inst->sampleRate)
                : 0.0f;
        inst->stretch.setTransposeSemitones(semitones, normalizedLimit);
    }

    WASM_EXPORT int32_t wasm_stretch_input_latency(int32_t handle)
    {
        WasmStretchInstance *inst = getInstance(handle);
        if (!inst)
        {
            return 0;
        }
        return static_cast<int32_t>(inst->stretch.inputLatency());
    }

    WASM_EXPORT int32_t wasm_stretch_output_latency(int32_t handle)
    {
        WasmStretchInstance *inst = getInstance(handle);
        if (!inst)
        {
            return 0;
        }
        return static_cast<int32_t>(inst->stretch.outputLatency());
    }

    WASM_EXPORT void wasm_stretch_process(int32_t handle, const float *in_l, const float *in_r,
                                          int32_t in_samples, float *out_l, float *out_r,
                                          int32_t out_samples)
    {
        WasmStretchInstance *inst = getInstance(handle);
        if (!inst || in_samples < 0 || out_samples < 0)
        {
            return;
        }
        if (in_samples > 0 && (!in_l || !in_r))
        {
            return;
        }
        if (out_samples > 0 && (!out_l || !out_r))
        {
            return;
        }

        float dummy_in = 0.0f;
        float dummy_out = 0.0f;
        const float *inputs[2] = {in_l ? in_l : &dummy_in, in_r ? in_r : &dummy_in};
        float *outputs[2] = {out_l ? out_l : &dummy_out, out_r ? out_r : &dummy_out};

        inst->stretch.process(inputs, static_cast<int>(in_samples), outputs,
                              static_cast<int>(out_samples));
    }

    WASM_EXPORT const char *wasm_stretch_source_info()
    {
#ifndef SIGNALSMITH_WASM_SOURCE_COMMIT
#define SIGNALSMITH_WASM_SOURCE_COMMIT "unknown"
#endif
#ifndef SIGNALSMITH_WASM_SOURCE_URL
#define SIGNALSMITH_WASM_SOURCE_URL "https://github.com/signalsandsorcery/signalsmith-stretch-wasm"
#endif
        return "MIT " SIGNALSMITH_WASM_SOURCE_URL " " SIGNALSMITH_WASM_SOURCE_COMMIT;
    }

} // extern "C"
