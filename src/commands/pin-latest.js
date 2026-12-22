/*
  Fetch a page of latest pins from the pin-service (GET /ipfs/pins/<page>).
*/

// Global npm libraries
import axios from 'axios'
import config from '../../config/index.js'

// Local libraries
import {
  describeRequestError,
  PUBLIC_PIN_SERVICE_URL
} from '../lib/request-error.js'

class PinLatest {
  constructor () {
    this.axios = axios
    this.config = config

    this.run = this.run.bind(this)
    this.fetchPins = this.fetchPins.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.requestError = this.requestError.bind(this)
  }

  async run (flags = {}) {
    const page = this.validateFlags(flags)

    const result = await this.fetchPins(page)

    if (flags.json) {
      console.log(JSON.stringify(result.pins.pins, null, 2))
    } else {
      console.log(result.pins.pins)
    }

    return true
  }

  async fetchPins (page) {
    const url = `${this.config.pinService}/ipfs/pins/${page}`

    let response
    try {
      response = await this.axios.get(url)
    } catch (err) {
      throw this.requestError(url, err)
    }

    return response.data
  }

  // Turn a failed request into an error that names the cause, PIN_SERVICE_URL,
  // its current value and the public pin-service.
  requestError (url, err) {
    return describeRequestError({
      url,
      err,
      serviceName: 'ipfs-file-pin-service',
      envVar: 'PIN_SERVICE_URL',
      currentUrl: this.config.pinService,
      publicUrl: PUBLIC_PIN_SERVICE_URL
    })
  }

  validateFlags (flags = {}) {
    const raw = flags.page
    const page =
      raw === undefined || raw === null || raw === ''
        ? 1
        : parseInt(String(raw), 10)

    if (!Number.isInteger(page) || page < 1) {
      throw new Error('Page (-p) must be a positive integer (default: 1).')
    }

    return page
  }
}

export default PinLatest
