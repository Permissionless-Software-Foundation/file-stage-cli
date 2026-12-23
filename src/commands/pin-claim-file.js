/*
  Stage a file, pay for the pin in BCH, submit the Pin Claim, and report the
  pin status. This is the complete PS010 v2.0.0 (BCH-only) loop in one command.

  Steps:
    1. Upload the file from files/ to ipfs-file-stager (unless a CID is given).
    2. GET /ipfs/payment-address  -> { address, satsPerMb }.
    3. Compute requiredSats = max(metered, 4000) (the PS010 flat minimum
       payment), where metered = ceil(fileSizeBytes * satsPerMb / 1000000).
    4. Send that many sats from the wallet to the payout address.
    5. Build+broadcast the Pin Claim TX with the payment txid in OP_RETURN
       field 2 (the wire field is still called `proofOfBurnTxid`).
    6. POST /ipfs/pin-claim with the payment txid, claim txid, CID and filename.
       The service rejects a Pin Claim whose TX is still unconfirmed (F3), so
       the submit is retried with exponential backoff until the claim TX is
       confirmed or the wait times out.
    7. GET /ipfs/pin-status/:cid and report the result.

  SECURITY: the wallet file (mnemonic/private key) is never printed. It lives
  under .wallets/ with chmod 600.
*/

// Local libraries
import CidUtil from '../lib/cid-util.js'
import PinServiceUtil from '../lib/pin-service-util.js'
import ReceiptUtil from '../lib/receipt-util.js'
import WalletUtil from '../lib/wallet-util.js'
import { walletNameError } from '../lib/flag-util.js'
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

// Backoff schedule for the status read after a submit error. The observed
// failure mode is a response socket that dies shortly after the claim is
// broadcast while the server still completes and records the claim, so the
// first read is deliberately delayed and each retry waits longer. Three reads
// at roughly 2s, 7s and 15s after the submit error (~15s total).
const STATUS_RECOVERY_DELAYS_MS = [2000, 5000, 8000]

// BCH node error code for txn-mempool-conflict: the transaction spends an
// input that another transaction already claimed. In the shared-payment shape
// two concurrent runs build byte-identical payment txs from the same wallet;
// the loser then hits this code while building the claim.
const MEMPOOL_CONFLICT_CODE = 18

// Backoff for retrying POST /ipfs/pin-claim while the claim TX is unconfirmed.
// The pin-service rejects a 0-conf claim (F3 rule), so the CLI retries the
// submit itself: start at 30s, double up to 120s, and give up after 30 minutes
// unless overridden by --claim-wait or CLAIM_CONFIRM_TIMEOUT_SECONDS.
const SUBMIT_RETRY_START_MS = 30000
const SUBMIT_RETRY_CAP_MS = 120000
const DEFAULT_CLAIM_WAIT_SECONDS = 1800

