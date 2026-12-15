#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source_dir="$script_dir/mods"
herdr_home="${1:-${HERDR_APP_HOME:-${XDG_CONFIG_HOME:+$XDG_CONFIG_HOME/herdr-app}}}"
herdr_home="${herdr_home:-$HOME/.config/herdr-app}"
[[ "$herdr_home" = /* ]] || herdr_home="./$herdr_home"
destination="$herdr_home/mods"

if [[ ! -d "$source_dir" ]]; then
  printf 'Saved mods directory not found: %s\n' "$source_dir" >&2
  exit 1
fi
shopt -s nullglob dotglob
mods=("$source_dir"/*)
found=0
for mod in "${mods[@]}"; do
  [[ -d "$mod" ]] && found=1
done
if (( ! found )); then
  printf 'No saved mods found in %s\n' "$source_dir" >&2
  exit 1
fi
mkdir -p "$destination"
installed=0
skipped=0
for mod in "${mods[@]}"; do
  [[ -d "$mod" ]] || continue
  name="${mod##*/}"
  target="$destination/$name"
  if [[ -e "$target" || -L "$target" ]]; then
    printf 'Skipped existing mod: %s\n' "$name"
    ((skipped+=1))
    continue
  fi
  cp -R "$mod" "$target"
  printf 'Installed: %s\n' "$name"
  ((installed+=1))
done
printf 'Done. Installed: %s; skipped: %s. Destination: %s\n' "$installed" "$skipped" "$destination"
