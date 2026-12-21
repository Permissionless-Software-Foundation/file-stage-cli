/*
  Submit a Pin Claim to the pin-service, for a payment and claim transaction
  that have already been generated on the BCH blockchain.

  PS010 v2 (BCH-only): the `-p` flag is the BCH **payment** txid (the sats paid
  to the pin-service payout address), NOT a PSF token burn. The claim TX's
  OP_RETURN field 2 must contain that same payment txid. The field is still
  named `proofOfBurnTxid` on the wire (PS010 §5.2).

  Most agents should use `pin-claim-file` instead. This command is for resumes
  and for clients that generate the transactions themselves.
*/

// Local libraries
import PinServiceUtil from '../lib/pin-service-util.js'
import ReceiptUtil from '../lib/receipt-util.js'

class PinClaim {
  constructor () {
    // Encapsulate dependencies
    this.pinServiceUtil = new PinServiceUtil()
    this.receiptUtil = new ReceiptUtil()

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.pinClaim = this.pinClaim.bind(this)
    this.recordReceipt = this.recordReceipt.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    this.validateFlags(flags)

    const result = await this.pinClaim(flags)

    console.log(result)

    return true
  }

  // POST the claim to the pin-service. Errors propagate to file-stage.js, which
  // prints them once and exits non-zero.
  //
  // A local receipt is written before the POST so an agent can still recover
  // the txids if the submit fails. This command submits once; the waiting loop
  // lives in pin-claim-file.
  async pinClaim (flags = {}) {
    const receipt = {
      cid: flags.cid,
      filename: flags.filename,
      paymentTxid: flags.proofOfBurnTxid,
      claimTxid: flags.claimTxid,
      submitAttempts: 1
    }
    this.recordReceipt(receipt)

    const result = await this.pinServiceUtil.submitClaim({
      paymentTxid: flags.proofOfBurnTxid,
      cid: flags.cid,
      claimTxid: flags.claimTxid,
      filename: flags.filename,
      address: flags.address
    })

    if (result && result.dataPinned === true) {
      this.recordReceipt({ ...receipt, pinnedAt: new Date().toISOString() })
    }

    return result
  }

  // Persist a local receipt without letting a filesystem problem mask the
  // submit result.
  recordReceipt (receipt = {}) {
    try {
      return this.receiptUtil.saveReceipt(receipt)
    } catch (err) {
      console.error(`Could not write local receipt: ${err.message}`)
      return null
    }
  }

  // Validate the command line flags.
  validateFlags (flags = {}) {
    const cid = flags.cid
    if (!cid || cid === '') {
      throw new Error('You must specify a CID with the -c flag.')
    }

    const proofOfBurnTxid = flags.proofOfBurnTxid
    if (!proofOfBurnTxid || proofOfBurnTxid === '') {
      throw new Error(
        'You must specify the BCH payment txid with the -p flag.'
      )
    }

    const claimTxid = flags.claimTxid
    if (!claimTxid || claimTxid === '') {
      throw new Error('You must specify a claim txid with the -t flag.')
    }

    const filename = flags.filename
    if (!filename || filename === '') {
      throw new Error('You must specify a filename with the -f flag.')
    }

    const address = flags.address
    if (!address || address === '') {
      throw new Error('You must specify an address with the -a flag.')
    }

    return true
  }
}

export default PinClaim
