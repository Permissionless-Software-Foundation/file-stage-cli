/*
  Stage a file, pay for the pin in BCH, submit the Pin Claim, and report the
  pin status. This is the complete PS010 v2.0.0 (BCH-only) loop in one command.

  Steps:
    1. Upload the file from files/ to ipfs-file-stager (unless a CID is given).
    2. GET /ipfs/payment-address  -> { address, satsPerMb }.
    3. Compute requiredSats (metered, 100 KB minimum, 546-sat dust floor).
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
    this.sleep = this.sleep.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const result = await this.pinClaimFile(flags)

      return result
    } catch (err) {
      console.error('Error in pin-claim-file:', err.message)
      return 0
    }
  }

  // Execute the full pay-then-claim flow. Returns a summary object.
  async pinClaimFile (flags = {}) {
    try {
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
      const claimResult = await this.pinServiceUtil.submitClaim({
        paymentTxid,
        cid,
        claimTxid,
        filename,
        address: wallet.walletInfo.cashAddress
      })
      console.log(`Claim submitted: ${JSON.stringify(claimResult)}`)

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
    } catch (err) {
      console.error('Error in pinClaimFile()')
      throw err
    }
  }

  // Size of a file in files/, in bytes.
  getFileSizeBytes (filename) {
    const filePath = `${__dirname}../../files/${filename}`
    const stats = this.fs.statSync(filePath)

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
