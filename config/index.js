/*
  Configure your CLI app with these settings.
  Modify these values to suite your needs.

  More info at https://CashStack.info

  Resolution order for every value below:
    1. Environment variable (or .env file)
    2. Value written in this file
    3. Built-in default in this file

  The canonical configuration is the public Cash Stack:

    PIN_SERVICE_URL=https://free-bch.fullstack.cash
    STAGE_SERVICE_URL=https://file-stage.fullstack.cash

  A local machine or a Cash Box on the LAN is the secondary case, using the
  built-in defaults http://localhost:5031 (pin-service) and
  http://localhost:5040 (stager).

  PIN_SERVICE_URL is the URL of an ipfs-file-pin-service. When it is not set,
  the CLI can try to discover one through the configured consumer gateway
  (WALLET_URL with INTERFACE=consumer-api). See src/lib/pin-service-resolver.js
  and the CONFIGURATION section of README.md. Set RESOLVE_PIN_SERVICE=true (or
  pass --resolve-pin-service to a pin command) to force discovery even when
  PIN_SERVICE_URL is set.
*/

// Load environment variables from .env file
import 'dotenv/config'

// Built-in defaults. Keep these in sync with README.md and .env.example.
export const DEFAULT_PIN_SERVICE_URL = 'http://localhost:5031'
export const DEFAULT_STAGE_SERVICE_URL = 'http://localhost:5040'

// Preserve whether PIN_SERVICE_URL was supplied, so the CLI can distinguish
// "the operator chose localhost:5031" from "nobody configured a pin-service".
const pinServiceUrl = process.env.PIN_SERVICE_URL

const config = {
  // The REST URL for the server used by minimal-slp-wallet.
  // Can be overridden by WALLET_URL environment variable
  walletUrl: process.env.WALLET_URL || 'https://free-bch.fullstack.cash',

  // consumer-api = web 3 Cash Stack (ipfs-bch-wallet-consumer)
  // rest-api = web 2 Cash Stack (bch-api)
  // Can be overridden by INTERFACE environment variable
  interface: process.env.INTERFACE || 'consumer-api',

  // The URL for an instance of ipfs-file-pin-service.
  // The canonical public deployment is https://free-bch.fullstack.cash; the
  // default below (http://localhost:5031) is the local / LAN (Cash Box) case.
  // This is the service that quotes the BCH payment (PS010 v2
  // /ipfs/payment-address), validates the Pin Claim (/ipfs/pin-claim), reports
  // pin status (/ipfs/pin-status/:cid), lists pins (/ipfs/pins/:page) and
  // serves pinned files (/ipfs/download/:cid).
  //
  // Resolution order:
  //   1. PIN_SERVICE_URL environment variable (or .env)
  //   2. the value below
  //   3. DEFAULT_PIN_SERVICE_URL (http://localhost:5031)
  //
  // pinServiceExplicit records whether step 1 happened. When it did not, a
  // pin command tries to discover a pin-service through the consumer gateway
  // before falling back to the same clear PIN_SERVICE_URL error.
  pinService: pinServiceUrl || DEFAULT_PIN_SERVICE_URL,
  pinServiceExplicit: Boolean(pinServiceUrl),

  // Force pin-service discovery through the consumer gateway even when
  // PIN_SERVICE_URL is set. Same as passing --resolve-pin-service to a pin
  // command. Can be overridden by the RESOLVE_PIN_SERVICE environment variable.
  resolvePinService: process.env.RESOLVE_PIN_SERVICE === 'true',

  // The URL for an instance of ipfs-file-stager.
  // The canonical public deployment is https://file-stage.fullstack.cash; the
  // default below (http://localhost:5040) is the local / LAN (Cash Box) case.
  // Used only to stage (upload) a file on an IPFS node, so that the pin-service
  // can find the content (CID) when the Pin Claim is processed.
  //
  // Resolution order:
  //   1. STAGE_SERVICE_URL environment variable (or .env)
  //   2. the value below
  //   3. DEFAULT_STAGE_SERVICE_URL (http://localhost:5040)
  //
  // There is no discovery for the stager: if it is unreachable, file-upload and
  // pin-claim-file fail with an error that names ipfs-file-stager, the URL and
  // STAGE_SERVICE_URL.
  stageService: process.env.STAGE_SERVICE_URL || DEFAULT_STAGE_SERVICE_URL,

  // Mining fee rate for the Pin Claim transaction, in sats per byte of the
  // signed transaction. Defaults to 1. Raise it during BCH fee spikes so that
  // claims are not orphaned as under-priced transactions. The psffpp library
  // always enforces a 500-sat floor.
  feeRateSatPerByte: process.env.FEE_RATE_SAT_PER_BYTE
    ? Number(process.env.FEE_RATE_SAT_PER_BYTE)
    : 1
}

export default config
