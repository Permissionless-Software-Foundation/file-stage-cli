/*
  Get the pin status of a CID from the pin-service.

  The status is the Pin Claim record held by the pin-service: whether the claim
  is valid, whether the data is pinned, which payment txid paid for the pin
  (field name 'proofOfBurnTxid' is retained for wire compatibility -- its value
  is the BCH payment txid under PS010 v2), and when the claim was recorded.

  The pin-service returns its database record, which also contains internal
  fields (`__v`, `downloadTries`, `nextRetryAt`, `endpoint`). Those are not
  useful to a caller, so this command prints only the public fields. Pass
  `--json` for machine-readable output.
*/

// Global npm libraries
import axios from 'axios'
import config from '../../config/index.js'

// Local libraries
import {
  describeRequestError,
  PUBLIC_PIN_SERVICE_URL
} from '../lib/request-error.js'
import ReceiptUtil from '../lib/receipt-util.js'

// Fields worth reporting to the user. Anything else is pin-service internals.
//
// The live pin-service record uses `fileSize` (there is no `size` field) and
// carries the claim verdict plus the payment details. `validClaim` is the field
// callers should use to decide whether the pin is actually claimed/valid.
const PUBLIC_FIELDS = [
  'cid',
  'filename',
  'dataPinned',
  'validClaim',
  'proofOfBurnTxid',
  'claimTxid',
  'fileSize',
  'satsPaid',
  'payoutAddress'
]

class PinStatus {
  constructor () {
    // Encapsulate Dependencies
    this.axios = axios
    this.config = config
    this.publicFields = PUBLIC_FIELDS
    this.receiptUtil = new ReceiptUtil()

    this.run = this.run.bind(this)
    this.getInfo = this.getInfo.bind(this)
    this.cleanRecord = this.cleanRecord.bind(this)
    this.printHuman = this.printHuman.bind(this)
    this.reportNotFound = this.reportNotFound.bind(this)
    this.notFoundError = this.notFoundError.bind(this)
    this.isNotFoundError = this.isNotFoundError.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.requestError = this.requestError.bind(this)
  }

  async run (flags = {}) {
    this.validateFlags(flags)

    let fileInfo
    try {
      fileInfo = await this.getInfo(flags)
    } catch (err) {
      if (err && (err.notFound || this.isNotFoundError(err))) {
        return this.reportNotFound(flags)
      }
      throw err
    }
    const record = this.cleanRecord(fileInfo)
    const receipt = this.receiptUtil.readReceipt(flags.cid)

    if (flags.json) {
      // Machine-readable output: JSON only, nothing else on stdout.
      console.log(JSON.stringify(record, null, 2))
      return record.dataPinned === true
    }

    this.printHuman(record, fileInfo, receipt)

    // Check if the pin claim has expired
    if (fileInfo.expirationTime && new Date(fileInfo.expirationTime) < new Date()) {
      console.log('⚠️  WARNING: The pin claim has expired!')
      console.log('Renew the pin to keep the file pinned.')
    }

    return record.dataPinned === true
  }

  // Explain a 404 instead of printing a bare error. A local receipt means the
  // claim was already submitted and is awaiting confirmation; otherwise the
  // CID is unknown (or was never submitted).
  reportNotFound (flags = {}) {
    const cid = flags.cid
    const receipt = this.receiptUtil.readReceipt(cid)

    if (flags.json) {
      console.log(
        JSON.stringify({ status: 'not-found', cid, receipt }, null, 2)
      )
      return false
    }

    if (receipt) {
      console.log(`\nNo pin record found for ${cid} yet.`)
      console.log('The claim was submitted and is awaiting confirmation:')
      if (receipt.filename) console.log(`  Filename:     ${receipt.filename}`)
      if (receipt.paymentTxid) {
        console.log(`  Payment txid: ${receipt.paymentTxid}`)
      }
      if (receipt.claimTxid) console.log(`  Claim txid:   ${receipt.claimTxid}`)
      if (receipt.submitAttempts !== undefined) {
        console.log(`  Submit tries: ${receipt.submitAttempts}`)
      }
      console.log(`  Re-check with: node file-stage.js pin-status -c ${cid}`)
      return false
    }

    console.log(
      `\nNo pin record found for ${cid}: unknown CID — or the claim has not been submitted/confirmed yet (run pin-claim-file, then re-check)`
    )
    return false
  }

