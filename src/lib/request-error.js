/*
  Build a useful error message for a failed HTTP request to a Cash Stack
  service.

  Two problems this solves for a first-time user:

    1. An axios error for a refused connection can carry an empty message, which
       produced lines like `Error in pin-service-util.js/getPaymentAddress(): `
       with no cause at all.
    2. A connection failure must name the configuration variable (`PIN_SERVICE_URL`,
       `STAGE_SERVICE_URL`) together with the value in use and the public
       deployment, so the fix is obvious.

  The returned Error keeps the original error as `cause`, so programmatic
  callers can still inspect `err.code`.
*/

// Global npm libraries
import config from '../../config/index.js'

// Error codes that mean "the request never reached the service".
const CONNECT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT'
])

// Public, hosted deployments of each service. Error messages name these so a
// first-time user sees a value that works, not just the localhost default.
//
// The public pin-service is the Cash Stack consumer gateway, which is the same
// host as config.walletUrl (and the gateway the pin-service resolver already
// uses). Taking it from config keeps the hint in sync with a WALLET_URL
// override instead of hardcoding a second copy of the URL.
export const PUBLIC_PIN_SERVICE_URL = config.walletUrl
export const PUBLIC_STAGE_SERVICE_URL = 'https://file-stage.fullstack.cash'

// Read the underlying cause out of an axios/Node error. Never returns an empty
// string: an empty message is exactly the bug this module exists to prevent.
export function errorCause (err) {
  if (!err) return 'unknown error'

  const message = typeof err.message === 'string' ? err.message.trim() : ''
  const code = typeof err.code === 'string' ? err.code : ''

  if (message && code && !message.includes(code)) return `${code}: ${message}`
  if (message) return message
  if (code) return code
  if (err.name) return err.name

  return String(err)
}

// True when the request failed before it could talk to the service.
export function isConnectError (err) {
  if (!err) return false
  if (typeof err.code === 'string' && CONNECT_ERROR_CODES.has(err.code)) {
    return true
  }

  const message = typeof err.message === 'string' ? err.message : ''
  return /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT/i.test(
    message
  )
}

// Describe a failed request to `url`.
//
//   {
//     url,                 // the URL that was requested
//     err,                 // the original error
//     serviceName,         // e.g. 'ipfs-file-pin-service'
//     envVar,              // e.g. 'PIN_SERVICE_URL'
//     currentUrl,          // the value currently configured
//     publicUrl            // the public deployment of the service
//   }
export function describeRequestError (inObj = {}) {
  const { url, err, serviceName, envVar, currentUrl, publicUrl } = inObj

  const cause = errorCause(err)

  let message
  if (isConnectError(err)) {
    message = `Could not connect to the ${serviceName} at ${url}: ${cause}. ` +
      `Check ${envVar} (currently ${currentUrl}). ` +
      `The public ${serviceName} is ${publicUrl}.`
  } else {
    message = `The ${serviceName} request to ${url} failed: ${cause}. ` +
      `Check ${envVar} (currently ${currentUrl}).`
  }

  return new Error(message, { cause: err })
}
