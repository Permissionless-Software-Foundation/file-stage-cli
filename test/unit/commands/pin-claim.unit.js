/*
  Unit tests for the pin-claim command (submit an existing claim).
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Local libraries
import PinClaim from '../../../src/commands/pin-claim.js'

const CID = 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
const PAYMENT_TXID = 'be4b63156c93f58ed311d403d9f756deda9abbc81d0fef8fbe5d769538b4261c'
const CLAIM_TXID = 'c71e2f2cdf8658d90c61ac6183b8ffeeb359779807b317386044705d8352f0f2'
const ADDRESS = 'bitcoincash:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr'

const FLAGS = {
  cid: CID,
  proofOfBurnTxid: PAYMENT_TXID,
  claimTxid: CLAIM_TXID,
  filename: 'test.json',
  address: ADDRESS
}

describe('#pin-claim', () => {
  let uut
  let sandbox
  let receiptsDir

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new PinClaim()
    receiptsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fscli-receipts-'))
    uut.receiptUtil.receiptsDir = receiptsDir
  })

  afterEach(() => {
    sandbox.restore()
    fs.rmSync(receiptsDir, { recursive: true, force: true })
  })

  describe('#validateFlags()', () => {
    it('should return true with all flags supplied', () => {
      assert.equal(uut.validateFlags(FLAGS), true)
    })

    it('should require a cid', () => {
      try {
        uut.validateFlags({ ...FLAGS, cid: '' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'CID with the -c flag')
      }
    })

    it('should require the BCH payment txid', () => {
      try {
        uut.validateFlags({ ...FLAGS, proofOfBurnTxid: '' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'BCH payment txid with the -p flag')
      }
    })

    it('should require a claim txid', () => {
      try {
        uut.validateFlags({ ...FLAGS, claimTxid: '' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'claim txid with the -t flag')
      }
    })

    it('should require a filename', () => {
      try {
        uut.validateFlags({ ...FLAGS, filename: '' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'filename with the -f flag')
      }
    })

    it('should require an address', () => {
      try {
        uut.validateFlags({ ...FLAGS, address: '' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'address with the -a flag')
      }
    })
  })

  describe('#pinClaim()', () => {
    it('should pass the payment txid as proofOfBurnTxid', async () => {
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true })

      const result = await uut.pinClaim(FLAGS)

      assert.isTrue(result.success)
      const body = submitStub.firstCall.args[0]
      assert.equal(body.paymentTxid, PAYMENT_TXID)
      assert.equal(body.cid, CID)
      assert.equal(body.claimTxid, CLAIM_TXID)
      assert.equal(body.filename, 'test.json')
      assert.equal(body.address, ADDRESS)
    })
  })

  describe('#pinClaim() receipt', () => {
    it('should persist a local receipt with the claim txids', async () => {
      sandbox.stub(uut.pinServiceUtil, 'submitClaim').resolves({ success: true })

      await uut.pinClaim(FLAGS)

      const receipt = uut.receiptUtil.readReceipt(CID)
      assert.deepEqual(receipt, {
        cid: CID,
        filename: 'test.json',
        paymentTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID,
        submitAttempts: 1
      })
    })

    it('should add pinnedAt when the service reports dataPinned', async () => {
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true, dataPinned: true })

      await uut.pinClaim(FLAGS)

      const receipt = uut.receiptUtil.readReceipt(CID)
      assert.isString(receipt.pinnedAt)
      assert.equal(receipt.submitAttempts, 1)
    })
  })

  describe('#run()', () => {
    it('should submit the claim', async () => {
      sandbox.stub(uut, 'pinClaim').resolves({ success: true })

      const result = await uut.run(FLAGS)

      assert.equal(result, true)
    })

    it('should throw on error so the CLI can exit non-zero', async () => {
      sandbox.stub(uut, 'pinClaim').rejects(new Error('rejected'))

      try {
        await uut.run(FLAGS)
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'rejected')
      }
    })

    it('should throw on validation failure', async () => {
      try {
        await uut.run({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'CID with the -c flag')
      }
    })
  })
})
