#!/usr/bin/env bash
# Promote HEAD to the team's /exec URL. Every run burns one of the script's
# 200 lifetime versions, so use `clasp push -f` + the /dev URL for daily work
# and run this only when a batch is ready for Tanner.
#
# Usage: ./deploy.sh "v1.0.1 - what changed"          # the app (runs as each signed-in person)
#        ./deploy.sh --hook "what changed in quo.gs"   # the "Quo webhook" deployment only
#
# Why two deployments: since v0.19.0 the app executes as the signed-in user so
# Tanner's emails leave from his own mailbox. Quo's server is nobody, so its
# posts need a deployment that executes as the owner with access Anyone. A
# deployment's execute-as/access come from the manifest of the version it
# pins, so --hook swaps the manifest, pushes, deploys, then puts it back and
# pushes again (so /dev keeps running as the signed-in person). Run --hook only
# when the Quo code changed; the webhook keeps working on its old version
# otherwise. Its id lives in .hook-deployment-id (git-ignored).
set -euo pipefail
cd "$(dirname "$0")"
MODE=app
if [ "${1:-}" = "--hook" ]; then MODE=hook; shift; fi
DESC="${1:-$(git log -1 --pretty=%s 2>/dev/null || echo deploy)}"
MANIFEST=src/appsscript.json

if [ "$MODE" = "app" ]; then
  echo "== clasp push"; clasp push -f
  DEPLOYMENT_ID=$(clasp deployments | grep -E '^- [A-Za-z0-9_-]+ @[0-9]+' | head -n 1 | awk '{print $2}')
  if [ -z "$DEPLOYMENT_ID" ]; then
    echo "== first deployment"; clasp deploy -d "$DESC"
  else
    echo "== updating $DEPLOYMENT_ID"; clasp deploy -i "$DEPLOYMENT_ID" -d "$DESC"
  fi
  clasp deployments
  exit 0
fi

# --hook: the webhook deployment runs as the deploying account, open to anyone (token-gated in code)
cp "$MANIFEST" "$MANIFEST.bak"
restore() { mv -f "$MANIFEST.bak" "$MANIFEST"; echo "== manifest restored; clasp push"; clasp push -f >/dev/null || echo "!! clasp push failed after restoring the manifest; run: clasp push -f"; }
trap restore EXIT
sed -i.tmp -e 's/"access": "DOMAIN"/"access": "ANYONE_ANONYMOUS"/' -e 's/"executeAs": "USER_ACCESSING"/"executeAs": "USER_DEPLOYING"/' "$MANIFEST" && rm -f "$MANIFEST.tmp"
grep -q ANYONE_ANONYMOUS "$MANIFEST" || { echo "!! manifest swap failed"; exit 1; }
echo "== clasp push (webhook manifest)"; clasp push -f
if [ -s .hook-deployment-id ]; then
  HOOK_ID=$(cat .hook-deployment-id)
  echo "== updating webhook deployment $HOOK_ID"; clasp deploy -i "$HOOK_ID" -d "Quo webhook: $DESC"
else
  echo "== creating the webhook deployment"
  OUT=$(clasp deploy -d "Quo webhook: $DESC" | tee /dev/tty)
  HOOK_ID=$(echo "$OUT" | grep -oE '(AKfy[A-Za-z0-9_-]+)' | head -n 1 || true)
  if [ -n "$HOOK_ID" ]; then echo "$HOOK_ID" > .hook-deployment-id; echo "== saved id to .hook-deployment-id";
  else echo "!! could not read the new deployment id; copy it from the list below into .hook-deployment-id"; fi
fi
clasp deployments
echo
echo "Webhook URL = https://script.google.com/macros/s/$HOOK_ID/exec  → paste on Settings → Quo → Where Quo posts, then Register."
