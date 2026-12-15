import { div, svg, uniform_list } from "gpui-kit";
import { Button, Editor, Input, Scrollbar, h_flex, v_flex } from "gpui-base";
import { run } from "herdr";
import { dirty } from "./documents.js";
import { basename, contains, join, pathKey, relative } from "./paths.js";
import { AGENT_ACTIONS } from "./agents.js";

function button(id, label, t, action, enabled = true) {
  return Button.new(id).h(27).px(8).flex_none().rounded(4).text_size(12)
    .text_color(enabled ? t.foreground : t.dim).disabled(!enabled)
    .accessibility_label(label).hover(style => style.bg(t.hover))
    .on_click((_event, cx) => action(cx)).child(label);
}

function field(state, id, t) {
  return div().id(id).h(29).min_w(70).px(8).rounded(4).border_1().border_color(t.border)
    .child(Input.new(state).h_full().text_size(12).text_color(t.foreground));
}

function explorer(view, t) {
  const tree = view.explorer, query = view.searchInput.value().trim().toLowerCase();
  const allRows = view.searchResults?.matches || tree?.rows() || [];
  const rows = view.searchResults || !query ? allRows : allRows.filter(row => row.path.toLowerCase().includes(query));
  const files = view.gitStatus.files;
  return v_flex().w(238).min_w(180).flex_none().border_r(1).border_color(t.border).bg(t.surface).min_h(0)
    .child(h_flex().h(34).px(8).gap(3).items_center().flex_none()
      .child(button("studio-tree-files", "Files", t, cx => { view.showChanges = false; cx.notify(); }))
      .child(button("studio-tree-git", `Git ${files.length}`, t, cx => { view.showChanges = true; cx.notify(); }))
      .child(div().flex_1())
      .child(button("studio-refresh", "Refresh", t, cx => view.command("refresh", cx), !view.refreshing)))
    .child(div().px(12).py(5).text_size(11).text_color(t.muted).truncate().tooltip(view.project?.root || "No active project").child(view.project ? basename(view.project.root) : "No active project"))
    .when(!view.showChanges, element => element
      .child(div().px(8).py(4).child(field(view.searchInput, "studio-file-search", t)))
      .child(div().px(12).py(4).text_size(10).text_color(t.dim).child(view.searching ? "Searching project..." : query ? "Enter searches project (bounded)" : "Ctrl+P to find a file"))
      .child(div().flex_1().min_h(0).relative()
        .child(uniform_list("studio-file-tree", rows.length, index => rows[index].path, range => rows.slice(range.start, range.end).map(row => {
          const path = view.project ? join(view.project.root, row.path) : row.path;
          const mark = view.gitStatus.marks.get(pathKey(path));
          return Button.new(`studio-file-${row.path}`).h(27).w_full().px(10).pl(10 + (query ? 0 : row.depth) * 13)
            .h_flex().gap(6).items_center().text_size(12).text_color(t.foreground)
            .accessibility_label(`${row.dir ? "Folder" : "File"}: ${row.path}`)
            .tooltip(row.path).hover(style => style.bg(t.hover))
            .when(view.active?.path === path, element => element.bg(t.selected))
            .on_click((_event, cx) => row.dir ? view.toggleFolder(row.path, cx) : view.open(row.path, cx))
            .child(div().w(9).text_color(t.dim).child(row.dir ? tree?.expanded.has(row.path) ? "v" : ">" : ""))
            .child(svg(`mods/code-studio/icons/${row.dir ? "folder" : "file"}.svg`).size(14).text_color(row.dir ? t.muted : t.dim))
            .child(div().flex_1().min_w(0).truncate().child(query ? row.path : row.name))
            .when(Boolean(mark), element => element.child(div().text_size(10).text_color(mark === "D" || mark === "!" ? t.ansi1 : mark === "A" || mark === "?" ? t.ansi2 : t.ansi3).child(mark)));
        })).size_full())
        .child(Scrollbar.vertical("studio-file-tree").absolute().inset_0())
        .when(rows.length === 0, element => element.child(div().p(12).text_size(12).text_color(t.dim).child(view.refreshing ? "Loading files..." : query ? "No matching files in this view." : "Select a Herdr project to browse files."))))
      .when(Boolean(tree?.limited || view.searchResults?.limited), element => element.child(div().px(12).py(5).text_size(10).text_color(t.ansi3).child("Results limited. Narrow your search."))))
    .when(Boolean(view.showChanges), element => element.child(v_flex().id("studio-git-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2)
      .child(div().px(6).py(4).text_size(11).text_color(t.muted).child(view.gitStatus.branch || "No repository"))
      .children(files.map(file => {
        const path = join(view.gitStatus.root, file.path);
        const available = view.project && contains(view.project.root, path);
        return h_flex().gap(2).items_center()
          .child(button(`studio-change-${file.path}`, `${file.status} ${file.path}`, t, cx => {
            if (file.path.endsWith("/")) { view.showChanges = false; view.toggleFolder(relative(view.project.root, path), cx); }
            else view.openPath(path, view.project, cx);
          }, available && file.status !== "D"))
          .child(button(`studio-diff-${file.path}`, "Diff", t, cx => view.showGitDiff(path, cx), !file.path.endsWith("/")));
      }))
      .when(!files.length, element => element.child(div().p(8).text_size(12).text_color(t.dim).child("No changes to show.")))
      .when(Boolean(view.gitStatus.limited), element => element.child(div().p(6).text_size(10).text_color(t.ansi3).child("Showing the first 1,000 changes.")))))
    .when(Boolean(view.projectError || tree?.error), element => element.child(div().p(10).text_size(11).text_color(t.ansi1).child(view.projectError || tree.error)));
}

function confirmation(view, t) {
  const { kind, doc } = view.confirmation;
  return h_flex().flex_none().min_h(40).px(10).gap(6).items_center().bg(t.raised)
    .child(div().flex_1().min_w(0).text_size(12).child(kind === "close" ? `Save changes to ${basename(doc.path)} before closing?` : `Reload ${basename(doc.path)} and discard local edits?`))
    .when(kind === "close", element => element
      .child(button("studio-close-save", "Save and close", t, cx => view.saveActive(cx, true), !doc.readonly && !doc.conflict))
      .child(button("studio-close-discard", "Discard edits", t, cx => { view.remove(doc); cx.notify(); })))
    .when(kind === "reload", element => element.child(button("studio-reload-confirm", "Reload disk", t, cx => view.confirmReload(cx))))
    .child(button("studio-close-cancel", "Cancel", t, cx => { view.confirmation = null; cx.notify(); }));
}

function agentPreview(view, t) {
  const preview = view.agentPreview;
  return v_flex().max_h(240).flex_none().border_t(1).border_color(t.border).bg(t.surface).p(10).gap(5)
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().text_size(12).child("Review agent context, then select an agent to start a new tab"))
      .child(button("studio-agent-cancel", "Cancel", t, cx => { view.agentPreview = null; cx.notify(); })))
    .child(div().id("studio-agent-context").h(105).overflow_y_scrollbar().text_size(11).text_color(t.muted).child(preview.task))
    .child(h_flex().gap(5).children(preview.programs.map(program => button(`studio-launch-${program.key}`, `Start ${program.name}`, t, cx => view.launchAgent(program, cx)))))
    .when(!preview.programs.length, element => element.child(div().text_size(11).text_color(t.dim).child("No installed agents listed yet. Agent checks may take a moment.")));
}

