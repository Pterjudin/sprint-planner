#!/bin/sh
# Browser tests on desktop and phone, two halves each, all at the same time.
# Each half has its own demo and database.
set -eu
run() {
  name="$1-$2"
  stack="planner-e2e-$name"
  export PORT="$3" DB_PORT="$4"
  docker compose -p "$stack" up -d --wait >"test-results/$name-stack.txt" 2>&1
  status=0
  E2E_URL="http://localhost:$PORT" \
    E2E_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:$DB_PORT/planner" \
    pnpm exec playwright test --project "$1" --shard "$2/2" --output "test-results/$name" || status=$?
  [ "$status" = 0 ] || docker compose -p "$stack" logs --no-log-prefix app | tail -40
  docker compose -p "$stack" down -v >/dev/null 2>&1
  return "$status"
}
mkdir -p test-results
export COMPOSE_BAKE=true
# The first build fills the cache, so the others only add a name.
for stack in desktop-1 desktop-2 phone-1 phone-2; do
  docker compose -p "planner-e2e-$stack" build --quiet
done
run desktop 1 3121 54341 & a=$!
run desktop 2 3122 54342 & b=$!
run phone 1 3123 54343 & c=$!
run phone 2 3124 54344 & d=$!
failed=0
for job in "$a" "$b" "$c" "$d"; do wait "$job" || failed=1; done
exit "$failed"
