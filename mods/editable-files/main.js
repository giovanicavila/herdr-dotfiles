// Editable specialization of Herdr's supported Files clone. See NOTICE.
import Files from "./native-files.js";
import { EditorState, Button, h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { checking, nextCommand, readTextFile, writeTextFile, theme, window } from "herdr";
import { MAX_DOCUMENTS, MAX_TEXT, createDocument, dirty, edit, inspectExternal, save, reload, recovery, restore } from "./documents.js";
import { contains, isSensitive, join, normalize, pathKey, relative } from "./paths.js";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const documentKey = (path, on) => JSON.stringify([on ?? null, pathKey(path)]);

export default class EditableFiles extends Files {
  init(props, cx) {
    this.documents = new Map(); this.activeDocument = null; this.visit = null;
    this.navigation = null; this.reloadConfirmation = null; this.openSequence = 0;
    this.message = ""; this.checkingDisk = false; this.handle = cx.focus_handle();
    this.io = { read: (path, on) => readTextFile(path, { on }), write: writeTextFile };
    this.resumeVisits = new Set();
    if (checking()) {
      this.saved = new Map(); this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
      return;
    }
    this.restoreDrafts();
    super.init(props, cx);
    cx.timer.every(2000, cx => this.checkDocuments(cx));
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "save") this.saveCurrent(cx);
        if (command === "focus") (this.code || this.handle).focus();
      }
    });
  }

  refresh(cx) {
    if (checking()) return;
    super.refresh(cx);
    const context = this.context;
    if (!context || this.resumeVisits.has(context.key)) return;
    this.resumeVisits.add(context.key);
    const draft = this.currentDraft();
    if (draft && !this.file && !this.opening) this.open(relative(draft.root, draft.path), context, cx);
  }

  makeState(doc) {
    const t = theme(), ext = doc.path.includes(".") ? doc.path.split(".").pop() : "txt";
    const state = EditorState.new({ language: LANG[ext] ?? ext, readonly: doc.readonly,
      value: doc.text, line_numbers: true,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
    state.on("change", (_event, cx) => {
      edit(doc, state.value()); this.persistDrafts(); cx.notify();
    });
    return state;
  }

  persistDrafts() {
    if (checking() || this.recoveryBlocked) return;
    try {
      const records = [...this.documents.values()].filter(dirty).map(recovery);
      if (records.length) localStorage.setItem("editable-files.recovery.v1", JSON.stringify(records));
      else localStorage.removeItem("editable-files.recovery.v1");
      this.recoveryError = null;
    } catch { this.recoveryError = "Draft recovery is unavailable. Save your work before closing Herdr."; }
  }

  restoreDrafts() {
    try {
      const records = JSON.parse(localStorage.getItem("editable-files.recovery.v1") || "[]");
      if (!Array.isArray(records) || records.length > MAX_DOCUMENTS) throw new Error("Invalid recovery data");
      for (const record of records) {
        if (typeof record.root !== "string" || typeof record.path !== "string" || !contains(record.root, record.path)) throw new Error("Invalid recovery path");
        const doc = restore(record); doc.state = this.makeState(doc);
        this.documents.set(documentKey(doc.path, doc.on), doc);
      }
    } catch { this.recoveryBlocked = true; this.recoveryError = "Recovery data could not be loaded and has been preserved."; }
  }

  currentDraft() {
    return [...this.documents.values()].find(doc => dirty(doc) && pathKey(doc.root) === pathKey(this.context?.cwd || "") && doc.on === (this.context?.on ?? null));
  }

  detach() {
    if (this.code && this.code !== this.activeDocument?.state) this.code.release();
    this.activeDocument = null; this.code = null; this.file = null;
    this.opening = false; this.navigation = null; this.reloadConfirmation = null;
    this.openSequence++;
  }

  show(path, cx) {
    const changedProject = this.activeDocument && this.visit !== this.context?.key;
    if (changedProject) this.detach(); // The retained document and dirty draft stay in the cache.
    if (!changedProject && this.activeDocument && dirty(this.activeDocument) && path !== this.file) {
      this.navigation = { path, context: this.context, document: this.activeDocument };
      return;
    }
    if (!path) { this.detach(); return; }
    if (cx && this.context) this.open(path, this.context, cx);
  }

  makeRoom() {
    if (this.documents.size < MAX_DOCUMENTS) return true;
    for (const [key, doc] of this.documents) {
      if (doc !== this.activeDocument && !dirty(doc) && !doc.saving) {
        doc.state.release(); this.documents.delete(key); return true;
      }
    }
    return false;
  }

  open(path, context, cx) {
    let absolute;
    try {
      absolute = join(context.cwd, path);
      if (isSensitive(absolute)) throw new Error("Sensitive files cannot be opened in Editable Files");
    } catch (error) { this.message = error.message; cx.notify(); return; }
    const sequence = ++this.openSequence;
    this.opening = true; this.message = "";
    cx.spawn(async cx => {
      try {
        let doc = this.documents.get(documentKey(absolute, context.on));
        if (!doc) {
          if (!this.makeRoom()) throw new Error("Save or discard an existing draft before opening another file (12 file limit)");
          const raw = await this.io.read(absolute, context.on ?? null);
          if (sequence !== this.openSequence || !this.current(context)) return;
          if (typeof raw === "string" && raw.length > MAX_TEXT) {
            this.detach(); this.visit = context.key;
            super.show(path, cx); // Keep Herdr's original truncated read-only preview; never save it.
            this.message = "Large file: native read-only preview. Saving is disabled.";
            return;
          }
          doc = createDocument(absolute, normalize(context.cwd), context.on ?? null, raw);
          doc.state = this.makeState(doc); this.documents.set(documentKey(absolute, context.on), doc);
        }
        if (sequence !== this.openSequence || !this.current(context)) return;
        if (this.code && this.code !== this.activeDocument?.state && this.code !== doc.state) this.code.release();
        this.activeDocument = doc; this.code = doc.state; this.file = path;
        this.visit = context.key; this.fileError = null; this.navigation = null;
        doc.state.focus();
      } catch (error) {
        if (sequence === this.openSequence && this.current(context)) this.message = error.message;
      } finally {
        if (sequence === this.openSequence) this.opening = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  saveCurrent(cx) {
    const doc = this.activeDocument;
    if (!doc || doc.saving || doc.queuedSave) return;
    edit(doc, doc.state.value()); doc.queuedSave = true;
    cx.spawn(async cx => {
      try { await save(doc, this.io); this.message = dirty(doc) ? "Snapshot saved; newer edits remain unsaved." : "Saved."; }
      catch (error) { this.message = error.message; }
      finally { doc.queuedSave = false; this.persistDrafts(); cx.notify(); }
    });
    cx.notify();
  }

  resolveNavigation(action, cx) {
    const request = this.navigation;
    if (!request) return;
    const doc = request.document;
    if (action === "cancel") { this.navigation = null; doc.state.focus(); cx.notify(); return; }
    if (doc.saving || doc.queuedSave) return;
    this.navigation = null;
    doc.queuedSave = true;
    cx.spawn(async cx => {
      try {
        if (action === "save") {
          await save(doc, this.io);
          if (dirty(doc)) { this.message = "New edits remain unsaved. Navigation was cancelled."; return; }
        } else if (action === "discard") {
          edit(doc, doc.baseText); doc.state.set_value(doc.text);
        } else return;
        if (this.current(request.context) && this.activeDocument === doc) {
          if (request.path) this.open(request.path, request.context, cx);
          else this.detach();
        }
      } catch (error) { this.message = error.message; }
      finally { doc.queuedSave = false; this.persistDrafts(); cx.notify(); }
    });
  }

  checkDocuments(cx) {
    if (this.checkingDisk || window()?.visible === false || window()?.active === false) return;
    this.checkingDisk = true;
    cx.spawn(async cx => {
      try {
        for (const doc of this.documents.values()) {
          try {
            const result = await inspectExternal(doc, this.io);
            if (this.documents.get(documentKey(doc.path, doc.on)) !== doc) continue;
            if (result === "reloaded") doc.state.set_value(doc.text);
          } catch { doc.error = "The disk version could not be checked. Local text is preserved."; }
        }
        this.persistDrafts();
      } finally { this.checkingDisk = false; cx.notify(); }
    });
  }

  confirmReload(cx) {
    const doc = this.reloadConfirmation;
    if (!doc || doc.saving || doc.queuedSave) return;
    const revision = doc.revision;
    this.reloadConfirmation = null;
    cx.spawn(async cx => {
      try {
        const raw = await this.io.read(doc.path, doc.on);
        if (this.documents.get(documentKey(doc.path, doc.on)) !== doc) return;
        if (doc.revision !== revision) throw new Error("The document changed while reloading. Reload again to confirm.");
        reload(doc, raw);
        const previous = doc.state; doc.state = this.makeState(doc);
        if (this.activeDocument === doc) this.code = doc.state;
        previous.release(); this.message = "Reloaded the disk version.";
      } catch (error) { this.message = error.message; }
      finally { this.persistDrafts(); cx.notify(); }
    });
  }

  close() {
    this.context?.watch?.pending?.cancel(); this.persistDrafts();
  }

  render(cx) {
    const result = super.render(cx), t = theme(), doc = this.activeDocument;
    const action = (id, label, handler, enabled = true) => Button.new(id).h(24).px(6).text_size(11)
      .text_color(enabled ? t.foreground : t.dim).disabled(!enabled).hover(style => style.bg(t.hover))
      .on_click((_event, cx) => handler(cx)).child(label);
    result.track_focus(this.handle).on_key_down((event, cx) => {
      if (event.keystroke === "ctrl-s" || event.keystroke === "cmd-s") { cx.stop_propagation(); this.saveCurrent(cx); }
    });
    if (doc || [...this.documents.values()].some(dirty)) result.child(h_flex().h(28).flex_none().px(10).gap(6).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().text_size(11).text_color(t.muted).child(doc ? `${dirty(doc) ? "* Unsaved" : "Saved"} | UTF-8${doc.bom ? " BOM" : ""} | ${doc.eolLabel}${doc.readonly ? " | Read-only" : ""}` : "Unsaved drafts retained. Return to their project to continue."))
      .when(Boolean(doc), element => element.child(action("editable-save", doc?.saving ? "Saving..." : "Save", cx => this.saveCurrent(cx), Boolean(doc && !doc.readonly && !doc.saving && !doc.conflict))))
      .when(!doc && Boolean(this.currentDraft()), element => element.child(action("editable-resume", "Resume draft", cx => this.show(relative(this.currentDraft().root, this.currentDraft().path), cx)))));
    if (this.navigation) result.child(v_flex().flex_none().p(8).gap(4).bg(t.raised)
      .child(div().text_size(12).child("Save local changes before leaving this file?"))
      .child(h_flex().gap(4)
        .child(action("editable-nav-save", "Save and continue", cx => this.resolveNavigation("save", cx), !this.navigation.document.conflict && !this.navigation.document.readonly))
        .child(action("editable-nav-discard", "Discard and continue", cx => this.resolveNavigation("discard", cx)))
        .child(action("editable-nav-cancel", "Keep editing", cx => this.resolveNavigation("cancel", cx)))));
    if (doc?.conflict) result.child(h_flex().flex_none().p(8).gap(6).items_center().bg(t.raised)
      .child(div().flex_1().text_size(12).text_color(t.ansi3).child(doc.disk === null ? "The file was deleted externally. Your text is preserved." : "External changes detected. Saving is blocked; your text is preserved."))
      .child(action("editable-reload", "Reload disk...", cx => { this.reloadConfirmation = doc; cx.notify(); })));
    if (this.reloadConfirmation) result.child(h_flex().flex_none().p(8).gap(6).items_center().bg(t.raised)
      .child(div().flex_1().text_size(12).child("Discard local edits and reload the current disk version?"))
      .child(action("editable-reload-confirm", "Reload", cx => this.confirmReload(cx)))
      .child(action("editable-reload-cancel", "Cancel", cx => { this.reloadConfirmation = null; cx.notify(); })));
    const note = this.recoveryError || doc?.error || this.message;
    if (note) result.child(div().flex_none().px(10).py(5).text_size(11).text_color(t.muted).child(note));
    return result;
  }
}
