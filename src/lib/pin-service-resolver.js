/*
  Resolve the URL of the ipfs-file-pin-service the CLI should use.

  Resolution order:
    1. An explicitly set PIN_SERVICE_URL (config.pinServiceExplicit).
    2. A URL discovered through the configured consumer gateway (WALLET_URL
       with INTERFACE=consumer-api).
    3. The built-in default (http://localhost:5031), which is only useful when
       a pin-service runs on this machine.

  Discovery uses the consumer's own view of the PSF IPFS network:
    - GET {WALLET_URL}/ipfs/service names the selected
      ipfs-file-pin-service peer.
    - GET {WALLET_URL}/ipfs/node returns that peer's announcement. A
      pin-service that set WEB2_API advertises its public REST URL in
      jsonLd.web2Api.

  Discovery is best effort. If it is not possible, the caller gets an error
  that names PIN_SERVICE_URL and the current default instead of a confusing
  downstream ECONNREFUSED.
*/

// Global npm libraries
import axios from 'axios'

// Local libraries
import config from '../../config/index.js'
import { PUBLIC_PIN_SERVICE_URL } from './request-error.js'

const FILE_PIN_PROTOCOL = 'ipfs-file-pin-service'
const DISCOVERY_TIMEOUT_MS = 8000

class PinServiceResolver {
  constructor (localConfig = {}) {
    // Dependency injection keeps this class easy to unit test.
    this.axios = localConfig.axios || axios
    this.config = localConfig.config || config
    this.cachedUrl = null

    this.resolve = this.resolve.bind(this)
    this.discoverFromConsumer = this.discoverFromConsumer.bind(this)
    this.getSelectedProvider = this.getSelectedProvider.bind(this)
    this.getThisNode = this.getThisNode.bind(this)
    this.consumerError = this.consumerError.bind(this)
    this.requiredError = this.requiredError.bind(this)
    this.isHttpUrl = this.isHttpUrl.bind(this)
  }

  // Return a usable pin-service URL, or throw a clear error that tells the
  // operator to set PIN_SERVICE_URL.
  async resolve (options = {}) {
    const { force = false } = options

    // A configured URL wins unless the caller explicitly asks to rediscover.
    if (this.config.pinServiceExplicit && !force) {
      return this.config.pinService
    }

    if (this.cachedUrl) {
      this.config.pinService = this.cachedUrl
      return this.cachedUrl
    }

    const url = await this.discoverFromConsumer()
    this.cachedUrl = url
    this.config.pinService = url
    return url
  }

  async discoverFromConsumer () {
    const gateway = String(this.config.walletUrl || '').replace(/\/+$/, '')

    if (!gateway || this.config.interface !== 'consumer-api') {
      throw this.requiredError(
        'Pin-service discovery only works when INTERFACE=consumer-api and WALLET_URL points at an ipfs-bch-wallet-consumer gateway.'
      )
    }

    // The selected provider is a preference, not a requirement. If the
    // endpoint is missing or fails, fall back to any advertised pin-service.
    const selectedProvider = await this.getSelectedProvider(gateway)
    const thisNode = await this.getThisNode(gateway)

    const peerData = Array.isArray(thisNode.peerData) ? thisNode.peerData : []
    const providers = peerData.filter((peer) => {
      const protocol = peer && peer.data && peer.data.jsonLd
        ? peer.data.jsonLd.protocol
        : null

      return typeof protocol === 'string' && protocol.includes(FILE_PIN_PROTOCOL)
    })

    if (!providers.length) {
      throw this.requiredError(
        `The consumer gateway at ${gateway} has not discovered an ipfs-file-pin-service provider yet.`
      )
    }

    // Prefer the provider the gateway selected. If the gateway has no
    // selection, use the first pin-service announcement with a usable URL.
    // Never substitute a different provider for the selected one: the claim
    // and the quote must go to the same service.
    const selected = selectedProvider
      ? providers.find((peer) => peer.from === selectedProvider)
      : null

    const candidates = selected ? [selected] : providers
    for (const provider of candidates) {
      const web2Api = provider && provider.data && provider.data.jsonLd
        ? provider.data.jsonLd.web2Api
        : null

      if (this.isHttpUrl(web2Api)) {
        return web2Api.replace(/\/+$/, '')
      }
    }

    const id = selectedProvider ? ` (${selectedProvider})` : ''
    throw this.requiredError(
      `The ipfs-file-pin-service provider${id} known to ${gateway} does not advertise a public REST URL (WEB2_API is unset). ` +
      'Discovery can only return a URL a provider advertises; otherwise set PIN_SERVICE_URL explicitly, ' +
      `for example to the consumer gateway URL ${PUBLIC_PIN_SERVICE_URL}.`
    )
  }

  // Ask the consumer which pin-service peer it selected. Failure is not fatal;
  // the full peer list may still contain a usable provider.
  async getSelectedProvider (gateway) {
    try {
      const response = await this.axios.get(
        `${gateway}/ipfs/service`,
        { timeout: DISCOVERY_TIMEOUT_MS }
      )
      return response && response.data
        ? response.data.selectedIpfsFileProvider || null
        : null
    } catch (err) {
      return null
    }
  }

  async getThisNode (gateway) {
    try {
      const response = await this.axios.get(
        `${gateway}/ipfs/node`,
        { timeout: DISCOVERY_TIMEOUT_MS }
      )
      const thisNode = response && response.data ? response.data.thisNode : null

      if (!thisNode || typeof thisNode !== 'object') {
        throw new Error('the response did not include thisNode')
      }

      return thisNode
    } catch (err) {
      throw this.consumerError(gateway, err)
    }
  }

  consumerError (gateway, err) {
    return this.requiredError(
      `Could not reach the consumer gateway at ${gateway} to discover a pin-service (${err.message}). ` +
      'If the public consumer is down, point WALLET_URL at a local ipfs-bch-wallet-consumer or use INTERFACE=rest-api.'
    )
  }

  requiredError (reason) {
    return new Error(
      `${reason} PIN_SERVICE_URL is required when discovery fails. ` +
      `Set it to the URL of an ipfs-file-pin-service (the current default is ${this.config.pinService}; ` +
      `the public pin-service is ${PUBLIC_PIN_SERVICE_URL}).`
    )
  }

  isHttpUrl (value) {
    if (typeof value !== 'string' || value === '') return false

    try {
      const parsed = new URL(value)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch (err) {
      return false
    }
  }
}

export default PinServiceResolver
