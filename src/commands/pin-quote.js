/*
  Quote the cost of pinning a file, in BCH satoshis.

  This is step 1 of the PS010 v2 payment flow: fetch the pin-service payout
  address and sats-per-MB rate, then apply the locked fee schedule:

    requiredSats = max(metered, max(ceil(satsPerMb / 10), 546))
    metered      = ceil(fileSizeBytes * satsPerMb / 1000000)

  ceil(satsPerMb / 10) is the 100 KB minimum charge and 546 is the dust floor /
  minimum charge. It does not pay or claim anything, so it is safe to run
  before funding a wallet.

  Errors are allowed to propagate: file-stage.js prints them once and exits
  non-zero, so an agent can tell a failed quote from a successful one.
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
    this.validateFlags(flags)

    const fileSizeBytes = this.getFileSizeBytes(flags)
    const quote = await this.getQuote({ fileSizeBytes })

    console.log('\nPin quote (PS010 v2, BCH payment):')
    console.log(`  File size:   ${fileSizeBytes} bytes`)
    console.log(`  Rate:        ${quote.satsPerMb} sats per MB`)
    console.log(`  Pay:         ${quote.satsRequired} sats`)
    console.log(`  Pay to:      ${quote.address}`)
    console.log('\nQuote = max(metered, max(ceil(satsPerMb / 10), 546)):')
    console.log('ceil(satsPerMb / 10) is the 100 KB minimum charge and 546 is')
    console.log('the dust floor, so both are already included in the amount above.')
    console.log('Pay this amount, then submit the claim with pin-claim-file')
    console.log('(or pin-claim if the claim TX already exists).')

    return quote
  }

  // Resolve the file size in bytes, either from a file in files/ or from an
  // explicit byte count.
  getFileSizeBytes (flags = {}) {
    if (flags.filename) {
      const filePath = `${__dirname}../../files/${flags.filename}`

      let stats
      try {
        stats = this.fs.statSync(filePath)
      } catch (err) {
        throw new Error(
          `Could not find ${flags.filename} in the files/ directory. ` +
          'Check the -f flag, or use -b with the file size in bytes.'
        )
      }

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
