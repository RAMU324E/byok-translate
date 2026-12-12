/**
 * Process-wide serialized queue for ONNX Runtime Web (Emscripten Asyncify / WebGPU)
 * calls so detector and upscaler sessions never overlap inside the shared runtime.
 */

let ortChain: Promise<unknown> = Promise.resolve();

export function runOrtSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = ortChain.then(fn, fn);
  ortChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}
