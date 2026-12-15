import { View } from "gpui-kit";
import { EditorState, InputState } from "gpui-base";
import * as herdr from "herdr";
import { createFilesystem } from "./filesystem.js";
import { createGit } from "./git.js";
import { Explorer } from "./explorer.js";
import { MAX_DOCUMENTS, MAX_TEXT, createDocument, dirty, edit, inspectExternal, save, reload, rebase, recovery, restore, findRange, position } from "./documents.js";
import { DEFAULT_EXCLUDES, contains, excluded, join, language, normalize, projectLocation, relative } from "./paths.js";
import { agentTask, agentTab } from "./agents.js";
import { renderStudio } from "./ui.js";

export default class CodeStudio extends View {
  init(props, cx) {
    this.options = {
      fontSize: Math.max(10, Math.min(24, Number(props?.fontSize) || 14)),
      excludedDirectories: (Array.isArray(props?.excludedDirectories) ? props.excludedDirectories : []).filter(item => typeof item === "string" && /^[\w.-]+$/.test(item)),
      pollInterval: Math.max(2000, Math.min(60000, Number(props?.pollInterval) || 5000)),
    };
    this.documents = []; this.active = null; this.project = null; this.explorer = null;
    this.notice = ""; this.confirmation = null; this.comparison = null; this.comparisonKind = null;
    this.gitStatus = { branch: "", files: [], marks: new Map() };
    this.loading = new Set(); this.refreshing = false; this.externalBusy = false;
    this.findVisible = false; this.searchResults = null; this.searching = false; this.wrap = false;
    this.handle = cx.focus_handle(); this.cursor = { line: 1, column: 1 };
    this.git = createGit(herdr.exec);
    this.fs = createFilesystem({ ...herdr, join, platform: () => herdr.window()?.platform }, this.git);
    this.empty = this.makeEditor("// Herdr Code Studio\n// Open a file from the explorer to start editing.\n// Ctrl+S saves with an exact disk-content check.\n", "js", true);
    this.searchInput = InputState.new({ placeholder: "Find files (Enter to search)" });
    this.findInput = InputState.new({ placeholder: "Find in current file" });
    this.searchInput.on("change", (_event, cx) => {
      this.explorer?.cancelSearch(); this.searching = false; this.searchResults = null; cx.notify();
    });
    this.searchInput.on("submit", (_event, cx) => this.search(cx));
    this.findInput.on("submit", (event, cx) => this.find(cx, Boolean(event.shift)));
    if (herdr.checking()) return;
    this.restoreDrafts();
    this.syncProject(cx);
    this.nextPoll = Date.now(); this.nextTreePoll = Date.now() + 15000;
    cx.timer.every(500, cx => this.tick(cx));
    cx.spawn(async cx => {
      for (;;) { this.command(await herdr.nextCommand(), cx); cx.notify(); }
    });
  }