class PinClaimFile {
  constructor () {
    // Encapsulate dependencies
    this.cidUtil = CidUtil
    this.pinServiceUtil = new PinServiceUtil()
    this.walletUtil = new WalletUtil()
    this.ipfsFileUpload = new IPFSFileUpload()
    this.receiptUtil = new ReceiptUtil()
    this.fs = fs
    this.statusWaitMs = STATUS_WAIT_MS
    this.statusRecoveryDelaysMs = STATUS_RECOVERY_DELAYS_MS
    this.submitRetryStartMs = SUBMIT_RETRY_START_MS
    this.submitRetryCapMs = SUBMIT_RETRY_CAP_MS
    this.defaultClaimWaitSeconds = DEFAULT_CLAIM_WAIT_SECONDS

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.pinClaimFile = this.pinClaimFile.bind(this)
    this.getFilePath = this.getFilePath.bind(this)
    this.getFileSizeBytes = this.getFileSizeBytes.bind(this)
    this.deriveFileCid = this.deriveFileCid.bind(this)
    this.stageFile = this.stageFile.bind(this)
    this.payForPin = this.payForPin.bind(this)
    this.createClaimTx = this.createClaimTx.bind(this)
    this.isMempoolConflict = this.isMempoolConflict.bind(this)
    this.claimTxidFromError = this.claimTxidFromError.bind(this)
    this.claimConstructionFailureMessage = this.claimConstructionFailureMessage.bind(this)
    this.reportStatus = this.reportStatus.bind(this)
    this.findExistingClaim = this.findExistingClaim.bind(this)
    this.reportExistingClaim = this.reportExistingClaim.bind(this)
    this.alreadyPinnedResult = this.alreadyPinnedResult.bind(this)
    this.hasValidClaim = this.hasValidClaim.bind(this)
    this.claimRecorded = this.claimRecorded.bind(this)
    this.isNotFoundError = this.isNotFoundError.bind(this)
    this.isNotFoundStatus = this.isNotFoundStatus.bind(this)
    this.matchesRecoveredRecord = this.matchesRecoveredRecord.bind(this)
    this.postSubmitNotRecordedMessage = this.postSubmitNotRecordedMessage.bind(this)
    this.getStatusAfterSubmitError = this.getStatusAfterSubmitError.bind(this)
    this.submitClaimWithWait = this.submitClaimWithWait.bind(this)
    this.isClaimNotConfirmedError = this.isClaimNotConfirmedError.bind(this)
    this.isRetryableSubmitError = this.isRetryableSubmitError.bind(this)
    this.resolveClaimWaitSeconds = this.resolveClaimWaitSeconds.bind(this)
    this.recordReceipt = this.recordReceipt.bind(this)
    this.sleep = this.sleep.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}, command = {}) {
    this.validateFlags(flags, command)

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

    // 1. Idempotency guard BEFORE staging.
    //
    // Derive the CIDv1 (raw) locally from the file, then ask the pin-service
    // whether this content is already claimed. Checking before the upload
    // means a retry does not re-stage the file, and a valid claim means there
    // is nothing to pay for either.
    if (flags.forcePin) {
      console.log('--force-pin: skipping the pre-pay claim check (CID is assumed unclaimed).')
    }

    let cid = flags.cid
    if (!cid) {
      const localCid = this.deriveFileCid(filename)

      if (!flags.forcePin) {
        const localClaim = await this.findExistingClaim(localCid)
        if (localClaim) {
          return this.reportExistingClaim({
            cid: localCid,
            filename,
            fileSizeBytes,
            existingClaim: localClaim
          })
        }
      }

      // 2. Stage the file (free). The stager's CID is authoritative.
      cid = await this.stageFile(filename)

      // Re-check against the authoritative CID in case it differs from the
      // local derivation (the stager is the source of truth for the CID).
      if (!flags.forcePin && cid !== localCid) {
        const stagedClaim = await this.findExistingClaim(cid)
        if (stagedClaim) {
          return this.reportExistingClaim({
            cid,
            filename,
            fileSizeBytes,
            existingClaim: stagedClaim
          })
        }
      }
    } else {
      // The caller supplied the CID, so there is nothing to stage. Still
      // check for an existing claim before any payment.
      if (!flags.forcePin) {
        const existingClaim = await this.findExistingClaim(cid)
        if (existingClaim) {
          return this.reportExistingClaim({
            cid,
            filename,
            fileSizeBytes,
            existingClaim
          })
        }
      }
    }
    console.log(`CID:   ${cid}`)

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
    //
    // A throw here happens after the payment is on-chain but before any pin
    // record exists, so the pre-payment guard can not help and re-running the
    // command would pay a second time. Report the payment txid and stop with
    // a non-zero exit so the caller finishes the claim instead of retrying.
    let claimTxid
    try {
      claimTxid = await this.createClaimTx({
        wallet,
        cid,
        filename,
        paymentTxid
      })
    } catch (err) {
      // The command wrapper prints this message once and exits non-zero.
      const message = this.claimConstructionFailureMessage({
        err,
        paymentTxid,
        cid,
        filename,
        walletName: flags.name
      })

      const wrapped = new Error(message)
      wrapped.cause = err
      throw wrapped
    }
    console.log(`Claim txid:   ${claimTxid}`)

    // Persist a local receipt now that both txids exist. It is updated on
    // every submit attempt and when the pin is confirmed, so an agent can read
    // ./.file-stage/receipts/<cid>.json instead of scraping output.
    const claimWaitSeconds = this.resolveClaimWaitSeconds(flags)
    const receipt = {
      cid,
      filename,
      paymentTxid,
      claimTxid,
      submitAttempts: 0
    }
    const submitState = { attempts: 0 }
    this.recordReceipt(receipt)

    // 6. Submit the claim to the pin-service, retrying while the claim TX is
    // still unconfirmed (F3). A successful first attempt returns immediately:
    // no waiting when the claim is already confirmed.
    //
    // The POST can also fail after the pin-service has already recorded a
    // valid claim (observed as 'socket hang up' after the payment and claim TXs
    // broadcast). Retrying in that state would double-pay, so verify with
    // the service before reporting failure.
    let claimResult
    try {
      const submitOutcome = await this.submitClaimWithWait({
        paymentTxid,
        cid,
        claimTxid,
        filename,
        address: wallet.walletInfo.cashAddress,
        timeoutMs: claimWaitSeconds * 1000,
        receipt,
        submitState
      })
      claimResult = submitOutcome.result
      console.log(`Claim submitted: ${JSON.stringify(claimResult)}`)
    } catch (err) {
      // Verify with a bounded retry: a single immediate read can land before
      // the pin-service finishes writing the record. If no attempt sees a
      // recorded claim, getStatusAfterSubmitError throws with the txids and the
      // 'do not re-run' guidance, so the CLI exits non-zero without re-paying.
      const recoveredStatus = await this.getStatusAfterSubmitError({
        cid,
        paymentTxid,
        claimTxid,
        submitError: err
      })

      // The service may hold a record for a PREVIOUS run's payment of the
      // same CID. Only accept a recovered record that refers to a txid THIS
      // run broadcast; otherwise reporting it would lie about the payment and
      // overwrite this run's receipt with stale txids.
      if (!this.matchesRecoveredRecord(recoveredStatus, paymentTxid, claimTxid)) {
        const message = [
          'recovered record belongs to a different payment',
          `  Payment txid: ${paymentTxid}`,
          `  Claim txid:   ${claimTxid}`,
          '  do not re-run; finish with pin-claim',
          `  Finish with:  node file-stage.js pin-claim -c ${cid} -p ${paymentTxid} -t ${claimTxid} -f <filename> -a <wallet address>`
        ].join('\n')
        throw new Error(message)
      }

      console.log('\nclaim processed server-side (response error ignored); verify with pin-status')
      console.log(`  Original error: ${err.message}`)
      console.log(`  Payment txid:   ${recoveredStatus.proofOfBurnTxid || paymentTxid}`)
      console.log(`  Claim txid:     ${recoveredStatus.claimTxid || claimTxid}`)
      console.log(`  Verify with:    node file-stage.js pin-status -c ${cid}`)

      if (recoveredStatus.dataPinned === true) {
        this.recordReceipt({
          ...receipt,
          paymentTxid: recoveredStatus.proofOfBurnTxid || paymentTxid,
          claimTxid: recoveredStatus.claimTxid || claimTxid,
          submitAttempts: submitState.attempts,
          pinnedAt: new Date().toISOString()
        })
      }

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

    // 7. Wait for validation/pinning, then report status. This single
    // post-submit status read also verifies the service actually recorded a
    // pin after accepting the claim; a 404/not-found fails closed.
    await this.sleep(this.statusWaitMs)
    const pinStatus = await this.reportStatus(cid, { paymentTxid, claimTxid })

    if (pinStatus && pinStatus.dataPinned === true) {
      this.recordReceipt({
        ...receipt,
        submitAttempts: submitState.attempts,
        pinnedAt: new Date().toISOString()
      })
    }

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

  // Absolute path of a file in files/.
  getFilePath (filename) {
    return `${__dirname}../../files/${filename}`
  }

  // Size of a file in files/, in bytes.
  getFileSizeBytes (filename) {
    const filePath = this.getFilePath(filename)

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

  // Derive the CIDv1 (raw sha2-256) that the stager will assign to the file.
  deriveFileCid (filename) {
    return this.cidUtil.deriveCidFromFile(this.getFilePath(filename))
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
    // wallet.getBalance() already returns SATOSHIS (confirmed + unconfirmed),
    // so do not multiply by 1e8: doing so made this guard unreachable for any
    // realistic balance and the payment only failed later inside sendBCH.
    // Number()/round keeps the guard safe if a wallet returns a string.
    const balanceSat = Math.round(Number(balance))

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

  // True when the error (or its cause chain) reports a txn-mempool-conflict.
  // bch-api surfaces the node's error code as `code` (18) and/or the string
  // 'txn-mempool-conflict'; accept both shapes so the message is not tied to
  // one HTTP client version.
  isMempoolConflict (err) {
    let current = err
    for (let depth = 0; current && depth < 5; depth++) {
      if (Number(current.code) === MEMPOOL_CONFLICT_CODE) return true

      const texts = [current.message, current.error]
      if (current.response && current.response.data) {
        texts.push(current.response.data.error, current.response.data.message)
      }
      if (texts.some(text => typeof text === 'string' && /txn-mempool-conflict/i.test(text))) {
        return true
      }

      current = current.cause
    }

    return false
  }

  // A claim txid attached to a construction error, when the claim did make it
  // out but the call still threw. Only in this shape can pin-claim finish the
  // same payment+claim, so only this shape keeps the 'do not re-run' guidance.
  claimTxidFromError (err) {
    let current = err
    for (let depth = 0; current && depth < 5; depth++) {
      if (typeof current.claimTxid === 'string' && current.claimTxid !== '') {
        return current.claimTxid
      }
      current = current.cause
    }

    return null
  }

  // Message for a claim-construction failure that happened after the payment
  // was broadcast.
  //
  // Two very different shapes must not share the old dead-end wording:
  //   1. A claim txid is known, so pin-claim can still finish the same
  //      payment+claim. Re-running would risk paying twice.
  //   2. txn-mempool-conflict with no claim txid: the payment was shared with
  //      an existing pin and is already claimed against another CID. There is
  //      nothing to resume, and a fresh run (which pays again) is the only way
  //      to pin this CID.
  claimConstructionFailureMessage (inObj = {}) {
    const { err, paymentTxid, cid, filename, walletName } = inObj
    const claimTxid = this.claimTxidFromError(err)

    const lines = ['Claim construction failed after the payment was broadcast.']

    if (claimTxid) {
      lines.push(`  payment already broadcast (${paymentTxid}) — do not re-run; finish with pin-claim`)
      lines.push(`  Cause: ${err.message}`)
      lines.push(`  Verify the payment: https://bch.loping.net/tx/${paymentTxid}`)
      lines.push(`  Then finish the claim with: node file-stage.js pin-claim -c ${cid} -p ${paymentTxid} -t ${claimTxid} -f ${filename} -a <wallet address>`)
      return lines.join('\n')
    }

    if (this.isMempoolConflict(err)) {
      lines.push(`  this upload was NOT pinned; its payment (${paymentTxid}) was shared with an existing pin and is already claimed against another CID; a fresh run will pay again and is the only way to pin this CID.`)
    } else {
      lines.push(`  this upload was NOT pinned; payment (${paymentTxid}) was broadcast but no claim transaction was returned. A fresh run will either find an existing claim or pay again.`)
    }

    lines.push(`  Cause: ${err.message}`)
    lines.push(`  Verify the payment: https://bch.loping.net/tx/${paymentTxid}`)
    lines.push(`  Re-run to pin this CID: node file-stage.js pin-claim-file -f ${filename} -n ${walletName}`)

    return lines.join('\n')
  }

  // Fetch and print the pin status. A transient status read failure is
  // reported but does not fail the command: the payment and claim are already
  // on-chain and the submit succeeded. A 404/not-found is different: the
  // service accepted the claim but recorded no pin, so fail closed with the
  // payment/claim txids instead of reporting success.
  async reportStatus (cid, inObj = {}) {
    console.log('\nChecking pin status...')

    let status
    try {
      status = await this.pinServiceUtil.getPinStatus(cid)
    } catch (err) {
      if (this.isNotFoundError(err)) {
        throw new Error(this.postSubmitNotRecordedMessage({ ...inObj, cid }))
      }
      console.log('Could not read the pin status yet. Check it later with:')
      console.log(`  node file-stage.js pin-status -c ${cid}`)
      if (inObj.paymentTxid) {
        console.log(`  Payment txid: ${inObj.paymentTxid}`)
      }
      if (inObj.claimTxid) {
        console.log(`  Claim txid:   ${inObj.claimTxid}`)
      }
      return null
    }

    if (this.isNotFoundStatus(status)) {
      throw new Error(this.postSubmitNotRecordedMessage({ ...inObj, cid }))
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
  // Fail CLOSED: a 404/not-found means no record yet (the normal case for a
  // new pin) and is safe to treat as unclaimed. Any other read failure
  // (network error, timeout, 5xx) is NOT proof that no claim exists — treating
  // it as unclaimed is how an agent double-pays. Throw instead so the command
  // exits non-zero without paying; --force-pin explicitly overrides this.
  async findExistingClaim (cid) {
    let status
    try {
      status = await this.pinServiceUtil.getPinStatus(cid)
    } catch (err) {
      if (this.isNotFoundError(err)) return null

      const reason = (err && err.message) || String(err)
      throw new Error(
        `claim check failed (${reason}) — NOT paying. Retry, or use --force-pin to override`
      )
    }

    if (this.isNotFoundStatus(status)) return null

    if (
      status &&
      typeof status === 'object' &&
      (Number(status.statusCode) >= 500 ||
        Number(status.status) >= 500 ||
        status.status === 'error' ||
        Boolean(status.error))
    ) {
      const code = status.statusCode || status.status
      const reason =
        status.message ||
        status.details ||
        status.error ||
        `HTTP ${code || 'server error'}`
      throw new Error(
        `claim check failed (${reason}) — NOT paying. Retry, or use --force-pin to override`
      )
    }

    return this.hasValidClaim(status) ? status : null
  }

  // True when an error represents an HTTP 404 / no-record response from
  // pin-status (including the wrapped request error whose axios cause carries
  // response.status). A DNS ENOTFOUND is not a 404.
  isNotFoundError (err) {
    let current = err
    for (let depth = 0; current && depth < 6; depth++) {
      if (current.notFound === true) return true
      if (Number(current.status) === 404) return true
      if (Number(current.statusCode) === 404) return true
      if (current.response) {
        if (Number(current.response.status) === 404) return true
        const data = current.response.data
        if (data && typeof data === 'object') {
          if (
            data.status === 'not-found' ||
            Number(data.status) === 404 ||
            Number(data.statusCode) === 404 ||
            data.notFound === true
          ) {
            return true
          }
        }
      }

      const message = typeof current.message === 'string' ? current.message : ''
      if (
        current.code !== 'ENOTFOUND' &&
        /status code 404\b|no pin record/i.test(message)
      ) {
        return true
      }

      current = current.cause
    }

    return false
  }

  // True when a resolved pin-status body itself says not-found.
  isNotFoundStatus (status) {
    if (!status || typeof status !== 'object') return false
    if (status.notFound === true) return true
    if (status.status === 'not-found') return true
    if (Number(status.status) === 404) return true
    if (Number(status.statusCode) === 404) return true
    return false
  }

  // A recovered record is only evidence for THIS run when it names at least
  // one of the txids this run broadcast.
  matchesRecoveredRecord (status, paymentTxid, claimTxid) {
    if (!status || typeof status !== 'object') return false
    return (
      status.proofOfBurnTxid === paymentTxid ||
      status.claimTxid === claimTxid
    )
  }

  // Message for a successful submit whose post-submit pin-status read says
  // the service recorded no pin (404 / not-found).
  postSubmitNotRecordedMessage (inObj = {}) {
    const { cid, paymentTxid, claimTxid } = inObj
    const lines = [
      'service accepted the claim but recorded no pin — do not retry the payment; report to the operator'
    ]
    if (cid) lines.push(`  CID: ${cid}`)
    lines.push(`  Payment txid: ${paymentTxid || 'unknown'}`)
    lines.push(`  Claim txid:   ${claimTxid || 'unknown'}`)
    return lines.join('\n')
  }

  // Print the idempotent-success message for an already-claimed CID.
  reportExistingClaim (inObj = {}) {
    const { cid, existingClaim } = inObj

    console.log('\nCID already has a valid pin claim — nothing was paid.')
    console.log(`  Payment txid: ${existingClaim.proofOfBurnTxid || 'unknown'}`)
    console.log(`  Claim txid:   ${existingClaim.claimTxid || 'unknown'}`)
    console.log(`  Verify with:  node file-stage.js pin-status -c ${cid}`)

    return this.alreadyPinnedResult(inObj)
  }

  // Build the idempotent-success result without paying or submitting anything.
  alreadyPinnedResult (inObj = {}) {
    const { cid, filename, fileSizeBytes, existingClaim } = inObj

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

  // PRE-PAYMENT guard: stop only when the pin-service explicitly says the claim
  // is valid. A rejected or partial record (validClaim: false, or txids with no
  // validity flag) must NOT stop the flow:
  //   - a REJECTED claim has to let the user re-quote and pay again, and
  //   - a payment-without-claim record still needs a claim to be built/submitted.
  hasValidClaim (status) {
    if (!status || typeof status !== 'object') return false
    return status.validClaim === true
  }

  // POST-SUBMIT recovery: a claim is recorded server-side once it is valid, or
  // once the record binds both the payment txid and the claim txid (the live
  // service sometimes omits `validClaim` on a freshly written record).
  claimRecorded (status) {
    if (!status || typeof status !== 'object') return false
    if (status.validClaim === true) return true
    return Boolean(status.claimTxid && status.proofOfBurnTxid)
  }

  // Read the pin status after a submit error, with a bounded retry.
  //
  // A single immediate read can land before the pin-service finishes writing
  // the record (the observed failure: the response socket dies shortly after
  // the claim is broadcast while the server still completes). Retry three
  // times with backoff. If no attempt sees a recorded claim, throw with the
  // txids so the CLI exits non-zero WITHOUT letting the caller re-pay.
  async getStatusAfterSubmitError (inObj = {}) {
    const { cid, paymentTxid, claimTxid, submitError } = inObj
    const delays = this.statusRecoveryDelaysMs
    const attempts = delays.length

    for (let i = 0; i < attempts; i++) {
      // Wait before each read: the first read is deliberately not immediate.
      await this.sleep(delays[i])

      let status
      try {
        status = await this.pinServiceUtil.getPinStatus(cid)
      } catch (err) {
        console.log(
          `Status check ${i + 1}/${attempts} after the submit error failed (${err.message}).`
        )
        continue
      }

      if (this.claimRecorded(status)) {
        return status
      }

      console.log(
        `Status check ${i + 1}/${attempts}: the pin-service has no valid claim for ${cid} yet.`
      )
    }

    const cause = submitError ? ` (submit error: ${submitError.message})` : ''
    const message =
      `The pin-service did not confirm a valid claim for ${cid} after ${attempts} status checks${cause}.\n` +
      `  Payment txid: ${paymentTxid}\n` +
      `  Claim txid:   ${claimTxid}\n` +
      '  do not re-run; finish with pin-claim\n' +
      `  Verify with:  node file-stage.js pin-status -c ${cid}\n` +
      `  Finish with:  node file-stage.js pin-claim -c ${cid} -p ${paymentTxid} -t ${claimTxid} -f <filename> -a <wallet address>`

    // The command wrapper prints this message once and exits non-zero.
    throw new Error(message)
  }

  // Resolve how long to wait for claim confirmation, in seconds. The CLI flag
  // wins over CLAIM_CONFIRM_TIMEOUT_SECONDS, which wins over the 30 minute
  // default.
  resolveClaimWaitSeconds (flags = {}) {
    const rawFlag = flags.claimWait
    if (rawFlag !== undefined && rawFlag !== null && rawFlag !== '') {
      const seconds = Number(rawFlag)
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new Error('--claim-wait must be a non-negative number of seconds.')
      }
      return seconds
    }

    const rawEnv = process.env.CLAIM_CONFIRM_TIMEOUT_SECONDS
    if (rawEnv !== undefined && rawEnv !== '') {
      const seconds = Number(rawEnv)
      if (Number.isFinite(seconds) && seconds >= 0) return seconds
    }

    return this.defaultClaimWaitSeconds
  }

  // True when a submit rejection is the pin-service's "claim TX not confirmed"
  // answer (F3). Accept the shape from the wire and from axios error causes.
  isClaimNotConfirmedError (err) {
    let current = err
    for (let depth = 0; current && depth < 5; depth++) {
      const texts = [current.message, current.error]
      if (current.response && current.response.data) {
        texts.push(
          current.response.data.details,
          current.response.data.message,
          current.response.data.error
        )
      }

      if (
        texts.some(
          text =>
            typeof text === 'string' &&
            (/not confirmed/i.test(text) || /\bF3\b/.test(text))
        )
      ) {
        return true
      }

      current = current.cause
    }

    return false
  }

  // True when a submit error is retryable inside the claim-wait budget:
  // F3 'not confirmed' rejections, transport failures (ECONNRESET, socket hang
  // up, EPIPE, fetch network errors) and HTTP 5xx responses. Non-retryable 4xx
  // (other than an F3 rejection) stay terminal and go to the recovery path.
  isRetryableSubmitError (err) {
    if (this.isClaimNotConfirmedError(err)) return true

    const transportCodes = new Set([
      'ECONNRESET',
      'EPIPE',
      'ECONNREFUSED',
      'ETIMEDOUT',
      'ENOTFOUND',
      'EAI_AGAIN',
      'EHOSTUNREACH',
      'ENETUNREACH'
    ])

    let current = err
    for (let depth = 0; current && depth < 6; depth++) {
      const code = typeof current.code === 'string' ? current.code.toUpperCase() : ''
      if (code && transportCodes.has(code)) return true

      const status = Number(
        current.status || (current.response && current.response.status)
      )
      if (Number.isFinite(status) && status >= 500 && status <= 599) return true

      const message = typeof current.message === 'string' ? current.message : ''
      if (
        /ECONNRESET|EPIPE|socket hang up|fetch failed|failed to fetch|network error|networkerror|status code 5\d\d|\b5\d{2}\b/i.test(
          message
        )
      ) {
        return true
      }

      current = current.cause
    }

    return false
  }

  // POST the claim, retrying with exponential backoff while the service says
  // the claim TX is not confirmed yet, or while the submit dies with a
  // retryable transport/5xx error. Non-retryable 4xx errors (other than F3
  // 'not confirmed') are thrown immediately for the existing recovery path.
  //
  // The claim TX has already been broadcast before this loop starts, so a
  // retry only re-POSTs the same paymentTxid/claimTxid; it can never double-pay.
  //
  // On timeout this throws an error marked `claimWaitTimeout` with the last
  // rejection as its cause, so the caller can fall back to the recovery path.
  async submitClaimWithWait (inObj = {}) {
    const {
      paymentTxid,
      cid,
      claimTxid,
      filename,
      address,
      timeoutMs = this.defaultClaimWaitSeconds * 1000,
      receipt = {},
      submitState = { attempts: 0 }
    } = inObj

    const capMs = this.submitRetryCapMs || SUBMIT_RETRY_CAP_MS
    let delayMs = this.submitRetryStartMs || SUBMIT_RETRY_START_MS
    let waitedMs = 0
    let attempt = 0

    while (true) {
      attempt += 1
      submitState.attempts = attempt
      this.recordReceipt({ ...receipt, submitAttempts: attempt })

      try {
        const result = await this.pinServiceUtil.submitClaim({
          paymentTxid,
          cid,
          claimTxid,
          filename,
          address
        })

        return { result, attempts: attempt }
      } catch (err) {
        this.recordReceipt({ ...receipt, submitAttempts: attempt })

        if (!this.isRetryableSubmitError(err)) {
          throw err
        }

        if (this.isClaimNotConfirmedError(err)) {
          console.log(
            `Claim not confirmed yet (submit attempt ${attempt}): ${err.message}`
          )
        } else {
          console.log(
            `Claim submit hit a retryable error (submit attempt ${attempt}): ${err.message}`
          )
        }

        const remainingMs = timeoutMs - waitedMs
        if (remainingMs <= 0) {
          const timeoutErr = new Error(
            `Timed out after ${Math.round(waitedMs / 1000)}s waiting for the claim TX to confirm: ${err.message}`
          )
          timeoutErr.claimWaitTimeout = true
          timeoutErr.cause = err
          throw timeoutErr
        }

        const sleepMs = Math.min(delayMs, capMs, remainingMs)
        console.log(
          `  Retrying submit in ${Math.round(sleepMs / 1000)}s (waited ${Math.round(waitedMs / 1000)}s of ${Math.round(timeoutMs / 1000)}s).`
        )

        await this.sleep(sleepMs)
        waitedMs += sleepMs
        delayMs = Math.min(delayMs * 2, capMs)
      }
    }
  }

  // Persist a local receipt without letting a filesystem problem abort a pin
  // whose transactions are already broadcast.
  recordReceipt (receipt = {}) {
    try {
      return this.receiptUtil.saveReceipt(receipt)
    } catch (err) {
      console.error(`Could not write local receipt: ${err.message}`)
      return null
    }
  }

  sleep (ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  validateFlags (flags = {}, command = {}) {
    const name = flags.name
    if (!name || name === '') {
      throw walletNameError('pin-claim-file', command)
    }

    const filename = flags.filename
    if (!filename || filename === '') {
      throw new Error('You must specify a filename with the -f flag.')
    }

    return true
  }
}

export default PinClaimFile
