#!/bin/sh
set -eu
INLEAF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if command -v node >/dev/null 2>&1; then
  INLEAF_NODE=$(command -v node)
elif [ -x '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/bin/node' ]; then
  INLEAF_NODE='/Applications/DeepSeek Harness.app/Contents/Resources/runtime/bin/node'
else
  echo '请先安装 DeepSeek Harness 或 Node.js 22+：https://nodejs.org/'
  exit 1
fi
cd "$INLEAF_DIR"
"$INLEAF_NODE" scripts/setup.mjs "$@"
