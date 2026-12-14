#!/usr/bin/env bash
set -euo pipefail

journalctl --user -b -f -o cat | grep --line-buffered -E '\[Harbor\]|harbor@iroddyan'
