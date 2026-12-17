/*
  Unit tests for the wallet utility (loading and saving wallet files).
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import WalletUtil from '../../../src/lib/wallet-util.js'

describe('#wallet-util', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new WalletUtil()
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#loadWallet()', () => {
    it('should return the wallet object from a wallet file', async () => {
      sandbox.stub(uut, 'readFile').resolves(
        JSON.stringify({
          wallet: {
            mnemonic: 'test mnemonic',
            cashAddress: 'bitcoincash:qtest'
          }
        })
      )

      const result = await uut.loadWallet('test')

      assert.equal(result.mnemonic, 'test mnemonic')
      assert.equal(result.cashAddress, 'bitcoincash:qtest')
    })

    it('should throw an actionable error when the wallet file is missing', async () => {
      const enoent = new Error(
        "ENOENT: no such file or directory, open '/repo/.wallets/nonexistent.json'"
      )
      enoent.code = 'ENOENT'
      sandbox.stub(uut, 'readFile').rejects(enoent)

      try {
        await uut.loadWallet('nonexistent')
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          "Wallet 'nonexistent' not found. Create it with: node file-stage.js wallet-create -n nonexistent"
        )
      }
    })

    it('should propagate non-ENOENT read errors', async () => {
      const eacces = new Error('EACCES: permission denied')
      eacces.code = 'EACCES'
      sandbox.stub(uut, 'readFile').rejects(eacces)

      try {
        await uut.loadWallet('test')
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(err.message, 'EACCES: permission denied')
      }
    })
  })
})
