/*
  Unit tests for the local pin-claim receipt store.
*/

// Global npm libraries
import { assert } from 'chai'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Local libraries
import ReceiptUtil from '../../../src/lib/receipt-util.js'

const CID = 'bafkreicpvbqns2yykpxzz4iom2bteaajh4qkddu22hkcfxvvn5swf364qe'
const PAYMENT_TXID = 'be4b63156c93f58ed311d403d9f756deda9abbc81d0fef8fbe5d769538b4261c'
const CLAIM_TXID = 'c71e2f2cdf8658d90c61ac6183b8ffeeb359779807b317386044705d8352f0f2'

describe('#receipt-util', () => {
  let uut
  let tempDir

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fscli-receipts-'))
    uut = new ReceiptUtil({ receiptsDir: tempDir })
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('should save and read a receipt under <cid>.json', () => {
    const saved = uut.saveReceipt({
      cid: CID,
      filename: 'test.json',
      paymentTxid: PAYMENT_TXID,
      claimTxid: CLAIM_TXID,
      submitAttempts: 2
    })

    assert.deepEqual(saved, {
      cid: CID,
      filename: 'test.json',
      paymentTxid: PAYMENT_TXID,
      claimTxid: CLAIM_TXID,
      submitAttempts: 2
    })
    assert.equal(uut.receiptPath(CID), path.join(tempDir, `${CID}.json`))
    assert.deepEqual(uut.readReceipt(CID), saved)
  })

  it('should include pinnedAt only when supplied', () => {
    uut.saveReceipt({
      cid: CID,
      filename: 'test.json',
      paymentTxid: PAYMENT_TXID,
      claimTxid: CLAIM_TXID,
      submitAttempts: 1
    })
    assert.notProperty(uut.readReceipt(CID), 'pinnedAt')

    uut.saveReceipt({
      cid: CID,
      filename: 'test.json',
      paymentTxid: PAYMENT_TXID,
      claimTxid: CLAIM_TXID,
      submitAttempts: 3,
      pinnedAt: '2026-12-21T00:00:00.000Z'
    })
    const receipt = uut.readReceipt(CID)
    assert.equal(receipt.pinnedAt, '2026-12-21T00:00:00.000Z')
    assert.equal(receipt.submitAttempts, 3)
  })

  it('should return null when no receipt exists', () => {
    assert.isNull(uut.readReceipt(CID))
  })

  it('should return null for unreadable JSON', () => {
    fs.writeFileSync(path.join(tempDir, `${CID}.json`), 'not json')
    assert.isNull(uut.readReceipt(CID))
  })

  it('should reject a CID containing path separators', () => {
    try {
      uut.saveReceipt({ cid: '../escape', submitAttempts: 0 })
      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, 'must not contain path separators')
    }

    assert.isNull(uut.readReceipt('../escape'))
  })

  it('should require a cid to save a receipt', () => {
    try {
      uut.saveReceipt({ submitAttempts: 0 })
      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, 'cid is required')
    }
  })
})
