#!/usr/bin/env bash
# Run supabase/schema.sql against a throwaway local Postgres and run the tests.
# Run on a compute node, e.g.:
#   srun -p h200hour --mem=4G -c 2 -t 00:15:00 bash dev/run_sql_tests.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV=/local/scratch/jwu576/conda_envs/nutrireview-dev
export PATH="$ENV/bin:$PATH"
WORK="$(mktemp -d "$ROOT/dev/pgtmp.XXXX")"
trap 'pg_ctl -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

initdb -D "$WORK/data" -U postgres --auth=trust >/dev/null
pg_ctl -D "$WORK/data" -o "-k $WORK -c listen_addresses='' -p 5499" -l "$WORK/log" -w start >/dev/null
PSQL=(psql -h "$WORK" -p 5499 -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

"${PSQL[@]}" -f "$ROOT/dev/supabase_stub.sql"
"${PSQL[@]}" -f "$ROOT/supabase/schema.sql"
echo "schema applied; applying again to check it is re-runnable"
"${PSQL[@]}" -f "$ROOT/supabase/schema.sql"
"${PSQL[@]}" -f "$ROOT/dev/test_schema.sql"
"${PSQL[@]}" -f "$ROOT/dev/test_balance.sql"
"${PSQL[@]}" -f "$ROOT/dev/test_writing.sql"
