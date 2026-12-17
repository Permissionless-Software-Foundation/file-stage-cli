/*
  Unit tests for the shared flag-validation helpers.
*/

// Global npm libraries
import { assert } from 'chai'

// Local libraries
import { walletNameError } from '../../../src/lib/flag-util.js'

describe('#flag-util', () => {
  describe('#walletNameError()', () => {
    it('should keep the original message when no positional argument was passed', () => {
      const err = walletNameError('wallet-balance', { args: [] })

      assert.equal(
        err.message,
        'You must specify a wallet name with the -n flag.'
      )
    })

    it('should keep the original message when no command was passed', () => {
      const err = walletNameError('wallet-balance')

      assert.equal(
        err.message,
        'You must specify a wallet name with the -n flag.'
      )
    })

    it('should suggest the corrected command for a positional wallet name', () => {
      const err = walletNameError('wallet-balance', {
        args: ['bogus-wallet']
      })

      assert.equal(
        err.message,
        'No wallet name provided via -n. Did you mean: node file-stage.js wallet-balance -n bogus-wallet ?'
      )
    })

    it('should use the command name in the suggestion', () => {
      const err = walletNameError('send-bch', { args: ['my-wallet'] })

      assert.equal(
        err.message,
        'No wallet name provided via -n. Did you mean: node file-stage.js send-bch -n my-wallet ?'
      )
    })

    it('should ignore flag-like positional tokens', () => {
      const err = walletNameError('wallet-balance', { args: ['--json'] })

      assert.equal(
        err.message,
        'You must specify a wallet name with the -n flag.'
      )
    })
  })
})
