#!/usr/bin/env bash
# Test run for BH Immobilien: mandatory suites plus coverage threshold.
# Runs against a throwaway instance (own port and DATA_DIR), never against the running app.
set -u
cd "$(dirname "$0")/.."

mkdir -p .test-tmp
TEST_TMP=$(mktemp -d "$PWD/.test-tmp/run-XXXXXX")
export TEST_TMP TMPDIR="$TEST_TMP"
# below the ephemeral range (32768 up), outside the ports of the apps
export PORT="${TEST_PORT:-23500}"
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
SUITES=("House-Money" "Validate" "Smoke" "RBAC" "Restart" "E2E" "Calc" "Model" "Apps" "No-Native-Select" "No-Blocking-Resources" "Branding" "BH-Table" "Review" "Review-Data" "Review-Server" "Review2" "Browser" "Browser-Review" "Run-All-Port" "Schema-Upgrade" "Fields" "Lists" "Detail" "Deposits" "Deposit-Locks" "Period-Rules" "Browser-Views" "Rent" "Settlement" "Meters" "Interim" "Estate" "Schema-V4" "Settle-Rules" "Money-Rules" "Repairs" "Release-Guards" "Payment-Checks" "Account-Guards" "Browser-Payments" "Browser-Repairs" "Browser-Delivery" "Browser-WEG" "Browser-Fields" "Browser-Rules" "Browser-Shots" "Server-Fields" "Letter" "Letter-Review" "Statement-Address" "Statement-Mail" "Browser-Modal" "Address-Forwarding" "Documents" "Browser-Documents" "Browser-Steps" "Browser-Items" "Statement-Items" "Ledger-Soll" "Ledger-Payments" "Ledger-Bookings" "Ledger-Routes" "Ledger-Setup" "Ledger-Regression-Money" "Ledger-Regression-Memo" "Ledger-Regression-Rules" "Ledger-Regression-References" "Modules" "Ledger-Regression-UI" "Browser-Ledger" "Adjust-UI" "Adjust-Korrektur" "Browser-Adjust" "Rent-Reminder" "Rent-Once" "Rent-Page" "Rent-Safety" "Rent-Confirm" "Adjust-Calc" "Adjust-Flow" "Adjust-Daily" "Adjust-Review" "Adjust-Review-Rules" "Adjust-Followup" "Adjust-Buttons" "Adjust-Place-Rules" "Advance-Heating" "Ledger-Regression-Payer-Match" "Notice" "Notice-Rules" "Browser-Notice" "Statement-Ship")
FILES=("house-money" "validate" "smoke" "rbac" "restart" "e2e" "calc" "model" "apps" "no-native-select" "no-blocking-resources" "branding" "no-bare-table" "review" "review-data" "review-server" "review2" "browser" "browser-review" "regression-run-all-port" "schema-upgrade" "fields" "lists" "detail" "deposits" "deposit-locks" "period-rules" "browser-views" "rent" "settlement" "meters" "interim" "estate" "schema-v4" "settle-rules" "money-rules" "repairs" "regression-release-guards" "regression-payments" "regression-accounts-deposits" "browser-payments" "browser-repairs" "browser-delivery" "browser-weg" "browser-fields" "browser-rules" "browser-shots-a4" "server-fields" "letter" "regression-letter-review" "statement-address" "statement-mail" "browser-modal" "address-forwarding" "documents" "browser-documents" "browser-steps" "browser-items" "statement-items" "ledger-soll" "ledger-payments" "ledger-bookings" "ledger-routes" "ledger-setup" "regression-ledger-money" "regression-ledger-memo" "regression-ledger-rules" "regression-ledger-references" "modules" "regression-ledger-ui" "browser-ledger" "adjust-ui" "adjust-correct" "browser-adjust" "rent-reminder" "rent-once" "rent-page" "rent-safety" "rent-confirm" "adjust-calc" "adjust-flow" "adjust-daily" "adjust-review" "adjust-review-rules" "adjust-followup" "adjust-buttons" "adjust-place-rules" "regression-advance-heating" "regression-ledger-payer-match" "notice" "notice-rules" "browser-notice" "statement-ship")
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
