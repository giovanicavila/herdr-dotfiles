import { isSensitive } from "./paths.js";

export const MAX_TEXT = 400000;
export const MAX_DOCUMENTS = 12;

export function decode(raw) {
  if (typeof raw !== "string") throw new Error("The file does not exist");
  if (raw.length > MAX_TEXT) throw new Error("This file exceeds the 400,000 character editor limit");
  if (raw.includes("\0")) throw new Error("Binary files cannot be opened as source code");
  const bom = raw.startsWith("\ufeff"), body = bom ? raw.slice(1) : raw;
  const crlf = (body.match(/\r\n/g) || []).length;
  const lf = (body.match(/\n/g) || []).length;
  const bareCR = /\r(?!\n)/.test(body);
  return { text: body.replace(/\r\n/g, "\n"), bom, eol: crlf ? "\r\n" : "\n", readonly: bareCR || (crlf > 0 && crlf !== lf), eolLabel: bareCR || (crlf > 0 && crlf !== lf) ? "Mixed/CR (read-only)" : crlf ? "CRLF" : "LF" };
}

export function createDocument(path, root, on, raw) {
  if (isSensitive(path)) throw new Error("Sensitive files are excluded from Code Studio");
  const meta = decode(raw);
  return { path, root, on, base: raw, baseText: meta.text, text: meta.text, ...meta,
    readonly: Boolean(on) || meta.readonly, revision: 0, ioVersion: 0,
    saving: false, conflict: false, disk: undefined, error: null };
}

export const dirty = doc => doc.text !== doc.baseText;
export const encode = (doc, text = doc.text) => (doc.bom ? "\ufeff" : "") + text.replace(/\r\n/g, "\n").replace(/\n/g, doc.eol);

export function edit(doc, text) {
  if (doc.text === text) return;
  doc.text = text;
  doc.revision++;
}

function adopt(doc, raw) {
  const meta = decode(raw);
  Object.assign(doc, meta, { base: raw, baseText: meta.text, text: meta.text,
    readonly: Boolean(doc.on) || meta.readonly, conflict: false, disk: undefined, error: null });
  doc.revision++;
  doc.ioVersion++;
}

export async function inspectExternal(doc, io) {
  if (doc.saving) return "busy";
  const version = doc.ioVersion;
  const raw = await io.read(doc.path, doc.on);
  if (version !== doc.ioVersion || doc.saving) return "stale";
  doc.error = null;
  if (raw === doc.base) { doc.conflict = false; doc.disk = undefined; return "unchanged"; }
  if (!dirty(doc) && raw !== null) {
    // If the new content cannot safely be opened, retain the previous document.
    const meta = decode(raw);
    if (meta.readonly !== (decode(doc.base).readonly)) {
      doc.conflict = true; doc.disk = raw; return "conflict";
    }
    adopt(doc, raw);
    return "reloaded";
  }
  doc.conflict = true;
  doc.disk = raw;
  return "conflict";
}

export async function save(doc, io) {
  if (doc.readonly) throw new Error("This document is read-only");
  if (doc.saving) return false;
  if (doc.conflict) throw new Error("Resolve the external change before saving");
  if (!dirty(doc)) return true;
  const text = doc.text, raw = encode(doc, text), expected = doc.base;
  if (text.length > MAX_TEXT) throw new Error("This file exceeds the editor size limit");
  doc.saving = true;
  doc.ioVersion++;
  try {
    await io.write(doc.path, raw, expected);
    doc.base = raw;
    doc.baseText = text;
    doc.error = null;
    return true;
  } catch (error) {
    try {
      const disk = await io.read(doc.path, doc.on);
      if (disk !== expected) { doc.conflict = true; doc.disk = disk; }
    } catch { /* Keep the original write failure when the follow-up read fails. */ }
    doc.error = doc.conflict ? "The file changed on disk. Your edits have been preserved." : "Save failed. Your edits have been preserved.";
    throw new Error(doc.error, { cause: error });
  } finally {
    doc.saving = false;
    doc.ioVersion++;
  }
}

export function reload(doc, raw) {
  if (doc.saving) throw new Error("Wait for the save to finish");
  adopt(doc, raw);
}

export function rebase(doc) {
  if (!doc.conflict || doc.disk === undefined) throw new Error("No external change to resolve");
  if (doc.disk === null) throw new Error("The file was deleted. Preserve your edits in another file.");
  const meta = decode(doc.disk);
  if (meta.readonly) throw new Error("The disk version uses unsupported line endings");
  doc.base = doc.disk;
  doc.baseText = meta.text;
  doc.eol = meta.eol; doc.eolLabel = meta.eolLabel; doc.bom = meta.bom;
  doc.conflict = false; doc.disk = undefined;
  doc.error = null;
  doc.ioVersion++;
}

export function recovery(doc) {
  return { version: 1, path: doc.path, root: doc.root, on: doc.on, base: doc.base, text: doc.text };
}

export function restore(record) {
  // A large paste can exceed the open/save limit. Never discard that recovery text.
  if (record?.version !== 1 || typeof record.text !== "string") throw new Error("Invalid recovery draft");
  const doc = createDocument(record.path, record.root, record.on, record.base);
  edit(doc, record.text);
  return doc;
}

export function findRange(text, query, offset = 0, backwards = false) {
  if (!query) return null;
  const haystack = text.toLowerCase(), needle = query.toLowerCase();
  const index = backwards
    ? (offset <= 0 || haystack.lastIndexOf(needle, offset - 1) < 0 ? haystack.lastIndexOf(needle) : haystack.lastIndexOf(needle, offset - 1))
    : (haystack.indexOf(needle, offset) < 0 ? haystack.indexOf(needle) : haystack.indexOf(needle, offset));
  return index < 0 ? null : { start: index, end: index + query.length };
}

export function position(text, offset) {
  const before = text.slice(0, offset), lines = before.split("\n");
  return { line: lines.length, column: [...lines[lines.length - 1]].length + 1 };
}
