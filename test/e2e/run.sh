#!/usr/bin/env bash
# The node in a real n8n, against the fake API. Builds dist, serves the
# fake API on 127.0.0.1:5690 (n8n's task broker takes 5679), then in the
# n8n image (pinned below): loads dist as a custom extension, imports
# test/e2e/credentials.json (a fake
# key for the fake API) and workflow.json, runs the workflow once with
# `n8n execute`, and hands the run data and the requests the fake API saw
# to test/e2e/check.js.
#   bash test/e2e/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
IMAGE=${N8N_IMAGE:-docker.n8n.io/n8nio/n8n:2.49.9@sha256:ad0b4e4601b7bdc1bcf21aa19532001536e6db37410854a5bd8558351f08eeea}
WORK=$(mktemp -d)
trap 'kill "$FAKE" 2>/dev/null || true; rm -rf "$WORK"' EXIT

npx n8n-node build >/dev/null
REQUESTS_OUT="$WORK/requests.jsonl" PORT=5690 node test/e2e/serve-fake-api.js >"$WORK/fake.log" 2>&1 &
FAKE=$!
# Wait for this server's own "listening" line. A port already taken
# (another run, or n8n itself) makes it exit, and the run stops here.
for _ in $(seq 1 50); do
	grep -q '^fake API on ' "$WORK/fake.log" && break
	kill -0 "$FAKE" 2>/dev/null || break
	sleep 0.1
done
grep -q '^fake API on ' "$WORK/fake.log" || { echo "the fake API did not start:"; cat "$WORK/fake.log"; exit 1; }

# n8n runs as the caller's uid, so the trap can remove everything it
# writes in its user folder (GitHub's runner is uid 1001, the image's
# node user 1000).
mkdir -p "$WORK/n8n"

docker run --rm --network host --user "$(id -u):$(id -g)" -e HOME=/n8n \
	-e N8N_CUSTOM_EXTENSIONS=/custom \
	-e N8N_USER_FOLDER=/n8n \
	-e N8N_ENCRYPTION_KEY=e2e-only-not-a-secret \
	-e N8N_DIAGNOSTICS_ENABLED=false \
	-e N8N_VERSION_NOTIFICATIONS_ENABLED=false \
	-v "$PWD/dist:/custom/motorbay:ro" \
	-v "$PWD/test/e2e:/work:ro" \
	-v "$WORK/n8n:/n8n" \
	--entrypoint sh "$IMAGE" -c '
		n8n import:credentials --input=/work/credentials.json >/dev/null &&
		n8n import:workflow --input=/work/workflow.json >/dev/null &&
		n8n execute --id=mbe2ewf000000001 --rawOutput
	' >"$WORK/run.out" 2>"$WORK/run.err" || { echo "n8n run failed:"; tail -n 30 "$WORK/run.err"; tail -n 30 "$WORK/run.out"; exit 1; }

node test/e2e/check.js "$WORK/run.out" "$WORK/requests.jsonl"
