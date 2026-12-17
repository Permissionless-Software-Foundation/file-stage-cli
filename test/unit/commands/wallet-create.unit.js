/*
  Unit tests for the wallet-create command.

  A fake wallet library is injected so the test never touches the network.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'
import { promises as fs } from 'fs'

// Local libraries
import WalletCreate from '../../../src/commands/wallet-create.js'

const __dirname = import.meta.dirname
const filename = `${__dirname.toString()}/../../../.wallets/test-wallet-create.json`

// Secrets that must never be printed.
const MNEMONIC = 'olive two muscle bottom coral ancient wait legend bronze useful process session'
const PRIVATE_KEY = 'KzTestPrivateKeyMustNotBePrinted'
const CASH_ADDRESS = 'bitcoincash:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr'

class FakeBchWallet {
  constructor () {
    this.walletInfo = {
      mnemonic: MNEMONIC,
      privateKey: PRIVATE_KEY,
      publicKey: 'fake-public-key',
      address: CASH_ADDRESS,
      cashAddress: CASH_ADDRESS,
      slpAddress: 'simpleledger:qqs2wrahl6azn9qdyrmp9ygeejqvzr8ruv7e9m30fr',
      legacyAddress: '1FakeLegacyAddress',
      hdPath: "m/44'/245'/0'/0/0"
    }
    this.walletInfoPromise = Promise.resolve()
  }
}

describe('#wallet-create', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new WalletCreate()
    uut.BchWallet = FakeBchWallet
  })

  afterEach(async () => {
    sandbox.restore()
    await fs.rm(filename, { force: true })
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
          'No wallet name provided via -n. Did you mean: node file-stage.js wallet-create -n bogus-wallet ?'
        )
      }
    })
  })

  describe('#createWallet()', () => {
    it('should throw without a filename', async () => {
      try {
        await uut.createWallet(undefined, undefined)
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(err.message, 'filename required.')
      }
    })

    it('should write a wallet file with owner-only permissions', async () => {
      const walletData = await uut.createWallet(filename, 'test wallet')

      assert.property(walletData, 'mnemonic')
      assert.property(walletData, 'privateKey')
      assert.equal(walletData.description, 'test wallet')

      const stat = await fs.stat(filename)
      // 0o600: owner read/write only.
      assert.equal(stat.mode & 0o777, 0o600)
    })
  })

  describe('#run()', () => {
    it('should create a wallet and never print secrets', async () => {
      const logStub = sandbox.stub(console, 'log')

      const result = await uut.run({
        name: 'test-wallet-create',
        description: 'test'
      })

      assert.isObject(result)
      assert.equal(result.name, 'test-wallet-create')
      assert.equal(result.cashAddress, CASH_ADDRESS)
      assert.notProperty(result, 'mnemonic')
      assert.notProperty(result, 'privateKey')

      const printed = logStub.args.map(args => args.join(' ')).join('\n')
      assert.notInclude(printed, MNEMONIC)
      assert.notInclude(printed, PRIVATE_KEY)
      assert.include(printed, 'back up the wallet file')

      // The printed path is repo-relative, not the raw src/lib/../../ path.
      assert.include(printed, './.wallets/test-wallet-create.json')
      assert.notInclude(printed, 'src/lib/../..')
    })

    it('should throw on error', async () => {
      try {
        await uut.run({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'wallet name with the -n flag')
      }
    })

    it('should suggest the corrected command on a positional wallet name', async () => {
      try {
        await uut.run({}, { args: ['bogus-wallet'] })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          'No wallet name provided via -n. Did you mean: node file-stage.js wallet-create -n bogus-wallet ?'
        )
      }
    })
  })
})
