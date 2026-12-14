#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
extensions_dir="${HOME}/.local/share/gnome-shell/extensions"
extension_link="${extensions_dir}/harbor@iroddyan"

if [[ -e "$extension_link" || -L "$extension_link" ]]; then
    if [[ ! -L "$extension_link" || "$(readlink -- "$extension_link")" != "$project_dir" ]]; then
        printf 'Refusing to replace existing path: %s\n' "$extension_link" >&2
        exit 1
    fi
fi

glib-compile-schemas --strict "$project_dir/schemas"
mkdir -p -- "$extensions_dir"
if [[ ! -L "$extension_link" ]]; then
    ln -s -- "$project_dir" "$extension_link"
fi
printf 'Harbor is installed at %s\n' "$extension_link"
printf 'Log out and back in, then enable it if needed.\n'
