/*
  Get the pin status of a CID from the pin-service.

  The status is the Pin Claim record held by the pin-service: whether the claim
  is valid, whether the data is pinned, which payment txid paid for the pin
  (field name 'proofOfBurnTxid' is retained for wire compatibility -- its value
  is the BCH payment txid under PS010 v2), and when the claim was recorded.
*/

// Global npm libraries
import axios from 'axios'
import config from '../../config/index.js'

class PinStatus {
  constructor () {
    // Encapsulate Dependencies
    this.axios = axios
    this.config = config

    this.run = this.run.bind(this)
    this.getInfo = this.getInfo.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      const fileInfo = await this.getInfo(flags)

      console.log(fileInfo)

      // Check if the pin claim has expired
      if (fileInfo.expirationTime && new Date(fileInfo.expirationTime) < new Date()) {
        console.log('⚠️  WARNING: The pin claim has expired!')
        console.log('Renew the pin to keep the file pinned.')
      }

      return true
    } catch (err) {
      console.error('Error in pin-status :', err.message)
      return 0
    }
  }

  // Get the pin status of a CID from the pin-service.
  async getInfo (flags = {}) {
    try {
      const response = await this.axios.get(
        `${this.config.pinService}/ipfs/pin-status/${flags.cid}`
      )

      const { data } = response

      // The pin-service returns the pin model for the CID, or an empty body if
      // the CID has never been claimed.
      if (!data || !data.cid) {
        throw new Error(
          `No pin record found for CID ${flags.cid}. The Pin Claim may not have been submitted or processed yet.`
        )
      }

      const info = data

      // Add claimTime and expirationTime if claimTxDetails.time exists
      if (
        info &&
        info.claimTxDetails &&
        info.claimTxDetails.time !== undefined &&
        info.claimTxDetails.time !== null
      ) {
        // Convert Unix timestamp (seconds) to Date object (milliseconds)
        const claimDate = new Date(info.claimTxDetails.time * 1000)
        info.claimTime = claimDate.toISOString()

        // Calculate expiration time (one year later)
        const expirationDate = new Date(claimDate)
        expirationDate.setFullYear(expirationDate.getFullYear() + 1)
        info.expirationTime = expirationDate.toISOString()
      }

      return info
    } catch (err) {
      console.log('Error in getInfo()', err.message)
      throw err
    }
  }

  // Validate the command line flags.
  validateFlags (flags = {}) {
    const cid = flags.cid
    if (!cid || cid === '') {
      throw new Error('You must specify a CID with the -c flag.')
    }

    return true
  }
}

export default PinStatus
