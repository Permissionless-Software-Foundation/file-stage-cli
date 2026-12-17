/*
  Unit tests for the send-bch command.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import SendBch from '../../../src/commands/send-bch.js'

const ADDRESS = 'bitcoincash:qrhmpdplkmr2lwf8ekusaxzqntx7c9hp9utzcvkjcr'
const TXID = 'be4b63156c93f58ed311d403d9f756deda9abbc81d0fef8fbe5d769538b4261c'

function fakeWallet ({ balance = 0.01, sendTxid = TXID } = {}) {
  return {
    initialize: sinon.stub().resolves(true),
    getBalance: sinon.stub().resolves(balance),
    send: sinon.stub().resolves(sendTxid)
  }
}

describe('#send-bch', () => {
  let uut
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
    uut = new SendBch()
    sandbox.stub(console, 'log')
  })

  afterEach(() => {
    sandbox.restore()
  })

  describe('#validateFlags()', () => {
    it('should return true with all flags', () => {
      assert.equal(
        uut.validateFlags({ name: 'w', addr: ADDRESS, qty: '0.001' }),
        true
      )
    })

    it('should require a wallet name', () => {
      try {
        uut.validateFlags({ addr: ADDRESS, qty: '0.001' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'wallet name with the -n flag')
      }
    })

    it('should suggest -n when a positional wallet name is supplied', () => {
      try {
        uut.validateFlags(
          { addr: ADDRESS, qty: '0.001' },
          { args: ['bogus-wallet'] }
        )
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.equal(
          err.message,
          'No wallet name provided via -n. Did you mean: node file-stage.js send-bch -n bogus-wallet ?'
        )
      }
    })

    it('should require an address', () => {
      try {
        uut.validateFlags({ name: 'w', qty: '0.001' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'receiver address with the -a flag')
      }
    })

    it('should require a quantity', () => {
      try {
        uut.validateFlags({ name: 'w', addr: ADDRESS })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'quantity in BCH with the -q flag')
      }
    })

    it('should require a positive quantity', () => {
      try {
        uut.validateFlags({ name: 'w', addr: ADDRESS, qty: '-1' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'must be a positive number of BCH')
      }
    })
  })

  describe('#sendBch()', () => {
    it('should send the amount in satoshis', async () => {
      uut.bchWallet = fakeWallet()

      const txid = await uut.sendBch({ addr: ADDRESS, qty: '0.001' })

      assert.equal(txid, TXID)
      assert.deepEqual(uut.bchWallet.send.firstCall.args[0], [
        { address: ADDRESS, amountSat: 100000 }
      ])
    })

    it('should refuse to send more than the balance', async () => {
      uut.bchWallet = fakeWallet({ balance: 0.0001 })

      try {
        await uut.sendBch({ addr: ADDRESS, qty: '0.001' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Insufficient funds')
      }

      assert.equal(uut.bchWallet.send.callCount, 0)
    })
  })

  describe('#run()', () => {
    it('should send BCH and return the txid', async () => {
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(fakeWallet())

      const result = await uut.run({ name: 'w', addr: ADDRESS, qty: '0.001' })

      assert.equal(result, TXID)
    })

    it('should throw on validation failure', async () => {
      try {
        await uut.run({})
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'wallet name with the -n flag')
      }
    })

    it('should throw on a send error', async () => {
      sandbox.stub(uut.walletUtil, 'instanceWallet').resolves(fakeWallet({ balance: 0 }))

      try {
        await uut.run({ name: 'w', addr: ADDRESS, qty: '0.001' })
        assert.fail('Unexpected code path')
      } catch (err) {
        assert.include(err.message, 'Insufficient funds')
      }
    })

    it('should throw an actionable error when the wallet file is missing', async () => {
      const enoent = new Error('ENOENT: no such file or directory')
      enoent.code = 'ENOENT'
      sandbox.stub(uut.walletUtil, 'readFile').rejects(enoent)

      try {
        await uut.run({ name: 'nonexistent', addr: ADDRESS, qty: '0.001' })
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
