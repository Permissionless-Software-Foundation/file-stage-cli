/*
  Utility functions for talking to an instance of ipfs-file-pin-service using
  the PS010 v2.0.0 (BCH-only) payment flow.

  Flow (PS010 §6):
    1. GET  /ipfs/payment-address      -> { address, satsPerMb }
    2. pay requiredSats in BCH sats to `address`
    3. build+broadcast a Pin Claim TX with the payment txid in field 2
    4. POST /ipfs/pin-claim            -> claim submitted for validation
    5. GET  /ipfs/pin-status/:cid      -> pin status

  WIRE COMPATIBILITY: the claim field that carries the BCH payment txid is
  still named `proofOfBurnTxid`. It MUST NOT be renamed (PS010 §5.2). Its value
  under v2 is the payment txid, not a token burn.
*/

// Global npm libraries
import axios from 'axios'
import PSFFPP from 'psffpp'

// Local libraries
import config from '../../config/index.js'
import {
  describeRequestError,
  PUBLIC_PIN_SERVICE_URL
} from './request-error.js'

// Bytes in a megabyte, per PS010 §3 (decimal MB, not MiB).
const BYTES_PER_MB = 1000000

const SERVICE_NAME = 'ipfs-file-pin-service'
const ENV_VAR = 'PIN_SERVICE_URL'

class PinServiceUtil {
  constructor () {
    // Encapsulate dependencies
    this.axios = axios
    this.PSFFPP = PSFFPP
    this.config = config

    // Bind 'this' object to all subfunctions.
    this.getPaymentAddress = this.getPaymentAddress.bind(this)
    this.getQuote = this.getQuote.bind(this)
    this.submitClaim = this.submitClaim.bind(this)
    this.getPinStatus = this.getPinStatus.bind(this)
    this.requestError = this.requestError.bind(this)
  }

  // Turn a failed request into an error that names the cause, PIN_SERVICE_URL,
  // its current value and the public pin-service. Errors thrown by the command
  // wrapper are printed once, so this class does not log.
  requestError (url, err) {
    return describeRequestError({
      url,
      err,
      serviceName: SERVICE_NAME,
      envVar: ENV_VAR,
      currentUrl: this.config.pinService,
      publicUrl: PUBLIC_PIN_SERVICE_URL
    })
  }

  // Fetch the payout address and sats-per-MB rate from the pin-service.
  // Fails closed: a missing address or rate means the client must not pay.
  async getPaymentAddress () {
    const url = `${this.config.pinService}/ipfs/payment-address`

    let response
    try {
      response = await this.axios.get(url)
    } catch (err) {
      throw this.requestError(url, err)
    }

    const { data } = response
    const { address, satsPerMb } = data || {}

    if (!address || typeof address !== 'string') {
      throw new Error(
        `The pin-service at ${url} did not return a payout address. Refusing to pay.`
      )
    }
    if (
      typeof satsPerMb !== 'number' ||
      !Number.isFinite(satsPerMb) ||
      satsPerMb <= 0
    ) {
      throw new Error(
        `The pin-service at ${url} did not return a usable satsPerMb rate. Refusing to pay.`
      )
    }

    return { address, satsPerMb }
  }

  // Quote the cost of pinning a file of fileSizeBytes.
  //
  // The fee schedule is defined once, in the psffpp library, so the client,
  // stager and pin-service can not drift apart:
  //
  //   requiredSats = max(metered, max(ceil(satsPerMb / 10), 546))
  //   metered      = ceil(fileSizeBytes * satsPerMb / 1000000)
  //
  // ceil(satsPerMb / 10) is the locked 100 KB minimum charge (PS010 §3) and
  // 546 is the BCH dust floor / minimum charge (an unpayable quote is useless).
  // PS010 §3 is a decimal MB.
  async getQuote (inObj = {}) {
    const { fileSizeBytes } = inObj

    if (
      typeof fileSizeBytes !== 'number' ||
      !Number.isFinite(fileSizeBytes) ||
      fileSizeBytes <= 0
    ) {
      throw new Error('fileSizeBytes must be a finite number > 0')
    }

    const { address, satsPerMb } = await this.getPaymentAddress()

    const satsRequired = this.PSFFPP.requiredSatsBCH({ fileSizeBytes, satsPerMb })

    return {
      address,
      satsPerMb,
      fileSizeBytes,
      fileSizeMegabytes: fileSizeBytes / BYTES_PER_MB,
      satsRequired
    }
  }

  // Submit a Pin Claim to the pin-service.
  //
  // `proofOfBurnTxid` is the BCH payment txid (field name retained, PS010
  // §5.2). The pin-service validates the payment, binds the txid and pins the
  // file.
  async submitClaim (inObj = {}) {
    const { paymentTxid, cid, claimTxid, filename, address } = inObj

    if (!paymentTxid) throw new Error('paymentTxid is required to submit a claim.')
    if (!cid) throw new Error('cid is required to submit a claim.')
    if (!claimTxid) throw new Error('claimTxid is required to submit a claim.')
    if (!filename) throw new Error('filename is required to submit a claim.')
    if (!address) throw new Error('address is required to submit a claim.')

    const body = {
      proofOfBurnTxid: paymentTxid,
      cid,
      claimTxid,
      filename,
      address
    }

    const url = `${this.config.pinService}/ipfs/pin-claim`

    let response
    try {
      response = await this.axios.post(url, body)
    } catch (err) {
      throw this.requestError(url, err)
    }

    const { data } = response

    if (!data || !data.success) {
      // The pin-service reports two different failure shapes:
      // - soft rejections (F2/F3/F6/F9/...) as HTTP 200 { success: false,
      //   details: 'F9: ...' }. The actionable text, which for F9 names the
      //   conflicting CID, lives in `details`.
      // - thrown/internal errors as HTTP 4xx { message: '...' }.
      // Prefer `details` and fall back to `message` so callers never lose the
      // specific rejection reason.
      throw new Error(
        (data && (data.details || data.message)) ||
          'The pin-service rejected the Pin Claim.'
      )
    }

    return data
  }

  // Get the pin status of a CID from the pin-service.
  async getPinStatus (cid) {
    if (!cid) throw new Error('cid is required to get pin status.')

    // Callers decide whether a missing record (404) is an error. This class
    // does not log; it throws a named error and the command wrapper prints it
    // once, so a normal pre-payment idempotency check is not noisy.
    const url = `${this.config.pinService}/ipfs/pin-status/${cid}`

    try {
      const response = await this.axios.get(url)
      return response.data
    } catch (err) {
      throw this.requestError(url, err)
    }
  }
}

export default PinServiceUtil
