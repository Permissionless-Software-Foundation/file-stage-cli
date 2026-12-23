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

    it('should name the cause, PIN_SERVICE_URL and the public service on a connection failure', async () => {
      // This is the shape axios produces for a refused connection, including
      // the empty message that used to produce an empty error line.
      const connectErr = new Error('')
      connectErr.code = 'ECONNREFUSED'

      try {
        sandbox.stub(uut.axios, 'get').rejects(connectErr)
        await uut.getPaymentAddress()

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.isNotEmpty(err.message)
        assert.include(err.message, 'ECONNREFUSED')
        assert.include(err.message, 'PIN_SERVICE_URL')
        assert.include(err.message, uut.config.pinService)
        assert.include(err.message, uut.config.walletUrl)
        assert.equal(err.cause, connectErr)
      }
    })

    it('should report the error code when the message is empty and not a connect error', async () => {
      const badResponse = new Error('')
      badResponse.code = 'ERR_BAD_RESPONSE'

      try {
        sandbox.stub(uut.axios, 'get').rejects(badResponse)
        await uut.getPaymentAddress()

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'ERR_BAD_RESPONSE')
        assert.include(err.message, 'PIN_SERVICE_URL')
      }
    })
  })

  describe('#getQuote()', () => {
    it('should apply the flat 4,000-sat minimum payment for a small file', async () => {
      sandbox.stub(uut, 'getPaymentAddress').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000
      })

      // 100,000 bytes (0.1 MB) * 2000 sats/MB = 200 sats, below the flat
      // 4,000-sat minimum payment.
      const result = await uut.getQuote({ fileSizeBytes: 100000 })

      assert.equal(result.satsPerMb, 2000)
      assert.equal(result.satsRequired, 4000)
    })

    it('should stop applying the minimum payment at the meter crossover', async () => {
      sandbox.stub(uut, 'getPaymentAddress').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 5700
      })

      // 700,000 bytes -> ceil(700000 * 5700 / 1e6) = 3990 sats -> 4,000 floor.
      const below = await uut.getQuote({ fileSizeBytes: 700000 })
      assert.equal(below.satsRequired, 4000)

      // 1 MB @ 5700 sats/MB = 5700 sats, above the floor.
      const above = await uut.getQuote({ fileSizeBytes: 1000000 })
      assert.equal(above.satsRequired, 5700)
    })

    it('should meter files above the minimum payment floor', async () => {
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

    it('should surface `details` for a soft rejection (HTTP 200 F9)', async () => {
      const details = `F9: Payment TX ${PAYMENT_TXID} is already claimed by CID ${CID}`

      try {
        sandbox.stub(uut.axios, 'post').resolves({
          data: { success: false, details }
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
        assert.include(err.message, details)
        assert.include(err.message, 'already claimed by CID')
        assert.notInclude(err.message, 'The pin-service rejected the Pin Claim.')
      }
    })

    it('should prefer `details` over `message` when both are present', async () => {
      try {
        sandbox.stub(uut.axios, 'post').resolves({
          data: {
            success: false,
            details: 'F3: claim TX does not pay the quoted amount',
            message: 'Bad Request'
          }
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
        assert.include(err.message, 'F3: claim TX does not pay the quoted amount')
        assert.notInclude(err.message, 'Bad Request')
      }
    })

    it('should fall back to `message` when `details` is absent', async () => {
      try {
        sandbox.stub(uut.axios, 'post').resolves({
          data: { success: false, message: 'No such mempool or blockchain transaction' }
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
        assert.include(err.message, 'No such mempool or blockchain transaction')
        assert.notInclude(err.message, 'The pin-service rejected the Pin Claim.')
      }
    })

    it('should use the generic text when the rejection body is empty', async () => {
      try {
        sandbox.stub(uut.axios, 'post').resolves({ data: { success: false } })

        await uut.submitClaim({
          paymentTxid: PAYMENT_TXID,
          cid: CID,
          claimTxid: CLAIM_TXID,
          filename: 'test.json',
          address: PAYOUT_ADDRESS
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(err.message, 'The pin-service rejected the Pin Claim.')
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

    it('should report the cause and PIN_SERVICE_URL on a request error', async () => {
      try {
        sandbox.stub(uut.axios, 'get').rejects(new Error('read ECONNRESET'))
        await uut.getPinStatus(CID)

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'read ECONNRESET')
        assert.include(err.message, 'PIN_SERVICE_URL')
        assert.include(err.message, uut.config.walletUrl)
      }
    })
  })
})
