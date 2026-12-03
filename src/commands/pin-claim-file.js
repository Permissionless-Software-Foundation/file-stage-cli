/*
  Stage a file, pay for the pin in BCH, submit the Pin Claim, and report the
  pin status. This is the complete PS010 v2.0.0 (BCH-only) loop in one command.

  Steps:
    1. Upload the file from files/ to ipfs-file-stager (unless a CID is given).
    2. GET /ipfs/payment-address  -> { address, satsPerMb }.
    3. Compute requiredSats = max(metered, max(ceil(satsPerMb / 10), 546)),
       where metered = ceil(fileSizeBytes * satsPerMb / 1000000).
    4. Send that many sats from the wallet to the payout address.
    5. Build+broadcast the Pin Claim TX with the payment txid in OP_RETURN
       field 2 (the wire field is still called `proofOfBurnTxid`).
    6. POST /ipfs/pin-claim with the payment txid, claim txid, CID and filename.
    7. GET /ipfs/pin-status/:cid and report the result.

  SECURITY: the wallet file (mnemonic/private key) is never printed. It lives
  under .wallets/ with chmod 600.
*/

// Local libraries
import PinServiceUtil from '../lib/pin-service-util.js'
import WalletUtil from '../lib/wallet-util.js'
import IPFSFileUpload from './file-upload.js'
import fs from 'fs'

// Hack to get __dirname back.
// https://blog.logrocket.com/alternatives-dirname-node-js-es-modules/
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

// How long to wait for the pin-service to validate the claim and pin the file
// before checking the status. The pin-service waits for transaction
// propagation, so an immediate status check is usually too early.
const STATUS_WAIT_MS = 6000

class PinClaimFile {
  constructor () {
    // Encapsulate dependencies
    this.pinServiceUtil = new PinServiceUtil()
    this.walletUtil = new WalletUtil()
    this.ipfsFileUpload = new IPFSFileUpload()
    this.fs = fs
    this.statusWaitMs = STATUS_WAIT_MS

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.pinClaimFile = this.pinClaimFile.bind(this)
    this.getFileSizeBytes = this.getFileSizeBytes.bind(this)
    this.stageFile = this.stageFile.bind(this)
    this.payForPin = this.payForPin.bind(this)
    this.createClaimTx = this.createClaimTx.bind(this)
    this.reportStatus = this.reportStatus.bind(this)
    this.findExistingClaim = this.findExistingClaim.bind(this)
    this.hasValidClaim = this.hasValidClaim.bind(this)
    this.claimRecorded = this.claimRecorded.bind(this)
    this.getStatusAfterSubmitError = this.getStatusAfterSubmitError.bind(this)
    this.sleep = this.sleep.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    this.validateFlags(flags)

    // Errors (including a claim that could not be verified server-side)
    // propagate to file-stage.js, which prints them once and exits non-zero.
    return this.pinClaimFile(flags)
  }

