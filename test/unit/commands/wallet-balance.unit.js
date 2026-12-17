/*
  Unit tests for the wallet-balance command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import WalletBalance from '../../../src/commands/wallet-balance.js'

function fakeUtxoStore () {
  return {
    bchUtxos: [{ value: 10000 }, { value: 5000 }],
    slpUtxos: {
      type1: {
        tokens: [
          { ticker: 'PSF', tokenId: 'abc', qtyStr: '1.5' },
          { ticker: 'PSF', tokenId: 'abc', qtyStr: '2.5' }
        ],
        mintBatons: []
      },
      group: { tokens: [], mintBatons: [] },
      nft: { tokens: [] }
    }
  }
}

describe('#wallet-balance', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new WalletBalance()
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
          'No wallet name provided via -n. Did you mean: node file-stage.js wallet-balance -n bogus-wallet ?'
        )
      }
    })
  })

  describe('#getBalances()', () => {
    it('should sum the BCH UTXOs', async () => {
      uut.bchWallet = {
        utxos: { utxoStore: fakeUtxoStore() }
      }

      const result = await uut.getBalances()

      assert.equal(result.satBalance, 15000)
      assert.equal(result.bchBalance, 0.00015)
    })

    it('should handle an empty wallet', async () => {
      uut.bchWallet = { utxos: { utxoStore: { bchUtxos: [] } } }

      const result = await uut.getBalances()

      assert.equal(result.satBalance, 0)
      assert.equal(result.bchBalance, 0)
    })
  })

  describe('#getTokenBalances()', () => {
    it('should aggregate token UTXOs by token ID', () => {
      const result = uut.getTokenBalances(fakeUtxoStore().slpUtxos.type1.tokens)

      assert.equal(result.length, 1)
      assert.equal(result[0].tokenId, 'abc')
      assert.equal(result[0].qty, 4)
    })

    it('should skip UTXOs without a token ID', () => {
      const result = uut.getTokenBalances([{ qtyStr: '1' }])

      assert.equal(result.length, 0)
    })
  })

  describe('#displayBalance()', () => {
    it('should print the BCH and token balances', () => {
      const walletData = {
        satBalance: 15000,
        bchBalance: 0.00015,
        utxos: { utxoStore: fakeUtxoStore() }
      }

      const result = uut.displayBalance(walletData)

      assert.equal(result.satBalance, 15000)
      assert.equal(result.tokens[0].ticker, 'PSF')
    })
  })

  describe('#run()', () => {
    it('should return a balance summary', async () => {
      const fakeWallet = {
        utxos: { utxoStore: fakeUtxoStore() },
        initialize: sandbox.stub().resolves(true)
      }
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(fakeWallet)

      const result = await uut.run({ name: 'test' })

      assert.equal(result.satBalance, 15000)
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