  // Build a clean, public record from the pin-service response. Only fields
  // that are present are included.
  cleanRecord (fileInfo = {}) {
    const record = {}

    for (const field of this.publicFields) {
      const value = fileInfo[field]
      if (value !== undefined && value !== null) record[field] = value
    }

    return record
  }

  // Print the pin status in a human-friendly form, without Mongo internals.
  // When the service record lacks the txids, fall back to the local receipt.
  printHuman (record = {}, fileInfo = {}, receipt = null) {
    const paymentTxid =
      record.proofOfBurnTxid || (receipt && receipt.paymentTxid) || null
    const claimTxid = record.claimTxid || (receipt && receipt.claimTxid) || null

    console.log(`\nPin status for ${record.cid || fileInfo.cid}:`)
    if (record.filename) console.log(`  Filename:     ${record.filename}`)
    if (record.dataPinned !== undefined) {
      console.log(`  Pinned:       ${record.dataPinned ? 'yes' : 'no'}`)
    }
    if (record.validClaim !== undefined) {
      console.log(`  Claim valid:  ${record.validClaim ? 'yes' : 'no'}`)
    }
    if (record.fileSize !== undefined) {
      console.log(`  Size:         ${record.fileSize} bytes`)
    }
    if (record.satsPaid !== undefined) {
      console.log(`  Sats paid:    ${record.satsPaid}`)
    }
    if (record.payoutAddress) {
      console.log(`  Payout:       ${record.payoutAddress}`)
    }
    if (paymentTxid) {
      console.log(`  Payment txid: ${paymentTxid}`)
    }
    if (claimTxid) console.log(`  Claim txid:   ${claimTxid}`)
    if (fileInfo.claimTime) console.log(`  Claimed at:   ${fileInfo.claimTime}`)
    if (fileInfo.expirationTime) {
      console.log(`  Expires:      ${fileInfo.expirationTime}`)
    }

    return true
  }

  // Get the pin status of a CID from the pin-service.
  async getInfo (flags = {}) {
    const url = `${this.config.pinService}/ipfs/pin-status/${flags.cid}`

    let response
    try {
      response = await this.axios.get(url)
    } catch (err) {
      if (this.isNotFoundError(err)) {
        throw this.notFoundError(flags.cid)
      }
      throw this.requestError(url, err)
    }

    const { data } = response

    // The pin-service returns the pin model for the CID, or an empty body if
    // the CID has never been claimed.
    if (!data || !data.cid) {
      throw this.notFoundError(flags.cid)
    }

    const info = data

    // Add claimTime and expirationTime if claimTxDetails.time exists
    if (
      info &&
      info.claimTxDetails &&
      info.claimTxDetails.time !== undefined &&
      info.claimTxDetails.time !== null
    ) {
      // Convert Unix timestamp (seconds) to Date object (milliseconds)
      const claimDate = new Date(info.claimTxDetails.time * 1000)
      info.claimTime = claimDate.toISOString()

      // Calculate expiration time (one year later)
      const expirationDate = new Date(claimDate)
      expirationDate.setFullYear(expirationDate.getFullYear() + 1)
      info.expirationTime = expirationDate.toISOString()
    }

    return info
  }

  // Error for a CID the pin-service has no record for. Marked so run() can
  // explain the 404 instead of printing a bare failure.
  notFoundError (cid) {
    const err = new Error(
      `No pin record found for CID ${cid}. The Pin Claim may not have been submitted or processed yet.`
    )
    err.notFound = true
    err.cid = cid
    return err
  }

  // True when a request error is an HTTP 404 (no pin record for the CID).
  isNotFoundError (err) {
    if (!err) return false
    if (err.notFound) return true
    if (err.response && Number(err.response.status) === 404) return true
    return Number(err.status) === 404
  }

  // Turn a failed request into an error that names the cause, PIN_SERVICE_URL,
  // its current value and the public pin-service.
  requestError (url, err) {
    return describeRequestError({
      url,
      err,
      serviceName: 'ipfs-file-pin-service',
      envVar: 'PIN_SERVICE_URL',
      currentUrl: this.config.pinService,
      publicUrl: PUBLIC_PIN_SERVICE_URL
    })
  }

  // Validate the command line flags.
  validateFlags (flags = {}) {
    const cid = flags.cid
    if (!cid || cid === '') {
      throw new Error('You must specify a CID with the -c flag.')
    }

    return true
  }
}

export default PinStatus