  makeEditor(value, lang, readonly = false) {
    const t = herdr.theme();
    return EditorState.new({ value, language: lang, readonly, line_numbers: true,
      folding: true, font_family: herdr.settings().font_family, font_size: this.options.fontSize,
      soft_wrap: this.wrap, syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim,
        function: t.ansi4, type: t.ansi3, number: t.ansi6, constant: t.ansi3,
        variable: t.foreground, operator: t.muted, punctuation: t.muted, boolean: t.ansi5 } });
  }

  attach(doc) {
    doc.state = this.makeEditor(doc.text, language(doc.path), doc.readonly);
    doc.state.on("change", (_event, cx) => {
      edit(doc, doc.state.value());
      if (doc.text.length > MAX_TEXT) doc.error = "Edits exceed the save size limit. Reduce the text before saving; your draft is retained.";
      this.persistDrafts(); this.sampleCursor(); cx.notify();
    });
    this.documents.push(doc); this.active = doc;
    return doc;
  }

  persistDrafts() {
    if (herdr.checking() || this.recoveryBlocked) return;
    try {
      const drafts = this.documents.filter(dirty).map(recovery);
      if (drafts.length) localStorage.setItem("recovery-v1", JSON.stringify(drafts));
      else localStorage.removeItem("recovery-v1");
      this.recoveryError = null;
    } catch { this.recoveryError = "Recovery storage is unavailable. Save your work before switching layouts or closing Herdr."; }
  }

  restoreDrafts() {
    try {
      const records = JSON.parse(localStorage.getItem("recovery-v1") || "[]");
      if (!Array.isArray(records) || records.length > MAX_DOCUMENTS) throw new Error("Invalid recovery data");
      for (const record of records) {
        if (typeof record.root !== "string" || typeof record.path !== "string" || !contains(record.root, record.path)) throw new Error("Invalid recovery path");
        this.attach(restore(record));
      }
      if (records.length) this.notice = "Recovered unsaved edits. Disk versions will be checked before saving.";
    } catch { this.recoveryBlocked = true; this.recoveryError = "Recovery drafts could not be loaded. Existing recovery data has been retained."; }
  }

  syncProject(cx) {
    if (herdr.checking()) return;
    const project = projectLocation({ spaces: herdr.spaces(), panes: herdr.panes(), focused: herdr.focused() });
    if (project?.key === this.project?.key) return;
    this.watch?.pending?.cancel(); this.watch = null; this.explorer?.cancelSearch();
    this.project = project;
    this.explorer = project ? new Explorer(project, this.fs, this.options.excludedDirectories) : null;
    this.searchResults = null; this.searching = false; this.searchInput.set_value("");
    this.gitStatus = { branch: "", files: [], marks: new Map() };
    this.refreshing = false;
    if (project) { this.refresh(cx); this.startWatch(cx); }
  }

  startWatch(cx) {
    const project = this.project;
    if (!project || project.on) return;
    const watch = { project }; this.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.watch === watch) {
          watch.pending = herdr.watchFolder(project.root);
          const paths = await watch.pending;
          if (this.watch !== watch) return;
          const useful = paths.some(path => {
            if (!contains(project.root, path)) return false;
            const name = relative(project.root, path);
            return !excluded(name, this.options.excludedDirectories) || /^\.git\/(?:HEAD|index|refs\/)/.test(name);
          });
          if (useful && !this.refreshAt) this.refreshAt = Date.now() + 800;
          if (!paths.length) await cx.sleep(1000);
        }
      } catch { if (this.watch === watch) { this.watch = null; this.watchUnavailable = true; } }
    });
  }

  tick(cx) {
    if (herdr.window()?.visible === false || herdr.window()?.active === false) return;
    if (this.sampleCursor()) cx.notify();
    const now = Date.now();
    if (now >= this.nextPoll || (this.refreshAt && now >= this.refreshAt)) {
      this.nextPoll = now + this.options.pollInterval;
      this.inspectDocuments(cx);
    }
    if (now >= this.nextTreePoll || (this.refreshAt && now >= this.refreshAt)) {
      this.refreshAt = 0; this.nextTreePoll = now + 15000; this.refresh(cx);
    }
  }

  sampleCursor() {
    if (!this.active) return false;
    const selection = this.active.state.selected_range();
    const next = position(this.active.text, selection.end);
    if (next.line === this.cursor.line && next.column === this.cursor.column) return false;
    this.cursor = next; return true;
  }

  refresh(cx) {
    const project = this.project, explorer = this.explorer;
    if (!project || this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async cx => {
      try {
        await explorer.refresh();
        const status = await this.git.status(project, [...DEFAULT_EXCLUDES, ...this.options.excludedDirectories]);
        if (this.project === project) { this.gitStatus = status; this.projectError = null; }
      } catch (error) { if (this.project === project) this.projectError = error.message; }
      finally { if (this.project === project) this.refreshing = false; cx.notify(); }
    });
    cx.notify();
  }

  inspectDocuments(cx) {
    if (this.externalBusy) return;
    this.externalBusy = true;
    cx.spawn(async cx => {
      try {
        for (const doc of [...this.documents]) {
          try {
            const result = await inspectExternal(doc, this.fs);
            if (!this.documents.includes(doc)) continue;
            if (result === "reloaded") doc.state.set_value(doc.text);
            if (result === "conflict") doc.error = "Changed outside Code Studio. Your local text has been preserved.";
          } catch { if (this.documents.includes(doc)) doc.error = "The disk version could not be checked. Your local text has been preserved."; }
        }
        this.persistDrafts();
      } finally { this.externalBusy = false; cx.notify(); }
    });
  }

  toggleFolder(path, cx) {
    const explorer = this.explorer;
    cx.spawn(async cx => { try { await explorer.toggle(path); } catch { /* The explorer displays the failure. */ } cx.notify(); });
    cx.notify();
  }

  search(cx) {
    const explorer = this.explorer, query = this.searchInput.value().trim();
    if (!explorer || !query) return;
    this.searching = true; this.searchResults = null;
    cx.spawn(async cx => {
      try {
        const result = await explorer.search(query);
        if (result && this.explorer === explorer && query === this.searchInput.value().trim()) this.searchResults = result;
      } catch (error) { if (this.explorer === explorer) this.notice = error.message; }
      finally { if (this.explorer === explorer && query === this.searchInput.value().trim()) this.searching = false; cx.notify(); }
    });
    cx.notify();
  }

  open(relativePath, cx) {
    if (!this.project) return;
    this.openPath(join(this.project.root, relativePath), this.project, cx);
  }

  openPath(path, project, cx) {
    if (!contains(project.root, path) || excluded(relative(project.root, path), this.options.excludedDirectories)) { this.notice = "This file is excluded from Code Studio."; cx.notify(); return; }
    const id = JSON.stringify([project.on, normalize(path)]);
    const existing = this.documents.find(doc => doc.path === path && doc.on === project.on);
    if (existing) { this.select(existing, cx); return; }
    if (this.loading.has(id)) return;
    if (this.documents.length + this.loading.size >= MAX_DOCUMENTS) { this.notice = "Close a file before opening another (12 file limit)."; cx.notify(); return; }
    this.loading.add(id);
    cx.spawn(async cx => {
      try {
        const raw = await this.fs.read(path, project.on);
        const doc = this.attach(createDocument(path, project.root, project.on, raw));
        this.select(doc, cx);
      } catch (error) { this.notice = error.message; }
      finally { this.loading.delete(id); cx.notify(); }
    });
    cx.notify();
  }

  select(doc, cx) {
    this.active?.state.blur(); this.active = doc;
    this.clearComparison(); this.confirmation = null; this.agentPreview = null;
    doc.state.focus(); this.sampleCursor(); cx.notify();
  }

  saveActive(cx, closeAfter = false) {
    const doc = this.active;
    if (!doc || doc.saving || doc.saveQueued) return;
    edit(doc, doc.state.value());
    doc.saveQueued = true;
    cx.spawn(async cx => {
      try {
        await save(doc, this.fs); this.persistDrafts();
        if (closeAfter && !dirty(doc)) this.remove(doc);
        this.notice = dirty(doc) ? "Saved a snapshot. Newer edits are still unsaved." : "File saved.";
        this.refreshAt = Date.now() + 800;
      } catch (error) { this.notice = error.message; this.persistDrafts(); }
      finally { doc.saveQueued = false; }
      cx.notify();
    });
    cx.notify();
  }

  requestClose(doc, cx) {
    if (doc.saving || doc.saveQueued) { this.notice = "Wait for the save to finish before closing this file."; cx.notify(); return; }
    if (dirty(doc)) { this.select(doc, cx); this.confirmation = { kind: "close", doc }; }
    else this.remove(doc);
    cx.notify();
  }

  remove(doc) {
    doc.state.release(); this.documents = this.documents.filter(item => item !== doc);
    if (this.active === doc) this.active = this.documents[this.documents.length - 1] || null;
    this.clearComparison(); this.confirmation = null; this.agentPreview = null; this.persistDrafts();
  }

  requestReload(cx) {
    if (!this.active || this.active.saving || this.active.saveQueued) return;
    this.confirmation = { kind: "reload", doc: this.active }; cx.notify();
  }

  confirmReload(cx) {
    const doc = this.confirmation?.doc;
    if (!doc) return;
    const revision = doc.revision;
    this.confirmation = null;
    cx.spawn(async cx => {
      try {
        const raw = await this.fs.read(doc.path, doc.on);
        if (!this.documents.includes(doc)) return;
        if (revision !== doc.revision) throw new Error("The document changed while reloading. Reload again to confirm.");
        // A changed read-only mode needs a new native state; rebuild only after confirmation.
        reload(doc, raw); doc.state.release();
        const selected = this.active;
        this.documents = this.documents.filter(item => item !== doc); this.attach(doc);
        if (selected !== doc) this.active = selected;
        this.clearComparison(); this.persistDrafts(); this.notice = "Reloaded the disk version.";
      } catch (error) { this.notice = error.message; }
      cx.notify();
    });
  }

  rebaseActive(cx) {
    try { rebase(this.active); this.clearComparison(); this.persistDrafts(); this.notice = "Disk snapshot adopted. Review your edits, then Save to replace that version."; }
    catch (error) { this.notice = error.message; }
    cx.notify();
  }

  clearComparison() {
    this.diffToken = null; this.comparison?.release(); this.comparison = null; this.comparisonKind = null;
  }

  showGitDiff(path, cx) {
    const repo = this.gitStatus.root, project = this.project;
    if (!repo || !project || !contains(project.root, path)) { this.notice = "This file is outside the active project repository."; cx.notify(); return; }
    this.clearComparison();
    const token = {}; this.diffToken = token;
    cx.spawn(async cx => {
      try {
        const diff = await this.git.diff(repo, path, project.on, this.fs.read);
        if (this.project !== project || this.diffToken !== token) return;
        this.clearComparison(); this.comparison = this.makeEditor(diff, "diff", true);
        this.comparisonKind = `Git: ${relative(repo, path)} (disk only; bounded preview)`;
      } catch (error) { this.notice = error.message; }
      cx.notify();
    });
    cx.notify();
  }

  compare(kind, cx) {
    const doc = this.active;
    if (!doc) return;
    this.clearComparison();
    if (kind === "git") {
      this.showGitDiff(doc.path, cx);
    } else {
      const text = kind === "base" ? doc.base : doc.disk;
      if (text === undefined) { this.notice = "No disk comparison is available yet."; cx.notify(); return; }
      this.comparison = this.makeEditor(text === null ? "// The file has been deleted on disk." : text.slice(0, 400000), language(doc.path), true);
      this.comparisonKind = kind === "base" ? "Original disk baseline" : "Observed disk version (refresh to check again)";
    }
    cx.notify();
  }

  showFind(cx) { this.findVisible = true; this.findInput.focus(); cx.notify(); }

  find(cx, backwards = false) {
    const doc = this.active;
    if (!doc) return;
    const selection = doc.state.selected_range();
    const range = findRange(doc.text, this.findInput.value(), backwards ? selection.start : selection.end, backwards);
    if (range) { doc.state.set_selected_range(range); doc.state.focus(); this.sampleCursor(); this.notice = ""; }
    else this.notice = "No matching text found.";
    cx.notify();
  }

  toggleWrap(cx) {
    this.wrap = !this.wrap;
    for (const doc of this.documents) doc.state.set_soft_wrap(this.wrap);
    this.empty.set_soft_wrap(this.wrap); this.comparison?.set_soft_wrap(this.wrap); cx.notify();
  }

  prepareAgent(action, cx) {
    const doc = this.active;
    if (!doc || doc.on || doc.root !== this.project?.root) return;
    try {
      const task = agentTask(doc, doc.state.selected_range(), action);
      const preview = { doc, action, task, space: this.project.space, programs: [] }; this.agentPreview = preview;
      cx.spawn(async cx => {
        try {
          const programs = (await herdr.knownAgents()).filter(program => program.installed);
          if (this.agentPreview === preview) preview.programs = programs;
        } catch { if (this.agentPreview === preview) this.notice = "Installed agents could not be listed."; }
        cx.notify();
      });
    } catch (error) { this.notice = error.message; }
    cx.notify();
  }

  launchAgent(program, cx) {
    try {
      const preview = this.agentPreview;
      if (!preview || preview.space !== this.project?.space || preview.doc !== this.active) throw new Error("Prepare the context again for the current project");
      herdr.run("tab.new", agentTab(preview.doc, program, preview.task, preview.space));
      this.agentPreview = null; this.notice = "Agent tab requested.";
    } catch (error) { this.notice = error.message; }
    cx.notify();
  }

  command(name, cx) {
    if (name === "save") this.saveActive(cx);
    else if (name === "close" && this.active) this.requestClose(this.active, cx);
    else if (name === "find") this.showFind(cx);
    else if (name === "search") this.searchInput.focus();
    else if (name === "refresh") { this.refresh(cx); this.inspectDocuments(cx); }
    else if (name === "focus") (this.active?.state || this.empty).focus();
  }

  key(event, cx) {
    const chords = { "ctrl-s": "save", "cmd-s": "save", "ctrl-f": "find", "cmd-f": "find", "ctrl-p": "search", "cmd-p": "search", "ctrl-w": "close", "cmd-w": "close", f5: "refresh" };
    if (chords[event.keystroke]) { cx.stop_propagation(); this.command(chords[event.keystroke], cx); }
    if (event.key === "escape") { this.findVisible = false; this.confirmation = null; this.agentPreview = null; this.active?.state.focus(); cx.notify(); }
  }

  close() {
    this.watch?.pending?.cancel(); this.watch = null; this.explorer?.cancelSearch();
    this.persistDrafts();
  }

  render(cx) {
    if (!herdr.checking()) {
      const project = projectLocation({ spaces: herdr.spaces(), panes: herdr.panes(), focused: herdr.focused() });
      if ((project?.key ?? null) !== (this.project?.key ?? null) && this.pendingProject !== (project?.key ?? null)) {
        this.pendingProject = project?.key ?? null;
        cx.spawn(async cx => { this.syncProject(cx); this.pendingProject = undefined; cx.notify(); });
      }
    }
    return renderStudio(this, cx, herdr.theme());
  }
}
