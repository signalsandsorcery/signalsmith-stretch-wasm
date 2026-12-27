// Signalsmith Stretch Headless WebAssembly engine: AudioWorklet registration (MIT)
//
// Load with audioWorklet.addModule() before the host's processor module to expose
// the Emscripten factory on globalThis.webStretch["signalsmith-stretch-wasm"].
import createSignalsmithStretch from "./signalsmith_stretch.mjs";

if (typeof globalThis.performance === "undefined" || typeof globalThis.performance?.now !== "function") {
  const start = Date.now();
  Object.defineProperty(globalThis, "performance", {
    value: { now: () => Date.now() - start, timeOrigin: start },
    configurable: true,
    writable: true,
  });
}
if (typeof globalThis.crypto?.getRandomValues !== "function") {
  Object.defineProperty(globalThis, "crypto", {
    value: {
      getRandomValues(view) {
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        for (let i = 0; i < bytes.length; i++) bytes[i] = (Math.random() * 256) | 0;
        return view;
      },
    },
    configurable: true,
    writable: true,
  });
}

const registry = (globalThis.webStretch ??= {});
registry["signalsmith-stretch-wasm"] = {
  abi: 0x46575301,
  kind: "emscripten",
  license: "MIT",
  create: createSignalsmithStretch,
};