export function renderStudio(view, _cx, t) {
  const doc = view.active;
  const workspace = v_flex().flex_1().min_w(0).min_h(0)
    .child(h_flex().id("studio-toolbar").h(36).flex_none().items_center().px(8).gap(2).border_b(1).border_color(t.border).overflow_x_scrollbar()
      .child(div().px(6).font_semibold().text_size(12).child("Code Studio"))
      .child(button("studio-toggle-explorer", "Files", t, cx => { view.explorerHidden = !view.explorerHidden; cx.notify(); }))
      .child(button("studio-save", doc?.saving ? "Saving..." : "Save", t, cx => view.saveActive(cx), Boolean(doc && !doc.readonly && !doc.saving && dirty(doc))))
      .child(button("studio-find", "Find", t, cx => view.showFind(cx), Boolean(doc)))
      .child(button("studio-diff", "Diff", t, cx => view.compare("git", cx), Boolean(doc && view.gitStatus.root)))
      .child(button("studio-wrap", view.wrap ? "Unwrap" : "Wrap", t, cx => view.toggleWrap(cx)))
      .child(button("studio-toggle-terminal", "Terminal", t, () => run("layout.toggle", { id: "studio-terminal" })))
      .child(button("studio-toggle-agent", "Agent", t, () => run("layout.toggle", { id: "studio-agent" }))))
    .child(h_flex().id("studio-document-tabs").h(32).flex_none().overflow_x_scrollbar().border_b(1).border_color(t.border)
      .children(view.documents.map(item => h_flex().flex_none().items_center().gap(2).px(3).border_r(1).border_color(t.border)
        .when(item === doc, element => element.bg(t.selected))
        .child(button(`studio-tab-${item.on || "local"}-${item.path}`, `${dirty(item) ? "* " : ""}${item.conflict ? "! " : ""}${basename(item.path)}`, t, cx => view.select(item, cx)))
        .child(button(`studio-close-${item.on || "local"}-${item.path}`, "Close", t, cx => view.requestClose(item, cx)))))
      .when(!view.documents.length, element => element.child(div().px(12).py(7).text_size(11).text_color(t.dim).child("No open files"))))
    .child(h_flex().h(29).flex_none().px(12).gap(8).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).tooltip(doc?.path || "").child(doc ? `${doc.on ? doc.on + " / " : ""}${doc.path.replace(/\\/g, "/").split("/").join(" / ")}` : "Project / File"))
      .when(Boolean(doc?.readonly), element => element.child(div().text_size(10).text_color(t.ansi3).child("READ ONLY"))))
    .when(view.findVisible, element => element.child(h_flex().px(10).py(5).gap(4).items_center().flex_none()
      .child(div().flex_1().child(field(view.findInput, "studio-find-input", t)))
      .child(button("studio-find-prev", "Previous", t, cx => view.find(cx, true)))
      .child(button("studio-find-next", "Next", t, cx => view.find(cx)))
      .child(button("studio-find-close", "Hide", t, cx => { view.findVisible = false; doc?.state.focus(); cx.notify(); }))))
    .when(Boolean(doc?.conflict), element => element.child(v_flex().flex_none().px(10).py(6).bg(t.raised).gap(4)
      .child(div().text_size(12).text_color(t.ansi3).child(doc.disk === null ? "This file was deleted on disk. Local text is preserved." : "External changes detected. Local edits are preserved; saving is blocked."))
      .child(h_flex().gap(3)
        .child(button("studio-compare-disk", "Compare disk", t, cx => view.compare("disk", cx)))
        .child(button("studio-compare-base", "Compare original", t, cx => view.compare("base", cx)))
        .child(button("studio-reload", "Reload...", t, cx => view.requestReload(cx)))
        .child(button("studio-rebase", "Use disk as save base...", t, cx => { view.confirmation = { kind: "rebase", doc, disk: doc.disk }; cx.notify(); }, doc.disk !== null && !doc.readonly)))))
    .when(Boolean(view.confirmation && view.confirmation.kind !== "rebase"), element => element.child(confirmation(view, t)))
    .when(view.confirmation?.kind === "rebase", element => element.child(v_flex().p(10).bg(t.raised).gap(5)
      .child(div().text_size(12).child("Keep your editor text and adopt the observed disk version as the save base? Saving afterward will replace that disk version with your editor text."))
      .child(h_flex().gap(5)
        .child(button("studio-rebase-confirm", "Keep edits and adopt base", t, cx => {
          const snapshot = view.confirmation.disk; view.confirmation = null;
          if (snapshot !== view.active?.disk) { view.notice = "Disk changed again. Compare the latest version before adopting a new base."; cx.notify(); }
          else view.rebaseActive(cx);
        }))
        .child(button("studio-rebase-cancel", "Cancel", t, cx => { view.confirmation = null; cx.notify(); })))))
    .child(h_flex().flex_1().min_h(0).min_w(0)
      .child(v_flex().flex_1().min_w(0).min_h(0)
        .when(Boolean(view.comparison), element => element.child(div().px(12).py(5).text_size(11).text_color(t.muted).child("Local editor")))
        .child(Editor.new(doc?.state || view.empty).flex_1().min_h(0).min_w(0).text_size(view.options.fontSize)))
      .when(Boolean(view.comparison), element => element.child(v_flex().flex_1().min_w(0).min_h(0).border_l(1).border_color(t.border)
        .child(h_flex().items_center().px(8).gap(4).flex_none()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(view.comparisonKind))
          .child(button("studio-comparison-close", "Close", t, cx => { view.diffToken = null; view.clearComparison(); cx.notify(); })))
        .child(Editor.new(view.comparison).flex_1().min_h(0).min_w(0)))))
    .when(Boolean(doc && !doc.on && doc.root === view.project?.root), element => element.child(h_flex().h(30).flex_none().px(8).gap(3).items_center().border_t(1).border_color(t.border)
      .child(div().px(4).text_size(11).text_color(t.dim).child("Send context:"))
      .children(AGENT_ACTIONS.map(action => button(`studio-action-${action}`, action, t, cx => view.prepareAgent(action, cx))))))
    .when(Boolean(view.agentPreview), element => element.child(agentPreview(view, t)))
    .when(Boolean(view.recoveryError || doc?.error), element => element.child(div().flex_none().px(12).py(5).text_size(11).text_color(t.ansi1).child(view.recoveryError || doc.error)))
    .when(Boolean(view.notice), element => element.child(h_flex().flex_none().px(10).gap(3).items_center()
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(view.notice))
      .child(button("studio-dismiss-notice", "Dismiss", t, cx => { view.notice = ""; cx.notify(); }))))
    .child(h_flex().h(25).flex_none().px(12).gap(12).items_center().bg(t.surface).border_t(1).border_color(t.border).text_size(10).text_color(t.muted)
      .child(div().truncate().max_w(180).child(view.gitStatus.branch || "No repository"))
      .child(div().flex_1().child(doc ? `${doc.readonly ? "Read only" : dirty(doc) ? "Unsaved" : "Saved"}${doc.conflict ? " | Conflict" : ""}` : "Ready"))
      .child(div().child(doc ? `Ln ${view.cursor.line}, Col ${view.cursor.column}` : ""))
      .child(div().child(doc ? `UTF-8${doc.bom ? " BOM" : ""} | ${doc.eolLabel}` : ""))
      .child(div().child(doc ? basename(doc.path).split(".").pop() : "")));

  return v_flex().id("studio-root").size_full().min_h(0).min_w(0).overflow_hidden()
    .bg(t.background).text_color(t.foreground).track_focus(view.handle)
    .on_key_down((event, cx) => view.key(event, cx))
    .child(h_flex().flex_1().min_h(0).min_w(0)
      .when(!view.explorerHidden, element => element.child(explorer(view, t)))
      .child(workspace));
}
