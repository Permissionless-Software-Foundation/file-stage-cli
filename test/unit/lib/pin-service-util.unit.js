/*
  Unit tests for the PinServiceUtil library (PS010 v2 client helpers).
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import PinServiceUtil from '../../../src/lib/pin-service-util.js'

const PAYOUT_ADDRESS = 'bitcoincash:qrhmpdplkmr2lwf8ekusaxzqntx7c9hp9utzcvkjcr'
const CID = 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
const PAYMENT_TXID = 'be4b63156c93f58ed311d403d9f756deda9abbc81d0fef8fbe5d769538b4261c'
const CLAIM_TXID = 'c71e2f2cdf8658d90c61ac6183b8ffeeb359779807b317386044705d8352f0f2'

describe('#pin-service-util', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new PinServiceUtil()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#getPaymentAddress()', () => {
    it('should return the payout address and rate', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { address: PAYOUT_ADDRESS, satsPerMb: 2000 }
      })

      const result = await uut.getPaymentAddress()

      assert.equal(result.address, PAYOUT_ADDRESS)
      assert.equal(result.satsPerMb, 2000)
      assert.isTrue(
        uut.axios.get.calledWith(
          `${uut.config.pinService}/ipfs/payment-address`
        )
      )
    })

    it('should fail closed if the address is missing', async () => {
      try {
        sandbox.stub(uut.axios, 'get').resolves({ data: { satsPerMb: 2000 } })

        await uut.getPaymentAddress()

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'did not return a payout address')
      }
    })

    it('should fail closed if satsPerMb is not usable', async () => {
      try {
        sandbox.stub(uut.axios, 'get').resolves({
          data: { address: PAYOUT_ADDRESS, satsPerMb: 0 }
        })

        await uut.getPaymentAddress()

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'did not return a usable satsPerMb')
      }
    })
  })

  describe('#getQuote()', () => {
    it('should apply the dust floor for a file under 100 KB', async () => {
      sandbox.stub(uut, 'getPaymentAddress').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000
      })

      // 0.1 MB * 2000 sats/MB = 200 sats, below the 546-sat dust floor.
      const result = await uut.getQuote({ fileSizeBytes: 100000 })

      assert.equal(result.satsPerMb, 2000)
      assert.equal(result.satsRequired, 546)
    })

    it('should meter files above 100 KB', async () => {
      sandbox.stub(uut, 'getPaymentAddress').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 5000
      })

      // 1 MB * 5000 sats/MB = 5000 sats.
      const result = await uut.getQuote({ fileSizeBytes: 1000000 })

      assert.equal(result.satsRequired, 5000)
    })

    it('should throw if fileSizeBytes is not usable', async () => {
      try {
        await uut.getQuote({ fileSizeBytes: 0 })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'fileSizeBytes must be a finite number > 0')
      }
    })
  })

  describe('#submitClaim()', () => {
    it('should POST the claim with the payment txid in proofOfBurnTxid', async () => {
      const postStub = sandbox.stub(uut.axios, 'post').resolves({
        data: { success: true }
      })

      const result = await uut.submitClaim({
        paymentTxid: PAYMENT_TXID,
        cid: CID,
        claimTxid: CLAIM_TXID,
        filename: 'test.json',
        address: PAYOUT_ADDRESS
      })

      assert.isTrue(result.success)

      const [url, body] = postStub.firstCall.args
      assert.equal(url, `${uut.config.pinService}/ipfs/pin-claim`)
      assert.equal(body.proofOfBurnTxid, PAYMENT_TXID)
      assert.equal(body.cid, CID)
      assert.equal(body.claimTxid, CLAIM_TXID)
      assert.equal(body.filename, 'test.json')
      assert.equal(body.address, PAYOUT_ADDRESS)
    })

    it('should throw if the pin-service rejects the claim', async () => {
      try {
        sandbox.stub(uut.axios, 'post').resolves({
          data: { success: false, message: 'F5: insufficient sats' }
        })

        await uut.submitClaim({
          paymentTxid: PAYMENT_TXID,
          cid: CID,
          claimTxid: CLAIM_TXID,
          filename: 'test.json',
          address: PAYOUT_ADDRESS
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'F5: insufficient sats')
      }
    })

    it('should require every claim field', async () => {
      try {
        await uut.submitClaim({ paymentTxid: PAYMENT_TXID, cid: CID })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'claimTxid is required')
      }
    })
  })

  describe('#getPinStatus()', () => {
    it('should GET /ipfs/pin-status/:cid', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: { cid: CID, dataPinned: true }
      })

      const result = await uut.getPinStatus(CID)

      assert.equal(result.cid, CID)
      assert.isTrue(result.dataPinned)
      assert.isTrue(
        uut.axios.get.calledWith(
          `${uut.config.pinService}/ipfs/pin-status/${CID}`
        )
      )
    })

    it('should throw if cid is missing', async () => {
      try {
        await uut.getPinStatus()

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'cid is required')
      }
    })
  })
})
