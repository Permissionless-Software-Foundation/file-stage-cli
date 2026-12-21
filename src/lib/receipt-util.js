/*
  Local, machine-readable receipts for pin claims.

  A pin claim is a multi-step process: pay BCH, broadcast a Pin Claim TX, then
  ask the pin-service to validate and pin the file. If anything fails after the
  transactions are broadcast, the agent still needs the payment txid, the claim
  txid and the attempt count. Storing a tiny JSON receipt under
  ./.file-stage/receipts/<cid>.json lets both the CLI (pin-status) and external
  agents read that state without scraping console output.

  The directory is git-ignored. Receipts never contain wallet secrets.
*/

// Global npm libraries
import fs from 'fs'
import path from 'path'

// Hack to get __dirname back.
// https://blog.logrocket.com/alternatives-dirname-node-js-es-modules/
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

// Absolute path of the receipts directory, resolved from the repository root
// (same convention as .wallets/).
const RECEIPTS_DIR = path.resolve(__dirname, '../../.file-stage/receipts')

class ReceiptUtil {
  constructor (localConfig = {}) {
    this.fs = localConfig.fs || fs
    this.receiptsDir = localConfig.receiptsDir || RECEIPTS_DIR

    this.receiptPath = this.receiptPath.bind(this)
    this.saveReceipt = this.saveReceipt.bind(this)
    this.readReceipt = this.readReceipt.bind(this)
  }

  // Absolute path of the receipt for a CID. Rejects path separators so a
  // hostile CID can not escape the receipts directory.
  receiptPath (cid) {
    if (!cid || typeof cid !== 'string') {
      throw new Error('cid is required for a receipt.')
    }
    if (/[\\/]/.test(cid) || cid.includes('..')) {
      throw new Error('cid must not contain path separators.')
    }

    return path.join(this.receiptsDir, `${cid}.json`)
  }

  // Write a receipt. Only the documented fields are persisted; `pinnedAt` is
  // included only when known.
  saveReceipt (inObj = {}) {
    const { cid, filename, paymentTxid, claimTxid, pinnedAt, submitAttempts } = inObj

    if (!cid) throw new Error('cid is required to save a receipt.')

    const receipt = {
      cid,
      filename: filename || null,
      paymentTxid: paymentTxid || null,
      claimTxid: claimTxid || null,
      submitAttempts: Number.isFinite(Number(submitAttempts))
        ? Number(submitAttempts)
        : 0
    }
    if (pinnedAt) receipt.pinnedAt = pinnedAt

    const filePath = this.receiptPath(cid)
    this.fs.mkdirSync(this.receiptsDir, { recursive: true })
    this.fs.writeFileSync(filePath, `${JSON.stringify(receipt, null, 2)}\n`)

    return receipt
  }

  // Read a receipt, or return null when it does not exist or is unreadable.
  readReceipt (cid) {
    let filePath
    try {
      filePath = this.receiptPath(cid)
    } catch (err) {
      return null
    }

    let raw
    try {
      raw = this.fs.readFileSync(filePath, 'utf8')
    } catch (err) {
      return null
    }

    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch (err) {
      return null
    }
  }
}

export default ReceiptUtil
