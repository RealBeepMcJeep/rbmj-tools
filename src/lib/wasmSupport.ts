export function isWebAssemblyAvailable(): boolean {
  try {
    return (
      typeof globalThis.WebAssembly === 'object' &&
      globalThis.WebAssembly !== null &&
      typeof globalThis.WebAssembly.instantiate === 'function' &&
      typeof globalThis.WebAssembly.Module === 'function'
    );
  } catch {
    return false;
  }
}
