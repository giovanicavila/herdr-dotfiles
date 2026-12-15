// Local Windows moves use .NET's non-replacing rename. GNU mv is required elsewhere.
export function psQuote(value) {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) throw new Error("Invalid file path");
  return "'" + value.replace(/['‘’‚‛]/g, "$&$&") + "'";
}

export async function move(from, to, { platform, on, exec }) {
  if (!on && platform === "windows") {
    const script = "$ErrorActionPreference = 'Stop'; "
      + "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
      + "$source = " + psQuote(from) + "; $destination = " + psQuote(to) + "; "
      + "try { if ([IO.Directory]::Exists($source)) { [IO.Directory]::Move($source, $destination) } "
      + "else { [IO.File]::Move($source, $destination) }; exit 0 } "
      + "catch { if (Test-Path -LiteralPath $destination) { exit 17 }; "
      + "if (!(Test-Path -LiteralPath $source)) { exit 18 }; "
      + "[Console]::Error.WriteLine($_.Exception.Message); exit 1 }";
    return exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 30000 });
  }
  // -T prevents an appearing destination directory from taking the source as a child.
  // -n enforces no replacement in mv itself. A skipped move leaves the source in place.
  // Unsupported mv implementations fail safely; never retry with an unguarded move.
  const script = 'if [ -e "$2" ] || [ -L "$2" ]; then exit 17; fi; '
    + '[ -e "$1" ] || [ -L "$1" ] || exit 18; '
    + 'mv -nT -- "$1" "$2" || exit $?; '
    + 'if [ -e "$1" ] || [ -L "$1" ]; then exit 17; fi';
  return exec("sh", ["-c", script, "file-explorer", from, to], { on, timeout: 30000 });
}
