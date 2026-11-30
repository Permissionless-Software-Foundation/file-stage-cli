/*
  Quote the cost of pinning a file, in BCH satoshis.

  This is step 1 of the PS010 v2 payment flow: fetch the pin-service payout
  address and sats-per-MB rate, then apply the locked fee schedule (metered
  sats, 100 KB minimum charge, 546-sat dust floor). It does not pay or claim
  anything, so it is safe to run before funding a wallet.
*/

// Local libraries
import PinServiceUtil from '../lib/pin-service-util.js'
import fs from 'fs'

// Hack to get __dirname back.
// https://blog.logrocket.com/alternatives-dirname-node-js-es-modules/
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

class PinQuote {
  constructor () {
    // Encapsulate dependencies
    this.pinServiceUtil = new PinServiceUtil()
    this.fs = fs

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.getQuote = this.getQuote.bind(this)
    this.getFileSizeBytes = this.getFileSizeBytes.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const fileSizeBytes = this.getFileSizeBytes(flags)
      const quote = await this.getQuote({ fileSizeBytes })

      console.log('\nPin quote (PS010 v2, BCH payment):')
      console.log(`  File size:   ${fileSizeBytes} bytes`)
      console.log(`  Rate:        ${quote.satsPerMb} sats per MB`)
      console.log(`  Pay:         ${quote.satsRequired} sats`)
      console.log(`  Pay to:      ${quote.address}`)
      console.log('\nThe 100 KB minimum charge and the 546-sat dust floor are')
      console.log('already included. Pay this amount, then submit the claim with')
      console.log('pin-claim-file (or pin-claim if the claim TX already exists).')

      return quote
    } catch (err) {
      console.error('Error in pin-quote:', err.message)
      return 0
    }
  }

  // Resolve the file size in bytes, either from a file in files/ or from an
  // explicit byte count.
  getFileSizeBytes (flags = {}) {
    if (flags.filename) {
      const filePath = `${__dirname}../../files/${flags.filename}`
      const stats = this.fs.statSync(filePath)

      return stats.size
    }

    return Number(flags.bytes)
  }

  async getQuote (inObj = {}) {
    return this.pinServiceUtil.getQuote(inObj)
  }

  validateFlags (flags = {}) {
    const hasFile = flags.filename && flags.filename !== ''
    const hasBytes = flags.bytes !== undefined && flags.bytes !== null && flags.bytes !== ''

    if (!hasFile && !hasBytes) {
      throw new Error(
        'You must specify a file in files/ with the -f flag, or a byte count with the -b flag.'
      )
    }

    if (hasBytes) {
      const bytes = Number(flags.bytes)
      if (!Number.isFinite(bytes) || bytes <= 0) {
        throw new Error('The byte count (-b) must be a positive number.')
      }
    }

    return true
  }
}

export default PinQuote
