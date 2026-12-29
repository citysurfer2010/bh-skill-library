#!/usr/bin/env bash
# Test run for BH Vorgänge: mandatory suites plus coverage threshold.
# Runs against a throwaway instance (port + 36000, own DATA_DIR), never against the running app.
set -u
cd "$(dirname "$0")/.."

mkdir -p .test-tmp
TEST_TMP=$(mktemp -d "$PWD/.test-tmp/run-XXXXXX")
export TEST_TMP TMPDIR="$TEST_TMP"
# below the ephemeral range (32768 up), outside the ports of the apps
export PORT="${TEST_PORT:-23400}"
export DATA_DIR="$TEST_TMP/data"
export HOST=127.0.0.1 TRUST_PROXY_AUTH=1 NODE_NO_WARNINGS=1
unset DEV_USER_EMAIL DEV_USER_ROLE

node server.js > "$TEST_TMP/server.log" 2>&1 &
APP_PID=$!
cleanup() { kill "$APP_PID" 2>/dev/null; wait "$APP_PID" 2>/dev/null; rm -rf "$TEST_TMP"; }
trap cleanup EXIT INT TERM

is_up() { node -e "fetch('http://127.0.0.1:$PORT/health',{signal:AbortSignal.timeout(2000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"; }
for _ in $(seq 1 30); do is_up && break; sleep 0.5; done
# an answer alone is not enough: somebody else could hold the port while our own instance has died
if ! is_up || ! sleep 1 || ! kill -0 "$APP_PID" 2>/dev/null; then echo "FEHLER: Die eigene Testinstanz läuft nicht (Port $PORT). Log:"; tail -20 "$TEST_TMP/server.log"; exit 1; fi
echo "Testinstanz auf Port $PORT"

FAIL=0
PASSED=0
SUITES=("Skip-Steps" "Validate" "Smoke" "RBAC" "Restart" "E2E" "Unit" "No-Native-Select" "No-Blocking-Resources" "Branding" "BH-Table" "Cases" "Utility" "Review" "Types" "Company" "Costs" "Payment" "Mail" "Mail-Intake" "Proposals" "Tasks" "Payment-Rules" "Finance-Live" "Payment-Followup" "Browser" "Browser-Payment" "Browser-Settings" "Browser-Proposals" "Run-All-Port")
FILES=("skip-steps" "validate" "smoke" "rbac" "restart" "e2e" "unit-server" "no-native-select" "no-blocking-resources" "branding" "no-bare-table" "cases" "utility" "review" "types" "company" "costs" "payment" "mail" "mail-intake" "proposals" "tasks" "payment-rules" "finance-live" "payment-followup" "browser" "browser-payment" "browser-settings" "browser-proposals" "regression-run-all-port")
TOTAL_OK=0
for i in "${!FILES[@]}"; do
  log="$TEST_TMP/${FILES[$i]}.log"
  if node --test --test-reporter=tap "test/${FILES[$i]}.test.js" > "$log" 2>&1; then
    ok=$(sed -n 's/^# pass //p' "$log")
    echo "ok   ${SUITES[$i]}: $ok Tests"
    PASSED=$((PASSED + 1)); TOTAL_OK=$((TOTAL_OK + ok))
  else
    echo "ROT  ${SUITES[$i]}"
    grep -v '^\s*at ' "$log" | grep -A12 '^\s*not ok' | head -40 | sed 's/^/     /'
    FAIL=1
  fi
done

echo
echo "Coverage (c8)"
if node_modules/.bin/c8 --reporter=text-summary --check-coverage node --test --test-reporter=tap --test-concurrency=1 test/*.test.js > "$TEST_TMP/cov.log" 2>&1; then
  grep -E '(Lines|Functions|Branches|Statements)' "$TEST_TMP/cov.log" | sed 's/^/  /'
  echo "  Schwelle erreicht"
else
  grep -E '(Lines|Functions|Branches|Statements)|^# fail|^not ok|ERROR' "$TEST_TMP/cov.log" | sed 's/^/  /'
  echo "  Coverage-Lauf rot (Tests oder Schwelle)"
  FAIL=1
fi

echo
echo "Ergebnis: $PASSED von ${#SUITES[@]} Suiten grün, $TOTAL_OK Tests bestanden"
if [ "$FAIL" -eq 0 ]; then echo "Alle Tests bestanden."; else echo "Tests ROT: nicht committen."; exit 1; fi
