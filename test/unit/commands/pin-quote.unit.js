/*
  Unit tests for the pin-quote command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import PinQuote from '../../../src/commands/pin-quote.js'

const PAYOUT_ADDRESS = 'bitcoincash:qrhmpdplkmr2lwf8ekusaxzqntx7c9hp9utzcvkjcr'

describe('#pin-quote', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new PinQuote()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#validateFlags()', () => {
    it('should accept a filename', () => {
      assert.equal(uut.validateFlags({ filename: 'test.json' }), true)
    })

    it('should accept a byte count', () => {
      assert.equal(uut.validateFlags({ bytes: '1000' }), true)
    })

    it('should throw if neither is supplied', () => {
      try {
        uut.validateFlags({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'must specify a file')
      }
    })

    it('should throw if the byte count is not positive', () => {
      try {
        uut.validateFlags({ bytes: '0' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'byte count (-b) must be a positive number')
      }
    })
  })

  describe('#getFileSizeBytes()', () => {
    it('should stat a file in files/', () => {
      sandbox.stub(uut.fs, 'statSync').returns({ size: 1234 })

      assert.equal(uut.getFileSizeBytes({ filename: 'test.json' }), 1234)
    })

    it('should use the explicit byte count', () => {
      assert.equal(uut.getFileSizeBytes({ bytes: '4096' }), 4096)
    })
  })

  describe('#run()', () => {
    it('should print the quote without paying', async () => {
      sandbox.stub(uut, 'getQuote').resolves({
        address: PAYOUT_ADDRESS,
        satsPerMb: 2000,
        fileSizeBytes: 100000,
        satsRequired: 4000
      })

      const result = await uut.run({ bytes: '100000' })

      assert.equal(result.satsRequired, 4000)
      assert.equal(result.address, PAYOUT_ADDRESS)
    })

    it('should throw if validation fails', async () => {
      try {
        await uut.run({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'must specify a file')
      }
    })

    it('should throw if the quote fails', async () => {
      sandbox.stub(uut, 'getQuote').rejects(new Error('service down'))

      try {
        await uut.run({ bytes: '10' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'service down')
      }
    })

    it('should name the files/ directory when -f points at a missing file', async () => {
      sandbox.stub(uut.fs, 'statSync').throws(new Error('ENOENT'))

      try {
        await uut.run({ filename: 'missing.json' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'files/ directory')
        assert.include(err.message, 'missing.json')
      }
    })
  })
})
