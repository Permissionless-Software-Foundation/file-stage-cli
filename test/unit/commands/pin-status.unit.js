/*
Unit tests for pin-status command
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import PinStatus from '../../../src/commands/pin-status.js'

describe('#pin-status', () => {
  let uut
  let sandbox

  beforeEach(async () => {
    sandbox = sinon.createSandbox()

    uut = new PinStatus()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#validateFlags()', () => {
    it('should return true if all arguments are supplied.', () => {
      const flags = {
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      }

      assert.equal(uut.validateFlags(flags), true, 'return true')
    })

    it('should throw error if cid is not supplied.', () => {
      try {
        uut.validateFlags({})

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(
          err.message,
          'You must specify a CID with the -c flag.',
          'Expected error message.'
        )
      }
    })
  })

  describe('#run()', () => {
    it('should execute the run function successfully', async () => {
      sandbox.stub(uut, 'getInfo').resolves({
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq',
        expirationTime: new Date(Date.now() + 86400000).toISOString()
      })

      const flags = {
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      }
      const result = await uut.run(flags)

      assert.equal(result, true)
    })

    it('should warn when the pin claim has expired', async () => {
      const logSpy = sandbox.stub(console, 'log')
      sandbox.stub(uut, 'getInfo').resolves({
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq',
        expirationTime: new Date(Date.now() - 86400000).toISOString()
      })

      const flags = {
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      }
      const result = await uut.run(flags)

      assert.equal(result, true)
      assert.isTrue(
        logSpy.calledWith('⚠️  WARNING: The pin claim has expired!')
      )
    })

    it('should throw on error so the CLI can exit non-zero', async () => {
      sandbox.stub(uut, 'getInfo').rejects(new Error('test error'))

      try {
        await uut.run({ cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'test error')
      }
    })

    it('should throw if validation fails', async () => {
      try {
        await uut.run({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'CID with the -c flag')
      }
    })

    it('should print clean JSON with --json and no database internals', async () => {
      const logStub = sandbox.stub(console, 'log')
      sandbox.stub(uut, 'getInfo').resolves({
        cid: 'bafybeic',
        filename: 'test.json',
        dataPinned: true,
        proofOfBurnTxid: 'payment-txid',
        claimTxid: 'claim-txid',
        size: 1234,
        sha256: 'abc123',
        __v: 0,
        downloadTries: 2,
        nextRetryAt: '2026-01-01T00:00:00.000Z',
        endpoint: 'http://example.com'
      })

      const result = await uut.run({ cid: 'bafybeic', json: true })

      assert.equal(result, true)
      const printed = logStub.args.map((args) => args.join(' ')).join('\n')
      const parsed = JSON.parse(printed)

      assert.deepEqual(parsed, {
        cid: 'bafybeic',
        filename: 'test.json',
        dataPinned: true,
        proofOfBurnTxid: 'payment-txid',
        claimTxid: 'claim-txid',
        size: 1234,
        sha256: 'abc123'
      })
      assert.notInclude(printed, '__v')
      assert.notInclude(printed, 'downloadTries')
      assert.notInclude(printed, 'nextRetryAt')
      assert.notInclude(printed, 'endpoint')
    })

    it('should not print database internals in the human output', async () => {
      const logStub = sandbox.stub(console, 'log')
      sandbox.stub(uut, 'getInfo').resolves({
        cid: 'bafybeic',
        filename: 'test.json',
        dataPinned: true,
        __v: 0,
        downloadTries: 2,
        nextRetryAt: '2026-01-01T00:00:00.000Z',
        endpoint: 'http://example.com'
      })

      const result = await uut.run({ cid: 'bafybeic' })

      assert.equal(result, true)
      const printed = logStub.args.map((args) => args.join(' ')).join('\n')
      assert.include(printed, 'Pin status for bafybeic')
      assert.notInclude(printed, '__v')
      assert.notInclude(printed, 'downloadTries')
      assert.notInclude(printed, 'nextRetryAt')
      assert.notInclude(printed, 'endpoint')
    })
  })

  describe('#getInfo()', () => {
    it('should return file info with expiration time', async () => {
      const mockTime = 1700000000
      sandbox.stub(uut.axios, 'get').resolves({
        data: {
          cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq',
          claimTxDetails: { time: mockTime }
        }
      })

      const flags = {
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      }
      const result = await uut.getInfo(flags)

      assert.property(result, 'claimTime')
      assert.property(result, 'expirationTime')
    })

    it('should return file info without expiration time when claimTxDetails is absent', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: {
          cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
        }
      })

      const flags = {
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      }
      const result = await uut.getInfo(flags)

      assert.notProperty(result, 'claimTime')
      assert.notProperty(result, 'expirationTime')
    })

    it('should not add claimTime when claimTxDetails.time is null', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: {
          cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq',
          claimTxDetails: { time: null }
        }
      })

      const result = await uut.getInfo({
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      })

      assert.notProperty(result, 'claimTime')
      assert.notProperty(result, 'expirationTime')
    })

    it('should not add claimTime when claimTxDetails.time is undefined', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: {
          cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq',
          claimTxDetails: {}
        }
      })

      const result = await uut.getInfo({
        cid: 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'
      })

      assert.notProperty(result, 'claimTime')
      assert.notProperty(result, 'expirationTime')
    })

    it('should throw a clear error when there is no pin record', async () => {
      try {
        sandbox.stub(uut.axios, 'get').resolves({ data: '' })

        await uut.getInfo({ cid: 'test' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'No pin record found')
      }
    })

    it('should report the cause and PIN_SERVICE_URL on a request error', async () => {
      try {
        sandbox.stub(uut.axios, 'get').throws(new Error('test error'))
        await uut.getInfo({ cid: 'test' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'test error')
        assert.include(err.message, 'PIN_SERVICE_URL')
      }
    })
  })
})
