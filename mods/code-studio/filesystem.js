import { DEFAULT_EXCLUDES, excluded, isSensitive } from "./paths.js";

export const PER_DIRECTORY = 500;
export const TOTAL_ENTRIES = 5000;
const psQuote = text => "'" + String(text).replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&") + "'";
const shQuote = text => "'" + String(text).replace(/'/g, "'\\''") + "'";

export function directoryCommand(path, windows, extra = []) {
  const skip = [...new Set([...DEFAULT_EXCLUDES, ...extra])];
  if (windows) {
    const script = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($folder) "
      + "$ErrorActionPreference='Stop'; $skip=@(" + skip.map(psQuote).join(",") + "); "
      + "@(Get-ChildItem -LiteralPath $folder -Force -ErrorAction Stop | Where-Object { $_.Name -notin $skip } | Select-Object -First 501 | ForEach-Object { "
      + "@{ name=$_.Name; dir=[bool]$_.PSIsContainer; link=[bool]($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } }) | ConvertTo-Json -Compress } " + psQuote(path);
    return { program: "powershell", args: ["-NoProfile", "-NonInteractive", "-Command", script] };
  }
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; '
    + "case \"$name\" in " + skip.map(shQuote).join("|") + ") continue;; esac; "
    + 'if [ -L "$p" ]; then kind=l; elif [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  return { program: "sh", args: ["-c", script, "code-studio", path] };
}

export function createFilesystem(host, git) {
  return {
    read: (path, on = null) => {
      if (isSensitive(path)) return Promise.reject(new Error("Sensitive files are excluded from Code Studio"));
      return host.readTextFile(path, { on });
    },
    write: (path, text, expected) => {
      if (isSensitive(path)) return Promise.reject(new Error("Sensitive files are excluded from Code Studio"));
      return host.writeTextFile(path, text, expected);
    },
    async directory(project, relativePath, extra = []) {
      const path = host.join(project.root, relativePath);
      const windows = !project.on && host.platform() === "windows";
      const { program, args } = directoryCommand(path, windows, extra);
      const result = await host.exec(program, args, { on: project.on, timeout: 10000 });
      if (result.code !== 0) throw new Error("Cannot list this folder");
      let entries;
      if (windows) {
        entries = JSON.parse(result.stdout || "[]");
        if (!Array.isArray(entries)) entries = [entries];
      } else {
        const fields = result.stdout.split("\0"); entries = [];
        for (let i = 0; i + 1 < fields.length; i += 2) entries.push({ name: fields[i + 1], dir: fields[i] === "d", link: fields[i] === "l" });
      }
      const limited = entries.length > PER_DIRECTORY;
      entries = entries.slice(0, PER_DIRECTORY).filter(entry => entry && typeof entry.name === "string" && !/[\x00-\x1f/\\]/.test(entry.name) && !entry.link && !excluded(entry.name, extra));
      const paths = entries.map(entry => relativePath ? relativePath + "/" + entry.name : entry.name);
      // Check-ignore accepts argv, so no shell interpolation or stdin API is needed.
      // Chunk to remain below Windows command-line limits for long Unicode paths.
      const ignored = new Set();
      for (let start = 0; start < paths.length; start += 30) {
        const batch = await git.ignored(project.root, paths.slice(start, start + 30), project.on);
        for (const item of batch) ignored.add(item);
      }
      return { limited, entries: entries.filter((entry, index) => !ignored.has(paths[index])).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)) };
    },
  };
}
