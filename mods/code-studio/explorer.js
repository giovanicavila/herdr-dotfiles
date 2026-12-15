import { TOTAL_ENTRIES } from "./filesystem.js";

export class Explorer {
  constructor(project, filesystem, excludes = []) {
    this.project = project; this.filesystem = filesystem; this.excludes = excludes;
    this.entries = new Map(); this.expanded = new Set(); this.pending = new Set();
    this.limited = false; this.error = null; this.searchToken = 0;
  }

  async load(path = "") {
    if (this.pending.has(path)) return;
    this.pending.add(path);
    try {
      const result = await this.filesystem.directory(this.project, path, this.excludes);
      const used = [...this.entries].filter(([key]) => key !== path).reduce((sum, [, entries]) => sum + entries.length, 0);
      const room = Math.max(0, TOTAL_ENTRIES - used);
      this.entries.set(path, result.entries.slice(0, room));
      const directories = new Set(result.entries.filter(entry => entry.dir).map(entry => path ? path + "/" + entry.name : entry.name));
      for (const folder of [...this.expanded]) {
        const parent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
        if (parent === path && !directories.has(folder)) {
          for (const child of [...this.expanded]) if (child === folder || child.startsWith(folder + "/")) this.expanded.delete(child);
          for (const child of [...this.entries.keys()]) if (child === folder || child.startsWith(folder + "/")) this.entries.delete(child);
        }
      }
      this.limited ||= result.limited || result.entries.length > room;
      this.error = null;
    } catch (error) { this.error = error.message; throw error; }
    finally { this.pending.delete(path); }
  }

  async toggle(path) {
    if (this.expanded.has(path)) { this.expanded.delete(path); return; }
    this.expanded.add(path);
    if (!this.entries.has(path)) await this.load(path);
  }

  async refresh() {
    this.limited = false;
    for (const path of ["", ...this.expanded].slice(0, 128)) {
      if (path && !this.expanded.has(path)) continue;
      await this.load(path);
    }
  }

  rows(path = "", depth = 0, output = []) {
    for (const entry of this.entries.get(path) || []) {
      const relative = path ? path + "/" + entry.name : entry.name;
      output.push({ ...entry, path: relative, depth });
      if (entry.dir && this.expanded.has(relative)) this.rows(relative, depth + 1, output);
    }
    return output;
  }

  cancelSearch() { this.searchToken++; }

  async search(query) {
    const token = ++this.searchToken, queue = [""], matches = [];
    let visited = 0, examined = 0, limited = false;
    while (queue.length && visited < 128 && examined < TOTAL_ENTRIES && matches.length < 200) {
      const path = queue.shift(); visited++;
      const result = await this.filesystem.directory(this.project, path, this.excludes);
      if (token !== this.searchToken) return null;
      limited ||= result.limited;
      for (const entry of result.entries) {
        if (++examined > TOTAL_ENTRIES) break;
        const relative = path ? path + "/" + entry.name : entry.name;
        if (entry.dir) queue.push(relative);
        else if (relative.toLowerCase().includes(query.toLowerCase())) matches.push({ ...entry, path: relative, depth: 0 });
        if (matches.length >= 200) break;
      }
    }
    return { matches, limited: limited || queue.length > 0 || examined >= TOTAL_ENTRIES || matches.length >= 200 };
  }
}
