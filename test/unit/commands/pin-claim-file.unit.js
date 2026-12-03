/*
  Unit tests for the pin-claim-file command (full PS010 v2 loop).
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import PinClaimFile from '../../../src/commands/pin-claim-file.js'

const CID = 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
const PAYOUT_ADDRESS = 'bitcoincash:qrhmpdplkmr2lwf8ekusaxzqntx7c9hp9utzcvkjcr'
const WALLET_ADDRESS = 'bitcoincash:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr'
const PAYMENT_TXID = 'be4b63156c93f58ed311d403d9f756deda9abbc81d0fef8fbe5d769538b4261c'
const CLAIM_TXID = 'c71e2f2cdf8658d90c61ac6183b8ffeeb359779807b317386044705d8352f0f2'

// Build a fake minimal-slp-wallet instance.
function fakeWallet ({ balance = 0.001, sendTxid = PAYMENT_TXID } = {}) {
  return {
    walletInfo: { cashAddress: WALLET_ADDRESS },
    initialize: sinon.stub().resolves(true),
    getBalance: sinon.stub().resolves(balance),
    send: sinon.stub().resolves(sendTxid)
  }
}

describe('#pin-claim-file', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new PinClaimFile()
    uut.sleep = sinon.stub().resolves(true)
    sandbox.stub(uut.fs, 'statSync').returns({ size: 100000 })
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#validateFlags()', () => {
    it('should return true with name and filename', () => {
      assert.equal(uut.validateFlags({ name: 'agent', filename: 'a.json' }), true)
    })

    it('should require a wallet name', () => {
      try {
        uut.validateFlags({ filename: 'a.json' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'wallet name with the -n flag')
      }
    })

    it('should require a filename', () => {
      try {
        uut.validateFlags({ name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'filename with the -f flag')
      }
    })
  })

  describe('#getFileSizeBytes()', () => {
    it('should return the file size', () => {
      assert.equal(uut.getFileSizeBytes('a.json'), 100000)
    })

    it('should refuse an empty file', () => {
      uut.fs.statSync.returns({ size: 0 })

      try {
        uut.getFileSizeBytes('a.json')
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Refusing to pin an empty file')
      }
    })
  })

  describe('#pinClaimFile()', () => {
    it('should stage, quote, pay, claim, submit and report', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox
        .stub(uut.ipfsFileUpload, 'fileUpload')
        .resolves({ success: true, cid: CID })

      const quoteStub = sandbox
        .stub(uut.pinServiceUtil, 'getQuote')
        .resolves({ address: PAYOUT_ADDRESS, satsPerMb: 2000, satsRequired: 546 })

      const createClaimStub = sandbox
        .stub(uut.walletUtil, 'instancePsffpp')
        .returns({
          createPinClaimBCH: sandbox.stub().resolves({
            paymentTxid: PAYMENT_TXID,
            claimTxid: CLAIM_TXID
          })
        })

      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true })

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      // First call: the pre-payment idempotency check (no claim yet).
      statusStub.onFirstCall().resolves({ cid: CID, dataPinned: false })
      // Second call: the status report after the claim is validated.
      statusStub.onSecondCall().resolves({
        cid: CID,
        dataPinned: true,
        validClaim: true
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      // The quote used the real file size.
      assert.equal(quoteStub.firstCall.args[0].fileSizeBytes, 100000)

      // The payment went to the advertised address for the quoted amount.
      assert.deepEqual(wallet.send.firstCall.args[0], [
        { address: PAYOUT_ADDRESS, amountSat: 546 }
      ])

      // The claim TX was built with the payment txid.
      const claimArgs = uut.walletUtil.instancePsffpp.firstCall.returnValue
        .createPinClaimBCH.firstCall.args[0]
      assert.equal(claimArgs.cid, CID)
      assert.equal(claimArgs.filename, 'a.json')
      assert.equal(claimArgs.paymentTxid, PAYMENT_TXID)

      // The claim was submitted with the payment txid in proofOfBurnTxid.
      const submitArgs = submitStub.firstCall.args[0]
      assert.equal(submitArgs.paymentTxid, PAYMENT_TXID)
      assert.equal(submitArgs.claimTxid, CLAIM_TXID)
      assert.equal(submitArgs.cid, CID)
      assert.equal(submitArgs.filename, 'a.json')
      assert.equal(submitArgs.address, WALLET_ADDRESS)

      assert.equal(result.cid, CID)
      assert.equal(result.paymentTxid, PAYMENT_TXID)
      assert.equal(result.claimTxid, CLAIM_TXID)
      assert.equal(result.satsPaid, 546)
      assert.isTrue(result.pinStatus.dataPinned)
      assert.equal(createClaimStub.callCount, 1)
    })

    it('should skip staging when a CID is supplied', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      const uploadStub = sandbox.stub(uut.ipfsFileUpload, 'fileUpload')

      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 546
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox.stub(uut.pinServiceUtil, 'submitClaim').resolves({ success: true })
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({ cid: CID })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent', cid: CID })

      assert.equal(uploadStub.callCount, 0)
      assert.equal(result.cid, CID)
    })

    it('should stop before paying if the wallet has insufficient BCH', async () => {
      const wallet = fakeWallet({ balance: 0 })
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 546
      })

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Insufficient BCH')
        assert.include(err.message, 'escalate')
      }

      assert.equal(wallet.send.callCount, 0)
    })

    it('should stop idempotently without paying when the CID already has a valid claim', async () => {
      const wallet = fakeWallet()
      const walletStub = sandbox
        .stub(uut.walletUtil, 'instanceWallet')
        .resolves(wallet)
      const quoteStub = sandbox.stub(uut.pinServiceUtil, 'getQuote')
      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')
      const statusStub = sandbox
        .stub(uut.pinServiceUtil, 'getPinStatus')
        .resolves({
          cid: CID,
          validClaim: true,
          proofOfBurnTxid: PAYMENT_TXID,
          claimTxid: CLAIM_TXID,
          dataPinned: true
        })

      const result = await uut.pinClaimFile({
        filename: 'a.json',
        name: 'agent',
        cid: CID
      })

      // The guard consulted the pin-service exactly once, before any payment.
      assert.equal(statusStub.callCount, 1)
      assert.equal(statusStub.firstCall.args[0], CID)

      // Idempotent success: no wallet, no quote, no payment, no claim.
      assert.equal(walletStub.callCount, 0)
      assert.equal(quoteStub.callCount, 0)
      assert.equal(wallet.send.callCount, 0)
      assert.equal(submitStub.callCount, 0)

      assert.isTrue(result.alreadyPinned)
      assert.equal(result.satsPaid, 0)
      assert.equal(result.cid, CID)
      assert.equal(result.paymentTxid, PAYMENT_TXID)
      assert.equal(result.claimTxid, CLAIM_TXID)
    })

    it('should stop before paying when the pin record already has claim txids', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.pinServiceUtil, 'getQuote')
      sandbox.stub(uut.pinServiceUtil, 'submitClaim')
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({
        cid: CID,
        proofOfBurnTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID
      })

      const result = await uut.pinClaimFile({
        filename: 'a.json',
        name: 'agent',
        cid: CID
      })

      assert.isTrue(result.alreadyPinned)
      assert.equal(result.satsPaid, 0)
      assert.equal(wallet.send.callCount, 0)
    })

    it('should report success when submitClaim dies after the claim was recorded', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 546
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })

      // The POST response dies, but the service recorded the claim.
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(new Error('socket hang up'))

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().resolves({
        cid: CID,
        validClaim: true,
        proofOfBurnTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      // Success despite the response socket error: paid and submitted once.
      assert.equal(submitStub.callCount, 1)
      assert.equal(wallet.send.callCount, 1)
      assert.equal(statusStub.callCount, 2)
      assert.isTrue(result.claimResult.success)
      assert.isTrue(result.claimResult.recovered)
      assert.isTrue(result.pinStatus.validClaim)
      assert.equal(result.paymentTxid, PAYMENT_TXID)
      assert.equal(result.claimTxid, CLAIM_TXID)
      assert.equal(result.satsPaid, 546)

      // The status was already known, so there was no need to wait and re-check.
      assert.isTrue(uut.sleep.notCalled)
    })

    it('should report success when the record binds both txids but omits validClaim', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 546
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(new Error('socket hang up'))

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().resolves({
        cid: CID,
        proofOfBurnTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      assert.isTrue(result.claimResult.recovered)
      assert.equal(result.claimTxid, CLAIM_TXID)
    })

    it('should propagate the submit error when the claim is not valid server-side', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 546
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(new Error('socket hang up'))

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().resolves({ cid: CID, validClaim: false })

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'socket hang up')
      }

      assert.equal(wallet.send.callCount, 1)
      assert.equal(statusStub.callCount, 2)
    })

    it('should propagate the submit error when the status cannot be read', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 546
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(new Error('socket hang up'))

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().rejects(new Error('service unavailable'))

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'socket hang up')
      }
    })
  })

  describe('#run()', () => {
    it('should return the idempotent result on an already-pinned retry', async () => {
      sandbox
        .stub(uut, 'pinClaimFile')
        .resolves({ cid: CID, alreadyPinned: true, satsPaid: 0 })

      const result = await uut.run({ filename: 'a.json', name: 'agent' })

      assert.isTrue(result.alreadyPinned)
      assert.equal(result.satsPaid, 0)
    })

    it('should throw on error so the CLI can exit non-zero', async () => {
      sandbox.stub(uut, 'pinClaimFile').rejects(new Error('test error'))

      try {
        await uut.run({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'test error')
      }
    })
  })
})
