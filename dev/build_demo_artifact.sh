#!/usr/bin/env bash
# Builds the demo as a page fragment plus its files, for publishing as a
# claude.ai artifact (the host wraps the page in its own <html>/<head>).
#   bash dev/build_demo_artifact.sh <out_dir>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:?usage: build_demo_artifact.sh <out_dir>}"
rm -rf "$OUT" && mkdir -p "$OUT"
cp -r "$ROOT/web/css" "$ROOT/web/js" "$OUT/"
cat > "$OUT/index.html" <<'HTML'
<title>NutriReview Demo</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;650&display=swap">
<link rel="stylesheet" href="css/style.css">
<script>
  // Demo mode: example data kept in this browser only; no server.
  window.NUTRIREVIEW_CONFIG = { demo: true, studyName: 'NutriReview Demo' };
</script>
<script type="module" src="js/app.js"></script>
<div id="app"><main class="narrow"><p class="muted">Loading the demo…</p></main></div>
HTML
find "$OUT" -type f | sed "s|^$OUT/||" | sort
