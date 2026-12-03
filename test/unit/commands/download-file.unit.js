/*
Unit tests for download-file command
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import DownloadFile from '../../../src/commands/download-file.js'

const CID = 'bafybeied3zdwdiro7fqytyha2yfband4lwcrtozmf6shynylt3kexh26dq'

describe('#download-file', () => {
  let uut
  let sandbox

  beforeEach(async () => {
    sandbox = sinon.createSandbox()

    uut = new DownloadFile()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#validateFlags()', () => {
    it('should return true if all arguments are supplied.', () => {
      assert.equal(uut.validateFlags({ cid: CID }), true, 'return true')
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
      sandbox.stub(uut, 'getInfo').resolves({ filename: 'test-file.json' })
      sandbox.stub(uut, 'downloadFile').resolves(true)

      const result = await uut.run({ cid: CID })

      assert.equal(result, true)
    })

    it('should throw on error so the CLI can exit non-zero', async () => {
      sandbox.stub(uut, 'getInfo').throws(new Error('test error'))

      try {
        await uut.run({ cid: CID })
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
  })

  describe('#getInfo()', () => {
    it('should return pin metadata for the CID', async () => {
      sandbox.stub(uut.axios, 'get').resolves({
        data: {
          cid: CID,
          filename: 'test-file.json',
          dataPinned: true
        }
      })

      const result = await uut.getInfo({ cid: CID })

      assert.property(result, 'cid')
      assert.property(result, 'filename')
      assert.isTrue(
        uut.axios.get.calledWith(`${uut.config.pinService}/ipfs/pin-status/${CID}`)
      )
    })

    it('should throw error if CID not found', async () => {
      try {
        sandbox.stub(uut.axios, 'get').resolves({ data: {} })

        await uut.getInfo({ cid: 'test' })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'not found')
      }
    })

    it('should throw if the file has not been pinned yet', async () => {
      try {
        sandbox.stub(uut.axios, 'get').resolves({
          data: { cid: CID, filename: 'test.json', dataPinned: false }
        })

        await uut.getInfo({ cid: CID })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'has not been pinned yet')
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

  describe('#downloadFile()', () => {
    it('should download a file successfully', async () => {
      // Create a mock readable stream using an async generator
      async function * mockStream () {
        yield Buffer.from('chunk1')
        yield Buffer.from('chunk2')
      }

      const mockWritableStream = {
        on: sandbox.stub(),
        write: sandbox.stub(),
        end: sandbox.stub()
      }
      sandbox.stub(uut.fs, 'createWriteStream').returns(mockWritableStream)
      sandbox.stub(uut.axios, 'get').resolves({ data: mockStream() })

      const result = await uut.downloadFile({
        filename: 'test-file.json',
        flags: { cid: 'test-cid' }
      })

      assert.equal(result, true)
      assert.equal(mockWritableStream.write.callCount, 2)
      assert.isTrue(mockWritableStream.end.calledOnce)
    })

    it('should download from the pin-service', async () => {
      async function * mockStream () {
        yield Buffer.from('chunk1')
      }

      const mockWritableStream = {
        on: sandbox.stub(),
        write: sandbox.stub(),
        end: sandbox.stub()
      }
      sandbox.stub(uut.fs, 'createWriteStream').returns(mockWritableStream)
      const axiosStub = sandbox.stub(uut.axios, 'get').resolves({ data: mockStream() })

      await uut.downloadFile({ filename: 'test-file.json', flags: { cid: CID } })

      assert.isTrue(
        axiosStub.calledWith(`${uut.config.pinService}/ipfs/download/${CID}`)
      )
    })

    it('should handle download error', async () => {
      try {
        sandbox.stub(uut.axios, 'get').throws(new Error('download error'))

        const mockWritableStream = {
          on: sandbox.stub(),
          write: sandbox.stub(),
          end: sandbox.stub()
        }
        sandbox.stub(uut.fs, 'createWriteStream').returns(mockWritableStream)

        await uut.downloadFile({
          filename: 'test-file.json',
          flags: { cid: 'test-cid' }
        })

        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'download error')
        assert.include(err.message, 'PIN_SERVICE_URL')
      }
    })
  })

  describe('#writeStreamError()', () => {
    it('should handle write stream error', () => {
      const result = uut.writeStreamError(new Error('write error'))

      assert.equal(result, true)
    })
  })

  describe('#writeStreamFinished()', () => {
    it('should handle write stream finish', () => {
      const result = uut.writeStreamFinished()

      assert.equal(result, true)
    })
  })
})