  // Execute the full pay-then-claim flow. Returns a summary object.
  async pinClaimFile (flags = {}) {
    const filename = flags.filename

    // 0. Find the file and its size. The size drives the quote.
    const fileSizeBytes = this.getFileSizeBytes(filename)
    console.log(`File:  ${filename}`)
    console.log(`Size:  ${fileSizeBytes} bytes`)

    // 1. Stage the file (skip if the caller already has a CID).
    let cid = flags.cid
    if (!cid) {
      cid = await this.stageFile(filename)
    }
    console.log(`CID:   ${cid}`)

    // Idempotency guard (before any payment): a retry after an interrupted
    // submit must not pay for the same pin twice. If the pin-service already
    // has a valid claim for this CID, report success and stop.
    const existingClaim = await this.findExistingClaim(cid)
    if (existingClaim) {
      console.log('\nCID already has a valid pin claim — nothing was paid.')
      console.log(`  Payment txid: ${existingClaim.proofOfBurnTxid || 'unknown'}`)
      console.log(`  Claim txid:   ${existingClaim.claimTxid || 'unknown'}`)
      console.log(`  Verify with:  node file-stage.js pin-status -c ${cid}`)

      // Idempotent success: the retry is harmless, no sats were spent.
      return {
        cid,
        filename,
        fileSizeBytes,
        alreadyPinned: true,
        paymentTxid: existingClaim.proofOfBurnTxid || null,
        claimTxid: existingClaim.claimTxid || null,
        satsPaid: 0,
        pinStatus: existingClaim
      }
    }

    // Initialize the wallet. It pays for the pin and the claim TX fee.
    const wallet = await this.walletUtil.instanceWallet(flags.name)
    await wallet.initialize()

    // 2-3. Get the quote (payout address, satsPerMb, required sats).
    const quote = await this.pinServiceUtil.getQuote({ fileSizeBytes })
    console.log(`\nQuote: ${quote.satsRequired} sats to ${quote.address}`)
    console.log(`       (${quote.satsPerMb} sats/MB)`)

    // 4. Pay the pin-service.
    const paymentTxid = await this.payForPin({
      wallet,
      address: quote.address,
      satsRequired: quote.satsRequired
    })
    console.log(`Payment txid: ${paymentTxid}`)

    // 5. Build and broadcast the Pin Claim, with the payment txid in field 2.
    const claimTxid = await this.createClaimTx({
      wallet,
      cid,
      filename,
      paymentTxid
    })
    console.log(`Claim txid:   ${claimTxid}`)

    // 6. Submit the claim to the pin-service.
    //
    // The POST can fail after the pin-service has already recorded a valid
    // claim (observed as 'socket hang up' after the payment and claim TXs
    // broadcast). Retrying in that state would double-pay, so verify with
    // the service before reporting failure.
    let claimResult
    try {
      claimResult = await this.pinServiceUtil.submitClaim({
        paymentTxid,
        cid,
        claimTxid,
        filename,
        address: wallet.walletInfo.cashAddress
      })
      console.log(`Claim submitted: ${JSON.stringify(claimResult)}`)
    } catch (err) {
      const recoveredStatus = await this.getStatusAfterSubmitError(cid)

      // Only treat the error as harmless when the service confirms the claim
      // was recorded. Otherwise the original error is a real failure.
      if (!this.claimRecorded(recoveredStatus)) {
        throw err
      }

      console.log('\nclaim processed server-side (response error ignored); verify with pin-status')
      console.log(`  Original error: ${err.message}`)
      console.log(`  Payment txid:   ${recoveredStatus.proofOfBurnTxid || paymentTxid}`)
      console.log(`  Claim txid:     ${recoveredStatus.claimTxid || claimTxid}`)
      console.log(`  Verify with:    node file-stage.js pin-status -c ${cid}`)

      // Idempotent success: report the claim record the service already has.
      return {
        cid,
        filename,
        fileSizeBytes,
        paymentTxid: recoveredStatus.proofOfBurnTxid || paymentTxid,
        claimTxid: recoveredStatus.claimTxid || claimTxid,
        satsPaid: quote.satsRequired,
        payoutAddress: quote.address,
        claimResult: {
          success: true,
          recovered: true,
          message: 'Claim processed server-side despite the response error.'
        },
        pinStatus: recoveredStatus
      }
    }

    // 7. Wait for validation/pinning, then report status.
    await this.sleep(this.statusWaitMs)
    const pinStatus = await this.reportStatus(cid)

    return {
      cid,
      filename,
      fileSizeBytes,
      paymentTxid,
      claimTxid,
      satsPaid: quote.satsRequired,
      payoutAddress: quote.address,
      claimResult,
      pinStatus
    }
  }

  // Size of a file in files/, in bytes.
  getFileSizeBytes (filename) {
    const filePath = `${__dirname}../../files/${filename}`

    let stats
    try {
      stats = this.fs.statSync(filePath)
    } catch (err) {
      throw new Error(
        `Could not find ${filename} in the files/ directory. Check the -f flag.`
      )
    }

    if (!stats.size || stats.size <= 0) {
      throw new Error(`File ${filename} is empty. Refusing to pin an empty file.`)
    }

    return stats.size
  }

  // Stage the file on ipfs-file-stager and return its CID.
  async stageFile (filename) {
    console.log('\nStaging file on ipfs-file-stager...')
    const result = await this.ipfsFileUpload.fileUpload({ filename })

    if (!result.cid) {
      throw new Error('The stager did not return a CID.')
    }

    return result.cid
  }

