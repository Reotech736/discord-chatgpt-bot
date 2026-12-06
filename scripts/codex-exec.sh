#!/bin/sh
set -eu
# SDK の exec 専用。ホストの個人設定を読み込まず、会話を永続保存しない。
if [ "${1:-}" != "exec" ]; then
  echo 'このラッパーは Codex SDK の exec 専用です' >&2
  exit 1
fi
shift
exec "$(dirname "$0")/../node_modules/.bin/codex" exec --ephemeral --ignore-user-config --ignore-rules "$@"
