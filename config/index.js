/*
  Configure your CLI app with these settings.
  Modify these values to suite your needs.

  More info at https://CashStack.info
*/

// Load environment variables from .env file
import 'dotenv/config'

const config = {
  // The REST URL for the server used by minimal-slp-wallet.
  // Can be overridden by WALLET_URL environment variable
  walletUrl: process.env.WALLET_URL || 'https://free-bch.fullstack.cash',

  // consumer-api = web 3 Cash Stack (ipfs-bch-wallet-consumer)
  // rest-api = web 2 Cash Stack (bch-api)
  // Can be overridden by INTERFACE environment variable
  interface: process.env.INTERFACE || 'consumer-api',

  // The URL for an instance of ipfs-file-pin-service.
  // This is the service that quotes the BCH payment (PS010 v2
  // /ipfs/payment-address), validates the Pin Claim (/ipfs/pin-claim), reports
  // pin status (/ipfs/pin-status/:cid), lists pins (/ipfs/pins/:page) and
  // serves pinned files (/ipfs/download/:cid).
  // Can be overridden by the PIN_SERVICE_URL environment variable.
  pinService: process.env.PIN_SERVICE_URL || 'http://localhost:5031',

  // The URL for an instance of ipfs-file-stager.
  // Used only to stage (upload) a file on an IPFS node, so that the pin-service
  // can find the content (CID) when the Pin Claim is processed.
  // Can be overridden by the STAGE_SERVICE_URL environment variable.
  stageService: process.env.STAGE_SERVICE_URL || 'http://localhost:5040',

  // Mining fee rate for the Pin Claim transaction, in sats per byte of the
  // signed transaction. Defaults to 1. Raise it during BCH fee spikes so that
  // claims are not orphaned as under-priced transactions. The psffpp library
  // always enforces a 500-sat floor.
  feeRateSatPerByte: process.env.FEE_RATE_SAT_PER_BYTE
    ? Number(process.env.FEE_RATE_SAT_PER_BYTE)
    : 1
}

export default config
