/*
  Unit tests for the wallet-addrs command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import WalletAddrs from '../../../src/commands/wallet-addrs.js'

const CASH_ADDRESS = 'bitcoincash:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr'
const SLP_ADDRESS = 'simpleledger:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr'
const LEGACY_ADDRESS = '1FakeLegacyAddress'

describe('#wallet-addrs', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new WalletAddrs()
    sandbox.stub(console, 'log')
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#validateFlags()', () => {
    it('should return true if a name is supplied', () => {
      assert.equal(uut.validateFlags({ name: 'test' }), true)
    })

    it('should throw if a name is not supplied', () => {
      try {
        uut.validateFlags({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'wallet name with the -n flag')
      }
    })

    it('should suggest -n when a positional wallet name is supplied', () => {
      try {
        uut.validateFlags({}, { args: ['bogus-wallet'] })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          'No wallet name provided via -n. Did you mean: node file-stage.js wallet-addrs -n bogus-wallet ?'
        )
      }
    })
  })

  describe('#getAddrs()', () => {
    it('should return only the public addresses', async () => {
      sandbox.stub(uut.walletUtil, 'loadWallet').resolves({
        mnemonic: 'secret mnemonic',
        privateKey: 'secret private key',
        cashAddress: CASH_ADDRESS,
        slpAddress: SLP_ADDRESS,
        legacyAddress: LEGACY_ADDRESS
      })

      const result = await uut.getAddrs('test')

      assert.deepEqual(result, {
        cashAddress: CASH_ADDRESS,
        slpAddress: SLP_ADDRESS,
        legacyAddress: LEGACY_ADDRESS
      })
      assert.notProperty(result, 'mnemonic')
      assert.notProperty(result, 'privateKey')
    })
  })

  describe('#run()', () => {
    it('should return the addresses', async () => {
      sandbox.stub(uut, 'getAddrs').resolves({ cashAddress: CASH_ADDRESS })

      const result = await uut.run({ name: 'test' })

      assert.equal(result.cashAddress, CASH_ADDRESS)
    })

    it('should throw on validation failure', async () => {
      try {
        await uut.run({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'wallet name with the -n flag')
      }
    })

    it('should throw an actionable error when the wallet file is missing', async () => {
      const enoent = new Error('ENOENT: no such file or directory')
      enoent.code = 'ENOENT'
      sandbox.stub(uut.walletUtil, 'readFile').rejects(enoent)

      try {
        await uut.run({ name: 'nonexistent' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          "Wallet 'nonexistent' not found. Create it with: node file-stage.js wallet-create -n nonexistent"
        )
      }
    })
  })
})
