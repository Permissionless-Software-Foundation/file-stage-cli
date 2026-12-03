/*
  Unit tests for the wallet-list command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import WalletList from '../../../src/commands/wallet-list.js'

describe('#wallet-list', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new WalletList()
    sandbox.stub(console, 'log')
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#parseWallets()', () => {
    it('should return an empty array when there is no .wallets/ directory', async () => {
      sandbox.stub(uut.fs, 'readdir').rejects(new Error('ENOENT'))

      const result = await uut.parseWallets()

      assert.deepEqual(result, [])
    })

    it('should return an empty array when there are no wallets', async () => {
      sandbox.stub(uut.fs, 'readdir').resolves(['README.md'])

      const result = await uut.parseWallets()

      assert.deepEqual(result, [])
    })

    it('should parse wallet names and descriptions', async () => {
      sandbox.stub(uut.fs, 'readdir').resolves(['a.json', 'b.json', 'notes.txt'])
      const readStub = sandbox.stub(uut, 'readFile')
      readStub.onFirstCall().resolves(JSON.stringify({ wallet: { description: 'first' } }))
      readStub.onSecondCall().resolves(JSON.stringify({ wallet: { description: 'second' } }))

      const result = await uut.parseWallets()

      assert.deepEqual(result, [
        ['a', 'first'],
        ['b', 'second']
      ])
    })

    it('should not fail on an unreadable wallet file', async () => {
      sandbox.stub(uut.fs, 'readdir').resolves(['a.json'])
      sandbox.stub(uut, 'readFile').rejects(new Error('bad json'))

      const result = await uut.parseWallets()

      assert.deepEqual(result, [['a', '(unreadable wallet file)']])
    })
  })

  describe('#displayTable()', () => {
    it('should render a table', () => {
      const output = uut.displayTable([['a', 'desc']])

      assert.isString(output)
      assert.include(output, 'Name')
      assert.include(output, 'a')
    })
  })

  describe('#run()', () => {
    it('should list wallets', async () => {
      sandbox.stub(uut, 'parseWallets').resolves([['a', 'desc']])

      const result = await uut.run()

      assert.equal(result, true)
    })

    it('should throw on error', async () => {
      sandbox.stub(uut, 'parseWallets').rejects(new Error('test error'))

      try {
        await uut.run()
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'test error')
      }
    })
  })
})
