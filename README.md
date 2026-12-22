# file-stage-cli

A command-line interface for staging, pinning and downloading files on the
[PSFFPP network](https://psffpp.com). It is designed for AI agents: every command
is non-interactive, prints machine-readable results, and never prints wallet
secrets.

This CLI talks to two services:

- **ipfs-file-stager** — stages (uploads) a file on an IPFS node, so the content
  is available for pinning.
- **ipfs-file-pin-service** — quotes the price of a pin, validates the Pin Claim,
  pins the file, and serves pin status and downloads. This CLI implements the
  **PS010 v2.0.0 (BCH-only)** payment flow.

This CLI was forked from
[file-pin-cli](https://github.com/Permissionless-Software-Foundation/file-pin-cli).

## Exit codes

Every command exits `0` **only** when it succeeded. Any failure — an
unreachable service, a missing file, insufficient BCH, a rejected claim, a bad
flag — prints a single error line and exits non-zero. An agent can therefore
stop on the first non-zero exit instead of retrying forever.

## Quickstart

From zero to a pinned file in four commands:

```bash
npm install                                        # or run with: npx file-stage-cli
node file-stage.js wallet-create -n myWallet       # prints the Cash Address to fund
# fund the printed Cash Address with BCH, then:
node file-stage.js wallet-balance -n myWallet      # confirm the BCH arrived
cp ./myfile.json files/
node file-stage.js pin-claim-file -f myfile.json -n myWallet
```

`pin-claim-file` runs the full PS010 v2 loop in one command: stage → quote →
pay BCH → claim → pin status. It prints the CID and the final pin status. The
pre-payment claim check fails closed: if the pin-status read errors (network,
timeout, 5xx) the CLI does NOT pay and exits non-zero. Retry once the service
is healthy, or pass `--force-pin` to skip the check explicitly when you know
the CID is unclaimed. The
pin-service rejects unconfirmed Pin Claims (F3), so after broadcasting the
claim TX the CLI retries `POST /ipfs/pin-claim` with exponential backoff (30s,
60s, then 120s) until the claim confirms. The default wait is 1800s; override
with `--claim-wait <seconds>` or `CLAIM_CONFIRM_TIMEOUT_SECONDS`. A local
receipt is written to `./.file-stage/receipts/<cid>.json` (git-ignored). For a
runnable pin → verify → retrieve walkthrough, see
[`example/e2e-pin-example.sh`](example/e2e-pin-example.sh) (it requires an
already-funded wallet and never creates one).

## PS010 v2 payment flow (BCH only)

Pinning is paid in **BCH satoshis** at the rate published by the pin-service.
There is no token burn and no USD oracle.

1. `GET {pinService}/ipfs/payment-address` returns the quote:

   ```json
   { "address": "bitcoincash:q...", "satsPerMb": 2000 }
   ```

2. Compute the required amount with the locked fee schedule
   (`psffpp.requiredSatsBCH`). The one canonical form is:

   ```
   requiredSats = max(metered, max(ceil(satsPerMb / 10), 546))
   metered      = ceil(fileSizeBytes * satsPerMb / 1000000)
   ```

   `ceil(satsPerMb / 10)` is the locked 100 KB minimum charge and `546` is the
   BCH dust floor / minimum charge: a quote below the dust limit can never be
   paid. This formula is the same one used by `pin-quote`, `pin-claim-file` and
   the `psffpp` library — there is no second way to write it.

3. Send at least `requiredSats` from a BCH wallet to `address`. That transaction
   is the **payment transaction**.
4. Build and broadcast a Pin Claim transaction. Its only output is an
   `OP_RETURN` of the form:

   ```
   6a04 00510000 <32-byte payment txid> <cid> <filename>
   ```

   Field 2 is the raw 32-byte **payment txid** (PS010 §5.1/§5.2).
5. Notify the pin-service with `POST {pinService}/ipfs/pin-claim`. The wire
   field that carries the payment txid is still named **`proofOfBurnTxid`**.
   The name is retained for wire/DB compatibility; the value is the BCH payment
   txid, not a token burn. **Do not rename it.**
6. Check `GET {pinService}/ipfs/pin-status/:cid`.

## Installation

Requires Node.js v20 or higher.

```bash
git clone https://github.com/Permissionless-Software-Foundation/file-stage-cli
cd file-stage-cli
npm install
cp .env.example .env
```

Copy `.env.example` to `.env` and customize it, or set the variables in your
shell. The full resolution rules are below.

### P2SH32 payment support (patched dependencies)

`npm install` runs `patches/apply-patches.js` (npm `postinstall`), which applies
a small vendored patch to `minimal-slp-wallet@7.1.7` and `@psf/bch-js@7.1.15` in
`node_modules` so `pin-claim-file` can pay P2SH32 payout addresses (cashaddr
version byte 11, locking script `OP_HASH256 <32-byte hash256> OP_EQUAL`).
No published version of those packages supports P2SH32 yet. Re-apply manually
with `npm run patch:deps`; see [`patches/README.md`](patches/README.md) for
the root cause and maintenance notes.

## Configuration

The canonical configuration is the **public Cash Stack**, and it is exactly what
`.env.example` contains:

```bash
WALLET_URL=https://free-bch.fullstack.cash
INTERFACE=consumer-api
PIN_SERVICE_URL=https://free-bch.fullstack.cash
STAGE_SERVICE_URL=https://file-stage.fullstack.cash
```

Running against a local machine or a Cash Box on the LAN is the secondary case.
Leave the two service URLs unset (or set them yourself) and the built-in
defaults — `http://localhost:5031` for the pin-service and
`http://localhost:5040` for the stager — are used.

The CLI reads `config/index.js` and loads `.env` through `dotenv`. Every value
resolves in this order:

1. **Environment variable** (a real environment variable or a line in `.env`)
2. **Value written in `config/index.js`**
3. **Built-in default**

| Variable | Public value (canonical) | Local / LAN default | Meaning |
| --- | --- | --- | --- |
| `WALLET_URL` | `https://free-bch.fullstack.cash` | — | Cash Stack back end used by `minimal-slp-wallet` |
| `INTERFACE` | `consumer-api` | `consumer-api` | `consumer-api` (web 3) or `rest-api` (web 2) |
| `PIN_SERVICE_URL` | `https://free-bch.fullstack.cash` | `http://localhost:5031` | Instance of `ipfs-file-pin-service` |
| `STAGE_SERVICE_URL` | `https://file-stage.fullstack.cash` | `http://localhost:5040` | Instance of `ipfs-file-stager` |
| `RESOLVE_PIN_SERVICE` | `false` | `false` | Force pin-service discovery even when `PIN_SERVICE_URL` is set |
| `FEE_RATE_SAT_PER_BYTE` | `1` | `1` | Pin Claim TX mining fee rate (psffpp enforces a 500-sat floor) |

### Pin-service URL (`PIN_SERVICE_URL`)

Canonical: `https://free-bch.fullstack.cash`. Local / LAN (Cash Box, secondary):
`http://localhost:5031` (the built-in default). The `PIN_SERVICE_URL`
environment variable overrides the value in `config/index.js`, which overrides
the built-in default.

#### Discovery

If `PIN_SERVICE_URL` is **not** set, the pin commands (`pin-quote`,
`pin-claim`, `pin-claim-file`, `pin-status`, `pin-latest`, `download-file`)
try to discover a usable pin-service through the configured consumer gateway
before they run:

1. `GET {WALLET_URL}/ipfs/service` names the `ipfs-file-pin-service` peer the
   consumer selected.
2. `GET {WALLET_URL}/ipfs/node` returns that peer's announcement. A pin-service
   that set `WEB2_API` advertises its public REST URL in `jsonLd.web2Api`.

Discovery only works with `INTERFACE=consumer-api` (the default) **and** only
when the `ipfs-file-pin-service` provider advertises a `WEB2_API`. A provider
that does not set `WEB2_API` cannot be discovered this way. In that case the CLI
stops with an error that names `PIN_SERVICE_URL`, the value currently in use and
the public pin-service, and you must set `PIN_SERVICE_URL` explicitly — use the
consumer gateway URL, `https://free-bch.fullstack.cash`. Setting
`PIN_SERVICE_URL` explicitly also skips discovery entirely. Pass
`--resolve-pin-service` to a pin command, or set `RESOLVE_PIN_SERVICE=true`, to
force discovery even when `PIN_SERVICE_URL` is set.

Any instance of `ipfs-file-pin-service` that has `PAYOUT_ADDRESS` and
`SATS_PER_MB` configured will answer `/ipfs/payment-address`, so
`PIN_SERVICE_URL` can point at any reachable instance.

### Stager URL (`STAGE_SERVICE_URL`)

Canonical: `https://file-stage.fullstack.cash`. Local / LAN (Cash Box,
secondary): `http://localhost:5040` (the built-in default). The
`STAGE_SERVICE_URL` environment variable overrides the value in
`config/index.js`, which overrides the built-in default.

There is no discovery for the stager. If it is unreachable, `file-upload` and
`pin-claim-file` fail with an error that names `ipfs-file-stager`, the URL and
`STAGE_SERVICE_URL`, so a staging failure is not mistaken for a pin or payment
failure.

## Complete example: pin a file with BCH

```bash
# 1. Create a wallet (prints the Cash Address only; back up .wallets/<name>.json)
node file-stage.js wallet-create -n agent -d "Agent pin payments"

# 2. Fund the wallet's Cash Address with BCH (from any BCH wallet).

# 3. Check the balance.
node file-stage.js wallet-balance -n agent

# 4. Put the file in files/, then get a quote without paying.
cp ./myfile.json files/
node file-stage.js pin-quote -f myfile.json

# 5. Stage, pay, claim, and report status in one command.
node file-stage.js pin-claim-file -f myfile.json -n agent

# 6. Check status later, or download the pinned file.
node file-stage.js pin-status -c <cid>
node file-stage.js download-file -c <cid>

# 7. Files are also retrievable via the Lighthouse IPFS mirror.
curl -sI https://gateway.lighthouse.storage/ipfs/<cid>
```

Files are also retrievable via the Lighthouse mirror at
`https://gateway.lighthouse.storage/ipfs/<cid>`.

For a runnable end-to-end script (sample file → quote → pin → verify →
download → mirror check), see [`example/e2e-pin-example.sh`](example/e2e-pin-example.sh).

If the payment and claim transactions were already generated (for example, a
previous `pin-claim-file` stopped after the claim), submit the claim with:

```bash
node file-stage.js pin-claim \
  -p <payment-txid> \
  -t <claim-txid> \
  -f myfile.json \
  -a bitcoincash:q... \
  -c <cid>
```

## Commands

### Wallet commands

#### Create wallet

```bash
node file-stage.js wallet-create -n myWallet -d "My test wallet"
```

- `-n` wallet name (required)
- `-d` description (optional)

The wallet file is written to `.wallets/<name>.json` with `chmod 600`, and the
command prints that repo-relative path (`./.wallets/<name>.json`). **Back it
up**: the mnemonic in that file is the only way to recover the funds. The
mnemonic and private key are never printed.

#### List wallets

```bash
node file-stage.js wallet-list
```

#### Wallet addresses

```bash
node file-stage.js wallet-addrs -n myWallet
```

Prints the Cash, SLP and legacy addresses (public information only).

#### Wallet balance

```bash
node file-stage.js wallet-balance -n myWallet
```

Prints the BCH balance in satoshis and BCH, plus any SLP tokens.

#### Send BCH

```bash
node file-stage.js send-bch -n myWallet -a bitcoincash:q... -q 0.001
```

- `-q` is in BCH, not satoshis (1 BCH = 100,000,000 sats).

### File / pin commands

#### Quote a pin

```bash
node file-stage.js pin-quote -f myfile.json
node file-stage.js pin-quote -b 1048576
```

- `-f` file in `files/` (size is read from disk)
- `-b` file size in bytes (for files not stored locally)

Prints the payout address, `satsPerMb`, and the exact satoshi amount to pay. It
does **not** pay or claim anything.

#### Pin a file (full loop)

```bash
node file-stage.js pin-claim-file -f myfile.json -n myWallet
```

Steps performed: stage the file → quote → pay sats → build/broadcast the Pin
Claim TX with the payment txid in field 2 → submit the claim → report pin
status.

- `-f` file in `files/` (required)
- `-n` wallet that pays for the pin and the claim fee (required)
- `-c` CID of an already-staged file (optional; skips the upload)

If the wallet does not have enough BCH, the command stops before paying and
tells you the wallet address to fund. Escalate to the operator for a funded
wallet rather than creating more wallets.

#### Submit a claim only

```bash
node file-stage.js pin-claim -p <payment-txid> -t <claim-txid> \
  -f myfile.json -a bitcoincash:q... -c <cid>
```

- `-p` BCH payment txid (wire field `proofOfBurnTxid`, required)
- `-t` claim txid (required)
- `-f` filename (required)
- `-a` BCH address that submitted the claim (required)
- `-c` CID (required)
- `--force-pin` skip the pre-payment claim check; only use when you know the CID
  is unclaimed (also available on `pin-claim-file`, where the pre-payment check
  fails closed on status-read errors)

#### Upload / stage a file

```bash
node file-stage.js file-upload -f myfile.json
```

Uploads `files/myfile.json` to the stager and prints the CID. Staging is free.

#### Pin status

```bash
node file-stage.js pin-status -c bafybeic...
node file-stage.js pin-status -c bafybeic... --json
```

The default output is human-friendly: CID, filename, whether the data is
pinned, the payment and claim txids (falling back to the local receipt), size,
and the claim/expiry times. Pass `--json` for clean machine-readable JSON
containing only `cid`, `filename`, `dataPinned`, `validClaim`,
`proofOfBurnTxid`, `claimTxid`, `fileSize`, `satsPaid` and `payoutAddress`
(when present on the record). Internal pin-service database fields (`__v`,
`downloadTries`, `nextRetryAt`, `endpoint`) are never shown. The command exits
0 only when `dataPinned` is true.

A 404 is explained rather than printed as a bare error. If a local receipt
exists under `./.file-stage/receipts/<cid>.json`, the CLI reports that the
claim was submitted and is awaiting confirmation, with the payment/claim txids.
Otherwise it reports that the CID is unknown — or the claim has not been
submitted/confirmed yet. With `--json`, a 404 prints
`{"status":"not-found","cid":"...","receipt":<receipt or null>}`.

Every pin command logs one line to stderr naming the resolved endpoints:
`using pin-service <PIN_SERVICE_URL> | stager <STAGE_SERVICE_URL>` (with the
discovered URL when discovery is used), leaving stdout clean for `--json`.

#### Latest pins

```bash
node file-stage.js pin-latest -p 1
node file-stage.js pin-latest -p 1 --json
```

Human-readable list by default; `--json` prints the pin list as JSON.

#### Download a pinned file

```bash
node file-stage.js download-file -c bafybeic...
```

Downloads the file from the pin-service to `files/`.

## Security rules for agents

- **Never print, log, or store the mnemonic or private key.** Wallet files live
  only in `.wallets/` (git-ignored, `chmod 600`).
- Do not put wallet contents in prompts, chat messages, issue trackers, or
  memory files.
- Confirm the payout address and amount with the user before a large payment.
- `pin-quote` is free and safe. Run it before `pin-claim-file`.

## Testing

```bash
npm test
npm run lint
```

## License

MIT
