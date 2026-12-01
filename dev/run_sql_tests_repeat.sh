#!/usr/bin/env bash
# Run the SQL tests N times (assignment uses random tie-breaks).
N=${1:-20}; fails=0
for i in $(seq "$N"); do
  if ! bash "$(dirname "$0")/run_sql_tests.sh" > "$(dirname "$0")/last_run.log" 2>&1; then
    fails=$((fails+1)); grep -m1 FAIL "$(dirname "$0")/last_run.log"; cp "$(dirname "$0")/last_run.log" "$(dirname "$0")/failed_run_$i.log"
  fi
done
echo "runs=$N failures=$fails"
