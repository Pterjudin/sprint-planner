#!/bin/sh
# Browser tests on desktop and phone at the same time, each with its own demo and database.
set -eu
run() {
  export PORT="$2" DB_PORT="$3"
  docker compose -p "planner-e2e-$1" up -d --wait >"test-results/$1-stack.txt" 2>&1
  status=0
  E2E_URL="http://localhost:$PORT" \
    E2E_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:$DB_PORT/planner" \
    pnpm exec playwright test --project "$1" --output "test-results/$1" || status=$?
  [ "$status" = 0 ] || docker compose -p "planner-e2e-$1" logs --no-log-prefix app | tail -40
  docker compose -p "planner-e2e-$1" down -v >/dev/null 2>&1
  return "$status"
}
mkdir -p test-results
export COMPOSE_BAKE=true
docker compose -p planner-e2e-desktop build --quiet
docker compose -p planner-e2e-phone build --quiet
run desktop 3121 54341 & desktop=$!
run phone 3122 54342 & phone=$!
failed=0
wait "$desktop" || failed=1
wait "$phone" || failed=1
exit "$failed"
