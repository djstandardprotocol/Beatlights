#!/bin/sh
# Runs every test that does not need real hardware. From the repo folder:  npm test   (or: sh test/run_all.sh)
cd "$(dirname "$0")/.." || exit 1
fail=0
run() { echo; echo "== $*"; "$@" || fail=1; }
run node test/profiles_test.js
run node test/geometry_test.js
run node test/safety_test.js
run python3 -I test/server_test.py
if python3 -c 'import playwright' 2>/dev/null; then
  run python3 -I test/ui_test.py
else
  echo; echo "== skipping test/ui_test.py (needs:  pip install playwright && playwright install chromium)"
fi
echo
[ $fail = 0 ] && echo "ALL TESTS PASSED" || echo "SOME TESTS FAILED"
exit $fail
