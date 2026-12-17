#!/usr/bin/env bash
#
# End-to-end example for file-stage-cli:
#   create a sample file -> quote -> pin (pays BCH) -> verify status ->
#   download -> third-party Lighthouse mirror check.
#
# SAFETY: this script NEVER creates a wallet and NEVER spends BCH on its own.
# It requires the name of an EXISTING, PRE-FUNDED wallet, passed as $1 or via
# the WALLET_NAME environment variable. If that wallet is missing or has no
# BCH, the script prints the wallet's funding address and exits without paying.
#
# Usage:
#   ./example/e2e-pin-example.sh <wallet-name>
#   WALLET_NAME=<wallet-name> ./example/e2e-pin-example.sh
#
# Prepare the wallet yourself first (once):
#   node file-stage.js wallet-create -n <wallet-name>
#   # fund the printed Cash Address with BCH
#
# Requires: Node.js v20 or higher, npm install already run, curl.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"

WALLET="${1:-${WALLET_NAME:-}}"

if [ -z "$WALLET" ]; then
  echo "Usage: $0 <wallet-name>" >&2
  echo "       WALLET_NAME=<wallet-name> $0" >&2
  echo "" >&2
  echo "Pass the name of an existing, pre-funded wallet. This example never" >&2
  echo "creates a wallet or spends BCH without one." >&2
  exit 1
fi

# Check that the wallet exists. Do not create one: spending must be explicit.
if ! ADDRS_OUTPUT="$(node file-stage.js wallet-addrs -n "$WALLET" 2>&1)"; then
  echo "Wallet '$WALLET' could not be read." >&2
  echo "$ADDRS_OUTPUT" >&2
  echo "" >&2
  echo "Create it yourself first: node file-stage.js wallet-create -n $WALLET" >&2
  exit 1
fi

ADDRESS="$(printf '%s\n' "$ADDRS_OUTPUT" | awk -F': ' '/Cash Address/ {print $2; exit}')"
echo "Wallet:          $WALLET"
echo "Funding address: $ADDRESS"

# Check the balance before doing anything else. A zero balance gets a clear
# funding message and a non-zero exit; nothing is staged or paid.
BALANCE_OUTPUT="$(node file-stage.js wallet-balance -n "$WALLET")"
BALANCE_SATS="$(printf '%s\n' "$BALANCE_OUTPUT" | awk '/BCH balance:/ {print $3; exit}')"

if [ -z "$BALANCE_SATS" ] || [ "$BALANCE_SATS" -le 0 ]; then
  echo "" >&2
  echo "Wallet '$WALLET' has no BCH to pay for a pin." >&2
  echo "Fund this address with BCH, then re-run this script:" >&2
  echo "  $ADDRESS" >&2
  exit 1
fi

echo "Balance:         $BALANCE_SATS sats"

# 1. Create a tiny sample file and copy it into files/.
SAMPLE_NAME="e2e-example-$(date +%s).json"
SAMPLE_SOURCE="$REPO_DIR/$SAMPLE_NAME"
SAMPLE_FILE="$REPO_DIR/files/$SAMPLE_NAME"

LOG_FILE="$(mktemp)"
cleanup () {
  rm -f "$LOG_FILE" "$SAMPLE_SOURCE"
}
trap cleanup EXIT

cat > "$SAMPLE_SOURCE" <<EOF
{
  "example": "file-stage-cli e2e",
  "createdAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "note": "Pinned and retrieved by example/e2e-pin-example.sh"
}
EOF

cp "$SAMPLE_SOURCE" "$SAMPLE_FILE"
echo ""
echo "Sample file:     files/$SAMPLE_NAME"

# 2. Get a free quote for the pin (does not pay).
echo ""
echo "== Quote =="
QUOTE_OUTPUT="$(node file-stage.js pin-quote -f "$SAMPLE_NAME")"
printf '%s\n' "$QUOTE_OUTPUT"

REQUIRED_SATS="$(printf '%s\n' "$QUOTE_OUTPUT" | awk '/Pay:/ {print $2; exit}')"
if [ -n "$REQUIRED_SATS" ] && [ "$BALANCE_SATS" -lt "$REQUIRED_SATS" ]; then
  echo "" >&2
  echo "Wallet '$WALLET' has $BALANCE_SATS sats but the pin costs $REQUIRED_SATS sats." >&2
  echo "Fund this address with BCH, then re-run this script:" >&2
  echo "  $ADDRESS" >&2
  exit 1
fi

# 3. Stage, quote, pay, claim, and report status in one command.
echo ""
echo "== Pin (stage -> pay -> claim -> status) =="
node file-stage.js pin-claim-file -f "$SAMPLE_NAME" -n "$WALLET" | tee "$LOG_FILE"

CID="$(awk '/^CID:/ {print $2; exit}' "$LOG_FILE")"
if [ -z "$CID" ]; then
  echo "Could not determine the CID from pin-claim-file output." >&2
  exit 1
fi

# 4. Verify the pin status.
echo ""
echo "== Verify: pin-status -c $CID =="
node file-stage.js pin-status -c "$CID"

# 5. Retrieve the file from the pin-service.
echo ""
echo "== Retrieve: download-file -c $CID =="
rm -f "$SAMPLE_FILE"
node file-stage.js download-file -c "$CID"

if [ -f "$SAMPLE_FILE" ] && cmp -s "$SAMPLE_SOURCE" "$SAMPLE_FILE"; then
  echo "Retrieved file matches the original: files/$SAMPLE_NAME"
else
  echo "Retrieved file is missing or does not match the original." >&2
  exit 1
fi

# 6. Third-party retrieval: the same CID is mirrored at the Lighthouse IPFS
# gateway. This mirrors pins recorded on the PSFFPP network.
echo ""
echo "== Third-party mirror: Lighthouse =="
echo "  curl -sI https://gateway.lighthouse.storage/ipfs/$CID"
STATUS_LINE="$(curl -sI "https://gateway.lighthouse.storage/ipfs/$CID" | sed -n '1p' || true)"
echo "  $STATUS_LINE"

echo ""
echo "Done. CID: $CID"
