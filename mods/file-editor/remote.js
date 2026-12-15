// Remote writes are disabled until an atomic expected-content implementation is available.
export async function write() {
  throw new Error("Remote files are read-only in this safety-patched installation");
}
