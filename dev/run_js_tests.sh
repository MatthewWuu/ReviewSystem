#!/usr/bin/env bash
# JS checks: syntax of every module, unit tests, and the jsdom UI walk-through.
# Run on a compute node, e.g.:
#   srun -p h200hour --mem=4G -c 2 -t 00:15:00 bash dev/run_js_tests.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH=/local/scratch/jwu576/conda_envs/nutrireview-dev/bin:$PATH
cd "$ROOT"

echo "== syntax"
for f in $(find web/js -name '*.js') web/config.js web/config.example.js; do node --check "$f"; done
echo "all modules parse"

echo "== unit tests"
node --test dev/test_logic.mjs dev/test_demo_seed.mjs

echo "== UI walk-through (jsdom)"
rm -rf dev/ui/build && mkdir -p dev/ui/build && cp -r web/js dev/ui/build/js
cat > dev/ui/build/js/lib.js <<'EOF'
// Test shim: local copies of the rendering libraries.
import { marked } from 'marked';
import createDOMPurify from 'dompurify';
export { marked };
export const DOMPurify = createDOMPurify(globalThis.window);
EOF
node dev/ui/ui_test.mjs
echo "== demo mode (jsdom)"
node dev/ui/demo_test.mjs
