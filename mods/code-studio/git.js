import { contains, excluded, join, normalize, pathKey, relative } from "./paths.js";

export const READ_FLAGS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false"];

export function parseStatus(output) {
  return output.split("\0").filter(Boolean).map(entry => {
    const xy = entry.slice(0, 2), path = entry.slice(3);
    const status = xy === "??" ? "?" : xy.includes("U") || xy === "AA" || xy === "DD" ? "!" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M";
    return { path, xy, status };
  });
}

function unquote(value) {
  if (!value.startsWith('"')) return value;
  // With core.quotePath=false only control characters, quotes and backslashes
  // are escaped. Control-character filenames are excluded by the explorer.
  try { return JSON.parse(value); } catch { return null; }
}

export function createGit(exec) {
  const command = (cwd, on, args) => exec("git", [...READ_FLAGS, ...args], { cwd, on, timeout: 15000 });
  return {
    async ignored(root, paths, on) {
      if (!paths.length) return new Set();
      const result = await command(root, on, ["check-ignore", "--", ...paths]);
      if (result.code === 128 && /not a git repository/i.test(result.stderr)) return new Set();
      if (result.code !== 0 && result.code !== 1) throw new Error("Git ignore rules could not be checked");
      return new Set(result.stdout.replace(/\r\n/g, "\n").split("\n").filter(Boolean).map(unquote).filter(Boolean));
    },

    async status(project, extra = []) {
      const { root, on } = project;
      const top = await command(root, on, ["rev-parse", "--show-toplevel"]);
      if (top.code !== 0) return { root: null, branch: "No repository", files: [], marks: new Map() };
      const repo = normalize(top.stdout.trim());
      if (!contains(repo, root)) throw new Error("Git returned an unexpected repository root");
      const scope = relative(repo, root) || ".";
      const pathspec = [`:(literal)${scope}`, ...extra.map(name => `:(exclude,glob)**/${name}/**`)];
      const result = await command(repo, on, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal", "--", ...pathspec]);
      if (result.code !== 0) throw new Error("Repository status could not be read");
      const branchResult = await command(repo, on, ["branch", "--show-current"]);
      const all = parseStatus(result.stdout).filter(file => !excluded(file.path, extra));
      const files = all.slice(0, 1000);
      return { root: repo, branch: branchResult.stdout.trim() || "Detached HEAD", files, marks: new Map(files.map(file => [pathKey(join(repo, file.path)), file.status])), limited: all.length > files.length };
    },

    async diff(repo, path, on, read) {
      if (!contains(repo, path) || excluded(relative(repo, path))) throw new Error("This file cannot be compared");
      const name = relative(repo, path);
      const head = await command(repo, on, ["rev-parse", "--verify", "HEAD"]);
      const literal = `:(literal)${name}`;
      const args = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--", literal];
      let output;
      if (head.code === 0) output = await command(repo, on, ["diff", "HEAD", ...args]);
      else {
        const staged = await command(repo, on, ["diff", "--cached", ...args]);
        const unstaged = await command(repo, on, ["diff", ...args]);
        if (staged.code !== 0 || unstaged.code !== 0) throw new Error("File diff could not be read");
        output = { code: 0, stdout: [staged.stdout, unstaged.stdout].filter(Boolean).join("\n") };
      }
      if (output.code !== 0) throw new Error("File diff could not be read");
      if (output.stdout) return output.stdout.slice(0, 200000);
      const tracked = await command(repo, on, ["ls-files", "--error-unmatch", "--", literal]);
      if (tracked.code === 0) return "No changes on disk. Unsaved editor changes are not included.";
      const text = await read(path, on);
      if (text === null) return "The file is missing.";
      if (text.includes("\0")) return "Binary file: no text diff.";
      return `Untracked file: ${name}\n` + text.slice(0, 180000).split("\n").slice(0, 2000).map(line => "+" + line).join("\n");
    },
  };
}
