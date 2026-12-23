/*
  Unit tests for the pin-claim-file command (full PS010 v2 loop).
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Local libraries
import PinClaimFile from '../../../src/commands/pin-claim-file.js'

const CID = 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
const LOCAL_CID = 'bafkreicpvbqns2yykpxzz4iom2bteaajh4qkddu22hkcfxvvn5swf364qe'
const PAYOUT_ADDRESS = 'bitcoincash:qrhmpdplkmr2lwf8ekusaxzqntx7c9hp9utzcvkjcr'
const WALLET_ADDRESS = 'bitcoincash:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr'
const PAYMENT_TXID = 'be4b63156c93f58ed311d403d9f756deda9abbc81d0fef8fbe5d769538b4261c'
const CLAIM_TXID = 'c71e2f2cdf8658d90c61ac6183b8ffeeb359779807b317386044705d8352f0f2'

// Build a fake minimal-slp-wallet instance. `balance` is in satoshis, which
// is what minimal-slp-wallet's getBalance() returns.
function fakeWallet ({ balance = 100000, sendTxid = PAYMENT_TXID } = {}) {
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
  let receiptsDir

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new PinClaimFile()
    uut.sleep = sinon.stub().resolves(true)
    receiptsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fscli-receipts-'))
    uut.receiptUtil.receiptsDir = receiptsDir
    sandbox.stub(uut.fs, 'statSync').returns({ size: 100000 })
    // The pre-staging guard derives the CID locally. Keep it deterministic and
    // matching the CID the fake stager returns unless a test overrides it.
    sandbox.stub(uut.cidUtil, 'deriveCidFromFile').returns(CID)
  })

  afterEach(() => {
    sandbox.restore()
    delete process.env.CLAIM_CONFIRM_TIMEOUT_SECONDS
    fs.rmSync(receiptsDir, { recursive: true, force: true })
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

    it('should suggest -n when a positional wallet name is supplied', () => {
      try {
        uut.validateFlags(
          { filename: 'a.json' },
          { args: ['bogus-wallet'] }
        )
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          'No wallet name provided via -n. Did you mean: node file-stage.js pin-claim-file -n bogus-wallet ?'
        )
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

  describe('#hasValidClaim() / #claimRecorded()', () => {
    it('should only treat validClaim === true as a pre-payment stop', () => {
      assert.isTrue(uut.hasValidClaim({ validClaim: true }))
      assert.isFalse(
        uut.hasValidClaim({
          validClaim: false,
          proofOfBurnTxid: PAYMENT_TXID,
          claimTxid: CLAIM_TXID
        })
      )
      assert.isFalse(
        uut.hasValidClaim({
          proofOfBurnTxid: PAYMENT_TXID,
          claimTxid: CLAIM_TXID
        })
      )
      assert.isFalse(uut.hasValidClaim(null))
    })

    it('should accept both txids as a post-submit recovery signal', () => {
      assert.isTrue(uut.claimRecorded({ validClaim: true }))
      assert.isTrue(
        uut.claimRecorded({
          proofOfBurnTxid: PAYMENT_TXID,
          claimTxid: CLAIM_TXID
        })
      )
      assert.isFalse(uut.claimRecorded({ proofOfBurnTxid: PAYMENT_TXID }))
      assert.isFalse(uut.claimRecorded({ validClaim: false }))
      assert.isFalse(uut.claimRecorded(undefined))
    })
  })

  describe('#payForPin()', () => {
    const PIN_COST = 3329

    it('should refuse a 100-sat balance against a 3,329-sat pin', async () => {
      const wallet = fakeWallet({ balance: 100 })

      try {
        await uut.payForPin({
          wallet,
          address: PAYOUT_ADDRESS,
          satsRequired: PIN_COST
        })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Insufficient BCH')
        assert.include(err.message, 'has 100 sats')
        assert.include(err.message, `costs ${PIN_COST} sats`)
        assert.include(err.message, 'escalate')
      }

      // The guard must stop before any broadcast.
      assert.equal(wallet.send.callCount, 0)
    })

    it('should pass when a 12,819-sat balance covers the pin cost', async () => {
      const wallet = fakeWallet({ balance: 12819 })

      const txid = await uut.payForPin({
        wallet,
        address: PAYOUT_ADDRESS,
        satsRequired: PIN_COST
      })

      assert.equal(txid, PAYMENT_TXID)
      assert.deepEqual(wallet.send.firstCall.args[0], [
        { address: PAYOUT_ADDRESS, amountSat: PIN_COST }
      ])
    })

    it('should treat a string balance as satoshis', async () => {
      const poorWallet = fakeWallet({ balance: '100' })

      try {
        await uut.payForPin({
          wallet: poorWallet,
          address: PAYOUT_ADDRESS,
          satsRequired: PIN_COST
        })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'has 100 sats')
      }
      assert.equal(poorWallet.send.callCount, 0)

      // A string that covers the cost must also pass: no 1e8 multiplier.
      const fundedWallet = fakeWallet({ balance: '12819' })
      const txid = await uut.payForPin({
        wallet: fundedWallet,
        address: PAYOUT_ADDRESS,
        satsRequired: PIN_COST
      })
      assert.equal(txid, PAYMENT_TXID)
      assert.equal(fundedWallet.send.callCount, 1)
    })
  })

  describe('#pinClaimFile()', () => {
    it('should throw an actionable error when the wallet file is missing', async () => {
      const enoent = new Error('ENOENT: no such file or directory')
      enoent.code = 'ENOENT'
      sandbox.stub(uut.walletUtil, 'readFile').rejects(enoent)
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({ cid: CID })
      sandbox
        .stub(uut.ipfsFileUpload, 'fileUpload')
        .resolves({ success: true, cid: CID })

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'nonexistent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          "Wallet 'nonexistent' not found. Create it with: node file-stage.js wallet-create -n nonexistent"
        )
      }
    })

    it('should stage, quote, pay, claim, submit and report', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox
        .stub(uut.ipfsFileUpload, 'fileUpload')
        .resolves({ success: true, cid: CID })

      const quoteStub = sandbox
        .stub(uut.pinServiceUtil, 'getQuote')
        .resolves({ address: PAYOUT_ADDRESS, satsPerMb: 2000, satsRequired: 4000 })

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
        { address: PAYOUT_ADDRESS, amountSat: 4000 }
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
      assert.equal(result.satsPaid, 4000)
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
        satsRequired: 4000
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
        satsRequired: 4000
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

    it('should fail closed before paying when the pre-pay status read returns 503', async () => {
      const wallet = fakeWallet()
      const walletStub = sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      const quoteStub = sandbox.stub(uut.pinServiceUtil, 'getQuote')
      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')

      const cause = new Error('Request failed with status code 503')
      cause.response = { status: 503, data: { message: 'service unavailable' } }
      const statusError = new Error('The pin-service request failed: 503', { cause })
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').rejects(statusError)

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent', cid: CID })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'claim check failed')
        assert.include(err.message, '503')
        assert.include(err.message, 'NOT paying')
        assert.include(err.message, '--force-pin')
      }

      assert.equal(walletStub.callCount, 0)
      assert.equal(wallet.send.callCount, 0)
      assert.equal(quoteStub.callCount, 0)
      assert.equal(submitStub.callCount, 0)
    })

    it('should skip the pre-pay guard when --force-pin is supplied', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true })

      // The status endpoint is still down, but --force-pin deliberately skips
      // the guard. The single post-submit read errors transiently (non-404)
      // and is treated as inconclusive, so the command still succeeds.
      const statusError = new Error('Request failed with status code 503')
      statusError.response = { status: 503, data: { message: 'service unavailable' } }
      const statusStub = sandbox
        .stub(uut.pinServiceUtil, 'getPinStatus')
        .rejects(statusError)
      sandbox.stub(console, 'log')

      const result = await uut.pinClaimFile({
        filename: 'a.json',
        name: 'agent',
        cid: CID,
        forcePin: true
      })

      // No pre-pay status read; only the post-submit verification read.
      assert.equal(statusStub.callCount, 1)
      assert.equal(wallet.send.callCount, 1)
      assert.equal(submitStub.callCount, 1)
      assert.equal(result.satsPaid, 4000)
    })

    it('should proceed pre-payment on an HTTP 404 not-found status read', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox.stub(uut.pinServiceUtil, 'submitClaim').resolves({ success: true })

      const http404 = new Error('Request failed with status code 404')
      http404.response = { status: 404, data: { message: 'not found' } }
      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().rejects(http404)
      statusStub.onSecondCall().resolves({ cid: CID, dataPinned: true, validClaim: true })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent', cid: CID })

      assert.equal(wallet.send.callCount, 1)
      assert.equal(result.satsPaid, 4000)
    })

    it('should NOT stop before paying when the record is a rejected claim (validClaim: false)', async () => {
      const wallet = fakeWallet()
      const walletStub = sandbox
        .stub(uut.walletUtil, 'instanceWallet')
        .resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true })

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      // The existing record carries both txids but the claim was REJECTED.
      statusStub.onFirstCall().resolves({
        cid: CID,
        validClaim: false,
        proofOfBurnTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID
      })
      // The status after the new claim is submitted.
      statusStub.onSecondCall().resolves({
        cid: CID,
        validClaim: true,
        dataPinned: true
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      // A rejected claim must let the user re-quote and pay again.
      assert.equal(walletStub.callCount, 1)
      assert.equal(wallet.send.callCount, 1)
      assert.equal(submitStub.callCount, 1)
      assert.isNotTrue(result.alreadyPinned)
      assert.equal(result.satsPaid, 4000)
    })

    it('should NOT stop pre-payment for a payment-without-claim record', async () => {
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(fakeWallet())
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox.stub(uut.pinServiceUtil, 'submitClaim').resolves({ success: true })

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      // Paid, but no claim has been made/validated yet.
      statusStub.onFirstCall().resolves({
        cid: CID,
        validClaim: false,
        proofOfBurnTxid: PAYMENT_TXID
      })
      statusStub.onSecondCall().resolves({ cid: CID, validClaim: true })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      assert.isNotTrue(result.alreadyPinned)
      assert.equal(result.satsPaid, 4000)
    })

    it('should report success when submitClaim fails terminally after the claim was recorded', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })

      // The POST response is a terminal rejection, but the service recorded the
      // claim. (Transport errors now retry inside the claim-wait budget.)
      const terminalError = new Error('claim rejected')
      terminalError.response = { status: 400, data: { message: 'claim rejected' } }
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(terminalError)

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
      assert.equal(result.satsPaid, 4000)

      // The status was already known on the first recovery read, so there was
      // no need for the post-claim wait and re-check. One backoff elapsed.
      assert.deepEqual(uut.sleep.firstCall.args, [2000])
      assert.equal(uut.sleep.callCount, 1)
    })

    it('should report success when the record binds both txids but omits validClaim', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitError = new Error('claim rejected')
      submitError.response = { status: 400, data: { message: 'claim rejected' } }
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(submitError)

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

    it('should retry the status read with backoff when the claim is not visible yet', async () => {
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(fakeWallet())
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitError = new Error('claim rejected')
      submitError.response = { status: 400, data: { message: 'claim rejected' } }
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(submitError)

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      // Pre-payment check: nothing yet.
      statusStub.onFirstCall().resolves({ cid: CID })
      // Recovery attempt 1: the service is still writing the record.
      statusStub.onSecondCall().resolves({ cid: CID })
      // Recovery attempt 2: the claim appears.
      statusStub.onThirdCall().resolves({
        cid: CID,
        validClaim: true,
        proofOfBurnTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      // Read before staging, then two recovery reads: the retry caught it.
      assert.equal(statusStub.callCount, 3)
      assert.deepEqual(uut.sleep.args.map(args => args[0]), [2000, 5000])
      assert.isTrue(result.claimResult.recovered)
      assert.equal(result.paymentTxid, PAYMENT_TXID)
      assert.equal(result.claimTxid, CLAIM_TXID)
    })

    it('should reject a recovered record that belongs to a different payment', async () => {
      const OLD_PAYMENT_TXID = '11'.repeat(32)
      const OLD_CLAIM_TXID = '22'.repeat(32)
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitError = new Error('claim rejected')
      submitError.response = { status: 400, data: { message: 'claim rejected' } }
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(submitError)

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      // The service record belongs to a PREVIOUS run's pin of the same CID.
      statusStub.onSecondCall().resolves({
        cid: CID,
        validClaim: true,
        dataPinned: true,
        proofOfBurnTxid: OLD_PAYMENT_TXID,
        claimTxid: OLD_CLAIM_TXID
      })

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'recovered record belongs to a different payment')
        assert.include(err.message, `Payment txid: ${PAYMENT_TXID}`)
        assert.include(err.message, `Claim txid:   ${CLAIM_TXID}`)
        assert.include(err.message, 'do not re-run; finish with pin-claim')
        assert.include(
          err.message,
          `Finish with:  node file-stage.js pin-claim -c ${CID} -p ${PAYMENT_TXID} -t ${CLAIM_TXID} -f <filename> -a <wallet address>`
        )
      }

      // The receipt keeps THIS run's txids: it is not overwritten with the old
      // record's txids and is not marked pinned.
      const receipt = uut.receiptUtil.readReceipt(CID)
      assert.equal(receipt.paymentTxid, PAYMENT_TXID)
      assert.equal(receipt.claimTxid, CLAIM_TXID)
      assert.notProperty(receipt, 'pinnedAt')
    })

    it('should propagate the submit error when the claim is not valid server-side', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitError = new Error('claim rejected')
      submitError.response = { status: 400, data: { message: 'claim rejected' } }
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(submitError)

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.resolves({ cid: CID, validClaim: false })

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'do not re-run; finish with pin-claim')
        assert.include(err.message, PAYMENT_TXID)
        assert.include(err.message, CLAIM_TXID)
      }

      assert.equal(wallet.send.callCount, 1)
      // Pre-payment read plus three bounded recovery reads.
      assert.equal(statusStub.callCount, 4)
      assert.deepEqual(uut.sleep.args.map(args => args[0]), [2000, 5000, 8000])
    })

    it('should propagate the submit error when the status cannot be read', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitError = new Error('claim rejected')
      submitError.response = { status: 400, data: { message: 'claim rejected' } }
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(submitError)

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.rejects(new Error('service unavailable'))

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'do not re-run; finish with pin-claim')
        assert.include(err.message, 'claim rejected')
        assert.include(err.message, PAYMENT_TXID)
      }

      // Pre-payment read plus three bounded recovery reads.
      assert.equal(statusStub.callCount, 4)
    })

    it('should verify the pin after a successful submit and fail on a 404', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true })

      const http404 = new Error('Request failed with status code 404')
      http404.response = { status: 404, data: { message: 'not found' } }
      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().rejects(http404)

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(
          err.message,
          'service accepted the claim but recorded no pin — do not retry the payment; report to the operator'
        )
        assert.include(err.message, PAYMENT_TXID)
        assert.include(err.message, CLAIM_TXID)
      }

      assert.equal(submitStub.callCount, 1)
      assert.equal(wallet.send.callCount, 1)
      assert.notProperty(uut.receiptUtil.readReceipt(CID), 'pinnedAt')
    })

    it('should report a truthful fresh-run message when claim construction has no claim txid', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({ cid: CID })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().rejects(new Error('mempool rejected'))
      })
      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        // No claim txid exists, so pin-claim cannot finish this run.
        assert.notInclude(err.message, 'do not re-run')
        assert.include(err.message, 'this upload was NOT pinned')
        assert.include(err.message, `payment (${PAYMENT_TXID})`)
        assert.include(err.message, 'A fresh run will either find an existing claim or pay again')
        assert.include(err.message, 'mempool rejected')
      }

      // Paid exactly once, and no claim POST was attempted.
      assert.equal(wallet.send.callCount, 1)
      assert.equal(submitStub.callCount, 0)
    })

    it('should keep do-not-rerun guidance when a claim txid exists on the error', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({ cid: CID })

      // The claim did broadcast; only the response/return path was lost.
      const claimError = new Error('claim response lost')
      claimError.claimTxid = CLAIM_TXID
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().rejects(claimError)
      })
      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, `payment already broadcast (${PAYMENT_TXID})`)
        assert.include(err.message, 'do not re-run; finish with pin-claim')
        assert.include(err.message, `-t ${CLAIM_TXID}`)
        assert.include(err.message, 'claim response lost')
      }

      assert.equal(wallet.send.callCount, 1)
      assert.equal(submitStub.callCount, 0)
    })

    it('should report the shared payment truthfully on txn-mempool-conflict', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.pinServiceUtil, 'getPinStatus').resolves({ cid: CID })

      // The losing run of two concurrent, byte-identical payments.
      const conflict = new Error('txn-mempool-conflict')
      conflict.code = 18
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().rejects(conflict)
      })
      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')

      try {
        await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        // The old dead-end text must be gone: there is no claim txid to resume.
        assert.notInclude(err.message, 'do not re-run')
        assert.include(err.message, 'this upload was NOT pinned')
        assert.include(err.message, `payment (${PAYMENT_TXID}) was shared with an existing pin`)
        assert.include(err.message, 'already claimed against another CID')
        assert.include(err.message, 'a fresh run will pay again and is the only way to pin this CID')
        assert.include(err.message, 'txn-mempool-conflict')
      }

      assert.equal(wallet.send.callCount, 1)
      assert.equal(submitStub.callCount, 0)
    })

    it('should derive the CID and check pin-status BEFORE staging', async () => {
      const walletStub = sandbox.stub(uut.walletUtil, 'instanceWallet')
      const uploadStub = sandbox.stub(uut.ipfsFileUpload, 'fileUpload')
      const statusStub = sandbox
        .stub(uut.pinServiceUtil, 'getPinStatus')
        .resolves({
          cid: CID,
          validClaim: true,
          proofOfBurnTxid: PAYMENT_TXID,
          claimTxid: CLAIM_TXID,
          dataPinned: true
        })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      // The locally derived CID was checked before any upload.
      assert.equal(uut.cidUtil.deriveCidFromFile.callCount, 1)
      assert.equal(statusStub.callCount, 1)
      assert.equal(statusStub.firstCall.args[0], CID)
      assert.equal(uploadStub.callCount, 0)
      assert.equal(walletStub.callCount, 0)
      assert.isTrue(result.alreadyPinned)
      assert.equal(result.satsPaid, 0)
    })

    it('should re-check pin-status against the authoritative staged CID', async () => {
      uut.cidUtil.deriveCidFromFile.returns(LOCAL_CID)
      const walletStub = sandbox.stub(uut.walletUtil, 'instanceWallet')
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      // The local derivation has no claim.
      statusStub.onFirstCall().resolves({ cid: LOCAL_CID })
      // But the stager's authoritative CID is already claimed.
      statusStub.onSecondCall().resolves({
        cid: CID,
        validClaim: true,
        proofOfBurnTxid: PAYMENT_TXID,
        claimTxid: CLAIM_TXID
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      assert.equal(statusStub.callCount, 2)
      assert.equal(statusStub.firstCall.args[0], LOCAL_CID)
      assert.equal(statusStub.secondCall.args[0], CID)
      assert.equal(walletStub.callCount, 0)
      assert.isTrue(result.alreadyPinned)
      assert.equal(result.cid, CID)
      assert.equal(result.satsPaid, 0)
    })
  })

  describe('#resolveClaimWaitSeconds()', () => {
    it('should default to 1800 seconds', () => {
      assert.equal(uut.resolveClaimWaitSeconds({}), 1800)
    })

    it('should read CLAIM_CONFIRM_TIMEOUT_SECONDS from the environment', () => {
      process.env.CLAIM_CONFIRM_TIMEOUT_SECONDS = '90'
      assert.equal(uut.resolveClaimWaitSeconds({}), 90)
    })

    it('should let --claim-wait override the environment', () => {
      process.env.CLAIM_CONFIRM_TIMEOUT_SECONDS = '90'
      assert.equal(uut.resolveClaimWaitSeconds({ claimWait: '12' }), 12)
    })

    it('should reject a negative or non-numeric --claim-wait', () => {
      try {
        uut.resolveClaimWaitSeconds({ claimWait: 'abc' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, '--claim-wait must be a non-negative number')
      }
    })
  })

  describe('#submitClaimWithWait()', () => {
    it('should retry an unconfirmed claim with exponential backoff until success', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })

      const f3Error = () =>
        new Error(`F3: Claim TX ${CLAIM_TXID} is not confirmed`)
      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')
      submitStub.onFirstCall().rejects(f3Error())
      submitStub.onSecondCall().rejects(f3Error())
      submitStub.onThirdCall().resolves({ success: true })

      const logStub = sandbox.stub(console, 'log')
      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().resolves({
        cid: CID,
        dataPinned: true,
        validClaim: true
      })

      const result = await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      // Two F3 rejections, then success on the third submit.
      assert.equal(submitStub.callCount, 3)
      // Backoff 30s, 60s, then the normal post-submit status wait.
      assert.deepEqual(
        uut.sleep.args.map(args => args[0]),
        [30000, 60000, 6000]
      )
      assert.isTrue(result.claimResult.success)

      // Each rejection reason was printed as a progress line.
      const printed = logStub.args.map(args => args.join(' ')).join('\n')
      assert.include(printed, `F3: Claim TX ${CLAIM_TXID} is not confirmed`)
      assert.include(printed, 'Retrying submit in 30s')

      // The local receipt records every attempt and the final pin time.
      const receipt = uut.receiptUtil.readReceipt(CID)
      assert.equal(receipt.cid, CID)
      assert.equal(receipt.filename, 'a.json')
      assert.equal(receipt.paymentTxid, PAYMENT_TXID)
      assert.equal(receipt.claimTxid, CLAIM_TXID)
      assert.equal(receipt.submitAttempts, 3)
      assert.isString(receipt.pinnedAt)
    })

    it('should give up after the timeout and keep the recovery contract wording', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .rejects(new Error(`F3: Claim TX ${CLAIM_TXID} is not confirmed`))

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.resolves({ cid: CID, validClaim: false })

      sandbox.stub(console, 'log')
      try {
        await uut.pinClaimFile({
          filename: 'a.json',
          name: 'agent',
          claimWait: '60'
        })
        assert.fail('Unexpected code path')
      } catch (err) {
        // The existing recovery contract is preserved verbatim.
        assert.include(err.message, 'do not re-run; finish with pin-claim')
        assert.include(err.message, `Payment txid: ${PAYMENT_TXID}`)
        assert.include(err.message, `Claim txid:   ${CLAIM_TXID}`)
        assert.include(err.message, CID)
        assert.include(
          err.message,
          `Finish with:  node file-stage.js pin-claim -c ${CID} -p ${PAYMENT_TXID} -t ${CLAIM_TXID} -f <filename> -a <wallet address>`
        )
      }

      // 0s + 30s + 30s reaches the 60s timeout; then the 3 recovery reads.
      assert.deepEqual(
        uut.sleep.args.map(args => args[0]),
        [30000, 30000, 2000, 5000, 8000]
      )
      const receipt = uut.receiptUtil.readReceipt(CID)
      assert.equal(receipt.submitAttempts, 3)
      assert.notProperty(receipt, 'pinnedAt')
    })

    it('should retry ECONNRESET then a 422 F3 rejection then succeed inside one budget', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })

      const transportCause = new Error('socket hang up')
      transportCause.code = 'ECONNRESET'
      const transportError = new Error('Could not connect: ECONNRESET', {
        cause: transportCause
      })

      // An HTTP 422 whose body is the pin-service's F3 not-confirmed answer.
      const f3Error = new Error('Request failed with status code 422')
      f3Error.response = {
        status: 422,
        data: { details: `F3: Claim TX ${CLAIM_TXID} is not confirmed` }
      }

      const submitStub = sandbox.stub(uut.pinServiceUtil, 'submitClaim')
      submitStub.onFirstCall().rejects(transportError)
      submitStub.onSecondCall().rejects(f3Error)
      submitStub.onThirdCall().resolves({ success: true })

      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().resolves({ cid: CID, dataPinned: true, validClaim: true })

      const logStub = sandbox.stub(console, 'log')
      const result = await uut.pinClaimFile({
        filename: 'a.json',
        name: 'agent',
        claimWait: '90'
      })

      assert.equal(submitStub.callCount, 3)
      // 30s + 60s of retry backoff, then the normal post-submit status wait.
      assert.deepEqual(
        uut.sleep.args.map(args => args[0]),
        [30000, 60000, 6000]
      )
      assert.isTrue(result.claimResult.success)
      assert.equal(uut.receiptUtil.readReceipt(CID).submitAttempts, 3)
      const printed = logStub.args.map(args => args.join(' ')).join('\n')
      assert.include(printed, 'retryable error')
      assert.include(printed, 'Claim not confirmed yet (submit attempt 2)')
    })

    it('should short-circuit when the claim is confirmed on the first submit', async () => {
      const wallet = fakeWallet()
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(wallet)
      sandbox.stub(uut.ipfsFileUpload, 'fileUpload').resolves({ cid: CID })
      sandbox.stub(uut.pinServiceUtil, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        satsRequired: 4000
      })
      sandbox.stub(uut.walletUtil, 'instancePsffpp').returns({
        createPinClaimBCH: sandbox.stub().resolves({ claimTxid: CLAIM_TXID })
      })
      const submitStub = sandbox
        .stub(uut.pinServiceUtil, 'submitClaim')
        .resolves({ success: true })
      const statusStub = sandbox.stub(uut.pinServiceUtil, 'getPinStatus')
      statusStub.onFirstCall().resolves({ cid: CID })
      statusStub.onSecondCall().resolves({ cid: CID, dataPinned: true })

      await uut.pinClaimFile({ filename: 'a.json', name: 'agent' })

      assert.equal(submitStub.callCount, 1)
      // Only the normal post-submit status wait; no retry backoff.
      assert.deepEqual(uut.sleep.args.map(args => args[0]), [6000])
      assert.equal(uut.receiptUtil.readReceipt(CID).submitAttempts, 1)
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
