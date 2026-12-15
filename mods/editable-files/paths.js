export const DEFAULT_EXCLUDES = [
  ".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", "target",
  ".next", ".nuxt", ".cache", ".turbo", "coverage", ".artifacts",
];

export function normalize(path) {
  const value = String(path).replace(/\\/g, "/");
  return value.length > 1 ? value.replace(/\/+$/, "") : value;
}

export function pathKey(path) {
  const value = normalize(path);
  return /^[a-z]:/i.test(value) || value.startsWith("//") ? value.toLowerCase() : value;
}

export function contains(root, path) {
  const base = pathKey(root), candidate = pathKey(path);
  if (normalize(path).split("/").some(part => part === "." || part === "..")) return false;
  return candidate === base || candidate.startsWith(base.endsWith("/") ? base : base + "/");
}

export function join(root, relative) {
  if (!relative) return normalize(root);
  if (/^(?:[/\\]|[a-z]:)/i.test(relative) || /[\x00-\x1f]/.test(relative)) throw new Error("Invalid relative path");
  const path = normalize(root) + (normalize(root).endsWith("/") ? "" : "/") + relative;
  if (!contains(root, path)) throw new Error("The file is outside the project");
  return path;
}

export function relative(root, path) {
  if (!contains(root, path)) throw new Error("The file is outside the project");
  return normalize(path).slice(normalize(root).length).replace(/^\//, "");
}

export const basename = path => normalize(path).split("/").pop() || path;
export function dirname(path) {
  const value = normalize(path), index = value.lastIndexOf("/"), parent = index < 0 ? "" : value.slice(0, index);
  return /^[a-z]:$/i.test(parent) ? parent + "/" : parent || "/";
}

export function isSensitive(path) {
  return normalize(path).split("/").some(name =>
    /^(?:\.env(?:\..*)?|\.aws|\.ssh|credentials(?:\..*)?|secrets?(?:\..*)?|keys\.json)$/i.test(name)
    || /\.(?:pem|pfx|p12|key|keystore)$/i.test(name)
    || /^(?:id_rsa|id_ed25519|service[-_]?account.*\.json)$/i.test(name));
}

export function excluded(path, extra = []) {
  const names = new Set([...DEFAULT_EXCLUDES, ...extra].map(name => name.toLowerCase()));
  return isSensitive(path) || normalize(path).split("/").some(name => names.has(name.toLowerCase()));
}

export function language(path) {
  const name = basename(path).toLowerCase(), ext = name.includes(".") ? name.split(".").pop() : name;
  const map = { ts: "js", tsx: "js", jsx: "js", mjs: "js", cjs: "js", mts: "js", cts: "js", jsonc: "json", toml: "yaml", vue: "html", svelte: "html", md: "markdown", py: "python", rs: "rust", sh: "bash", ps1: "powershell", yml: "yaml", h: "c", hpp: "cpp", cs: "csharp", dockerfile: "dockerfile" };
  return map[ext] || ext || "text";
}

export function projectLocation(model) {
  const space = model.spaces.find(item => item.active);
  if (!space) return null;
  const focus = model.focused;
  const pane = model.panes.find(item => item.pane === focus?.pane && item.tab === focus?.tab);
  const folder = pane?.cwd || (focus?.space === space.id ? focus.cwd : null) || space.folder;
  if (!folder) return null;
  return { root: normalize(folder), on: space.machine ?? null, space: space.id, key: JSON.stringify([space.id, space.machine ?? null, normalize(folder)]) };
}
