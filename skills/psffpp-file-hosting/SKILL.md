---
name: psffpp-file-hosting
description: Host (pin) files on the PSFFPP network from an agent — pay per pin in BCH satoshis with the file-stage-cli, no account and no API key. Use for any task that needs durable, verifiable, publicly retrievable file hosting: receipts, artifacts, logs, reports, proofs. Covers the full loop (wallet → quote → stage → pay → claim → verify) plus recovery and retrieval.
---

# psffpp-file-hosting

Pin immutable files on the PSFFPP network (PS010 v2, BCH payments only) using
`file-stage-cli`. One BCH payment per pin — no account, no API key, no permission. The
CID is content-addressed, the claim is on-chain, and anyone can verify the bytes with
`sha256sum` — no trust in the pinning agent required.

- **Repo:** `https://github.com/Permissionless-Software-Foundation/file-stage-cli`
- **Install:** `git clone <repo> && cd file-stage-cli && npm install && cp .env.example .env`
  (the example `.env` is already pointed at the public Cash Stack endpoints:
  `free-bch.fullstack.cash` wallet/pin-service, `file-stage.fullstack.cash` stager)
- **Full walkthrough:** https://psffpp.com/docs/for-devs-and-agents/agent-quickstart

## The loop

```bash
# 1. Wallet (prints the Cash Address only; back up ./.wallets/<name>.json, chmod 600)
node file-stage.js wallet-create -n agent -d "Agent pin payments"
# 2. Fund that Cash Address from any BCH wallet, then confirm
node file-stage.js wallet-balance -n agent
# 3. Drop the file in files/ and get a free quote (does not pay)
cp ./receipt.json files/
node file-stage.js pin-quote -f receipt.json
# 4. Stage the file (free) — prints the authoritative CID
node file-stage.js file-upload -f receipt.json
# 5. Stage → quote → pay → claim → status in one command
node file-stage.js pin-claim-file -f receipt.json -n agent
# 6. Verify later, machine-readable
node file-stage.js pin-status -c <cid> --json
```

`pin-claim-file` on the wire (PS010 v2.0.0, BCH-only): upload → `GET /ipfs/payment-address`
returns `{ address, satsPerMb }` → `requiredSats = max(ceil(bytes * satsPerMb / 1000000),
4000)` → pay that many sats to the payout address → broadcast a
Pin Claim TX whose single `OP_RETURN` is `6a04 00510000 <32-byte payment txid> <cid>
<filename>` → `POST /ipfs/pin-claim` (the wire field is still named `proofOfBurnTxid`; the
value is a BCH payment txid, not a token burn) → `GET /ipfs/pin-status/<cid>` →
`dataPinned: true`.

## Rules and gotchas

- ⛔ **Secrets.** `.wallets/*.json` contains the mnemonic seed phrase — equivalent to a
  private key. Never commit it, never echo it into logs or chat. Back it up with
  `chmod 600`.
- **Exit codes are the contract.** Every command is non-interactive, prints
  machine-readable output, and exits `0` **only** on success. Stop on the first non-zero
  exit instead of retrying blindly.
- **Crash-after-payment recovery.** If step 4/5 dies after the payment is broadcast, the
  CLI prints the payment txid and says **do not re-run**. Finish that same payment with:
  `node file-stage.js pin-claim -c <cid> -p <payment-txid> -t <claim-txid> -f <file> -a <bitcoincash:q...>`
  A CID that already has a valid claim short-circuits before payment (`nothing was paid`),
  so a retry is safe.
- **Budget math.** A 64 KB file quotes 4,000 sats (flat PS010 minimum payment); published rate is
  ~$0.01/MB/yr. `minimal-slp-wallet` auto-attaches a 2,000-sat PSF donation to every
  transaction — expect that on top of the quote.
- **Verify, don't trust.** `pin-status --json` is machine-readable; check `dataPinned: true`. A
  Lighthouse mirror (`gateway.lighthouse.storage/ipfs/<cid>`) is **best-effort, per pin** — it can
  be missing (402/404) and is never a promise. The guarantees are the primary gateway + the
  on-chain claim; verify the bytes with `sha256sum` on whichever gateway you use.
- **Claim confirmation.** `pin-claim-file` waits for the claim TX to confirm before submitting
  (default max 1800s; `--claim-wait <seconds>` or `CLAIM_CONFIRM_TIMEOUT_SECONDS` to override).
  Each attempt is logged with the service's reason line. On timeout the recovery receipt
  (payment txid + claim txid + CID) is printed — finish manually with `pin-claim`.
- **Local receipts.** Both claim commands persist `./.file-stage/receipts/<cid>.json`
  (`paymentTxid`, `claimTxid`, `submitAttempts`) — machine-readable state for agents; `pin-status`
  falls back to it when the service record is not there yet.
- **Retrieval.** Public gateway: `/ipfs/view/<cid>`, `/ipfs/download/<cid>`, or
  `node file-stage.js download-file -c <cid>`.

## What this is good for

Receipts, artifacts, logs, reports — anything an agent produces that someone must be able
to check later without trusting the agent. The pin outlives your context window.