  // Send the quoted sats to the pin-service payout address. Returns the payment
  // txid, which is the value that goes in claim field 2.
  async payForPin (inObj = {}) {
    const { wallet, address, satsRequired } = inObj

    console.log('\nPaying for the pin in BCH...')

    const cashAddress = wallet.walletInfo.cashAddress
    const balance = await wallet.getBalance()
    const balanceSat = Math.round(Number(balance) * 100000000)

    if (balanceSat < satsRequired) {
      throw new Error(
        `Insufficient BCH. The wallet ${cashAddress} has ${balanceSat} sats, ` +
        `but the pin costs ${satsRequired} sats (plus the claim TX fee). ` +
        'Fund the wallet and try again, or escalate to the operator for a funded wallet.'
      )
    }

    const paymentTxid = await wallet.send([
      { address, amountSat: satsRequired }
    ])

    if (!paymentTxid) {
      throw new Error('Failed to broadcast the BCH payment for the pin.')
    }

    return paymentTxid
  }

  // Build, sign and broadcast the Pin Claim TX. The psffpp library puts the
  // payment txid in OP_RETURN field 2 (6a04 00510000 + 32-byte txid).
  async createClaimTx (inObj = {}) {
    const { wallet, cid, filename, paymentTxid } = inObj

    console.log('\nBuilding the Pin Claim transaction...')

    const psffpp = this.walletUtil.instancePsffpp(wallet)
    const result = await psffpp.createPinClaimBCH({
      cid,
      filename,
      paymentTxid
    })

    return result.claimTxid
  }

  // Fetch and print the pin status. A status failure is reported but does not
  // fail the command: the payment and claim are already on-chain.
  async reportStatus (cid) {
    console.log('\nChecking pin status...')

    let status
    try {
      status = await this.pinServiceUtil.getPinStatus(cid)
    } catch (err) {
      console.log('Could not read the pin status yet. Check it later with:')
      console.log(`  node file-stage.js pin-status -c ${cid}`)
      return null
    }

    console.log(`Pin status for ${cid}:`)
    console.log(JSON.stringify(status, null, 2))

    console.log('\nUseful links:')
    console.log(`  Status:   ${this.pinServiceUtil.config.pinService}/ipfs/pin-status/${cid}`)
    console.log(`  View:     ${this.pinServiceUtil.config.pinService}/ipfs/view/${cid}`)
    console.log(`  Download: ${this.pinServiceUtil.config.pinService}/ipfs/download/${cid}`)

    return status
  }

  // Return the pin record when the CID already has a valid claim, else null.
  //
  // A status read failure must not block a legitimate new pin: the pin-service
  // returns an error for CIDs with no record yet, which is the normal case.
  async findExistingClaim (cid) {
    let status
    try {
      status = await this.pinServiceUtil.getPinStatus(cid)
    } catch (err) {
      // No record yet is the normal case for a new pin (the pin-service
      // answers 404). A real connectivity problem will surface at getQuote().
      return null
    }

    return this.hasValidClaim(status) ? status : null
  }

  // A claim already exists if the pin-service says it is valid, or if the
  // record carries a claim/payment txid from an earlier attempt.
  hasValidClaim (status) {
    if (!status || typeof status !== 'object') return false
    if (status.validClaim === true) return true
    return Boolean(status.claimTxid || status.proofOfBurnTxid)
  }

  // A claim is recorded server-side once it is valid, or once the record binds
  // both the payment txid and the claim txid.
  claimRecorded (status) {
    if (!status || typeof status !== 'object') return false
    if (status.validClaim === true) return true
    return Boolean(status.claimTxid && status.proofOfBurnTxid)
  }

  // Read the pin status after a submit error. Returns null when the status can
  // not be read, so the caller rethrows the original submit error.
  async getStatusAfterSubmitError (cid) {
    try {
      return await this.pinServiceUtil.getPinStatus(cid)
    } catch (err) {
      console.log(`Could not verify the claim after the submit error (${err.message}).`)
      return null
    }
  }

  sleep (ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  validateFlags (flags = {}) {
    const name = flags.name
    if (!name || name === '') {
      throw new Error('You must specify a wallet name with the -n flag.')
    }

    const filename = flags.filename
    if (!filename || filename === '') {
      throw new Error('You must specify a filename with the -f flag.')
    }

    return true
  }
}

export default PinClaimFile
