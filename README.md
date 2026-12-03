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

## PS010 v2 payment flow (BCH only)

Pinning is paid in **BCH satoshis** at the rate published by the pin-service.
There is no token burn and no USD oracle.

1. `GET {pinService}/ipfs/payment-address` returns the quote:

   ```json
   { "address": "bitcoincash:q...", "satsPerMb": 2000 }
   ```

2. Compute the required amount with the locked fee schedule
   (`psffpp.requiredSatsBCH`):

   ```
   requiredSats = max(
     ceil(fileSizeBytes * satsPerMb / 1000000),   // metered
     max(ceil(satsPerMb / 10), 546)               // 100 KB minimum, 546-sat dust floor
   )
   ```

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

## Configuration

The CLI reads `config/index.js` and loads `.env` through `dotenv`. Every value
resolves in this order:

1. **Environment variable** (a real environment variable or a line in `.env`)
2. **Value written in `config/index.js`**
3. **Built-in default**

| Variable | Default | Meaning |
| --- | --- | --- |
| `WALLET_URL` | `https://free-bch.fullstack.cash` | Cash Stack back end used by `minimal-slp-wallet` |
| `INTERFACE` | `consumer-api` | `consumer-api` (web 3) or `rest-api` (web 2) |
| `PIN_SERVICE_URL` | `http://localhost:5031` | Instance of `ipfs-file-pin-service` |
| `STAGE_SERVICE_URL` | `http://localhost:5040` | Instance of `ipfs-file-stager` |
| `RESOLVE_PIN_SERVICE` | `false` | Force pin-service discovery even when `PIN_SERVICE_URL` is set |
| `FEE_RATE_SAT_PER_BYTE` | `1` | Pin Claim TX mining fee rate (psffpp enforces a 500-sat floor) |

### Pin-service URL (`PIN_SERVICE_URL`)

Default: `http://localhost:5031`. The `PIN_SERVICE_URL` environment variable
overrides the value in `config/index.js`, which overrides the built-in default.

If `PIN_SERVICE_URL` is **not** set, the pin commands (`pin-quote`,
`pin-claim`, `pin-claim-file`, `pin-status`, `pin-latest`, `download-file`)
try to discover a usable pin-service through the configured consumer gateway
before they run:

1. `GET {WALLET_URL}/ipfs/service` names the `ipfs-file-pin-service` peer the
   consumer selected.
2. `GET {WALLET_URL}/ipfs/node` returns that peer's announcement. A pin-service
   that set `WEB2_API` advertises its public REST URL in `jsonLd.web2Api`.

Discovery only works with `INTERFACE=consumer-api` (the default). If it fails
— the consumer is down, no pin-service provider has been discovered, or the
provider did not set `WEB2_API` — the CLI stops with an error that names
`PIN_SERVICE_URL` and the current default, instead of a confusing downstream
connection error. Set `PIN_SERVICE_URL` explicitly to skip discovery. Pass
`--resolve-pin-service` to a pin command, or set `RESOLVE_PIN_SERVICE=true`, to
force discovery even when `PIN_SERVICE_URL` is set.

A production pin-service can also be used by pointing `PIN_SERVICE_URL` at it
(e.g. `https://pin.fullstack.cash`). Any instance of `ipfs-file-pin-service`
that has `PAYOUT_ADDRESS` and `SATS_PER_MB` configured will answer
`/ipfs/payment-address`.

### Stager URL (`STAGE_SERVICE_URL`)

Default: `http://localhost:5040`. The `STAGE_SERVICE_URL` environment variable
overrides the value in `config/index.js`, which overrides the built-in default.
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
```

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

The wallet file is written to `.wallets/<name>.json` with `chmod 600`. **Back it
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

#### Upload / stage a file

```bash
node file-stage.js file-upload -f myfile.json
```

Uploads `files/myfile.json` to the stager and prints the CID. Staging is free.

#### Pin status

```bash
node file-stage.js pin-status -c bafybeic...
```

#### Latest pins

```bash
node file-stage.js pin-latest -p 1
```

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
