/*
  Unit tests for the pin-service URL resolver.
*/

// Global npm libraries
import { assert } from 'chai'
import sinon from 'sinon'

// Local libraries
import PinServiceResolver from '../../../src/lib/pin-service-resolver.js'

const GATEWAY = 'https://free-bch.fullstack.cash'
const DEFAULT_PIN_SERVICE = 'http://localhost:5031'
const EXPLICIT_PIN_SERVICE = 'https://pin.example.com'
const FILE_PIN_PROTOCOL = 'ipfs-file-pin-service'

function makeConfig (overrides = {}) {
  return {
    walletUrl: GATEWAY,
    interface: 'consumer-api',
    pinService: DEFAULT_PIN_SERVICE,
    pinServiceExplicit: false,
    ...overrides
  }
}

function makeNode (peerData) {
  return { thisNode: { peerData } }
}

function peer (from, web2Api, protocol = FILE_PIN_PROTOCOL) {
  return {
    from,
    data: {
      jsonLd: { protocol, web2Api }
    }
  }
}

describe('#pin-service-resolver', () => {
  let sandbox

  beforeEach(() => {
    sandbox = sinon.createSandbox()
  })

  afterEach(() => {
    sandbox.restore()
  })

  it('should return an explicitly configured PIN_SERVICE_URL without discovery', async () => {
    const get = sandbox.stub().rejects(new Error('should not be called'))
    const config = makeConfig({
      pinService: EXPLICIT_PIN_SERVICE,
      pinServiceExplicit: true
    })
    const uut = new PinServiceResolver({ config, axios: { get } })

    const result = await uut.resolve()

    assert.equal(result, EXPLICIT_PIN_SERVICE)
    assert.isTrue(get.notCalled)
  })

  it('should discover the selected provider web2Api and update config', async () => {
    const get = sandbox.stub().callsFake(async (url) => {
      if (url === `${GATEWAY}/ipfs/service`) {
        return { data: { selectedIpfsFileProvider: 'peer-a' } }
      }
      if (url === `${GATEWAY}/ipfs/node`) {
        return {
          data: makeNode([
            peer('peer-b', 'https://other.example.com'),
            peer('peer-a', 'https://pin.example.com/')
          ])
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    const config = makeConfig()
    const uut = new PinServiceResolver({ config, axios: { get } })

    const result = await uut.resolve()

    assert.equal(result, 'https://pin.example.com')
    assert.equal(config.pinService, 'https://pin.example.com')
    assert.equal(get.callCount, 2)
  })

  it('should reuse a discovered URL instead of querying the gateway again', async () => {
    const get = sandbox.stub().callsFake(async (url) => {
      if (url === `${GATEWAY}/ipfs/service`) {
        return { data: { selectedIpfsFileProvider: 'peer-a' } }
      }
      return {
        data: makeNode([peer('peer-a', 'https://pin.example.com')])
      }
    })
    const config = makeConfig()
    const uut = new PinServiceResolver({ config, axios: { get } })

    const first = await uut.resolve()
    const second = await uut.resolve()

    assert.equal(first, second)
    assert.equal(get.callCount, 2)
  })

  it('should fall back to any pin-service announcement when the selected peer is absent', async () => {
    const get = sandbox.stub().callsFake(async (url) => {
      if (url === `${GATEWAY}/ipfs/service`) {
        return { data: { selectedIpfsFileProvider: 'missing-peer' } }
      }
      return {
        data: makeNode([
          peer('peer-b', null),
          peer('peer-c', 'https://fallback.example.com/')
        ])
      }
    })
    const config = makeConfig()
    const uut = new PinServiceResolver({ config, axios: { get } })

    const result = await uut.resolve()

    assert.equal(result, 'https://fallback.example.com')
  })

  it('should force discovery even when PIN_SERVICE_URL is set', async () => {
    const get = sandbox.stub().callsFake(async (url) => {
      if (url === `${GATEWAY}/ipfs/service`) {
        return { data: { selectedIpfsFileProvider: 'peer-a' } }
      }
      return {
        data: makeNode([peer('peer-a', 'https://discovered.example.com')])
      }
    })
    const config = makeConfig({
      pinService: EXPLICIT_PIN_SERVICE,
      pinServiceExplicit: true
    })
    const uut = new PinServiceResolver({ config, axios: { get } })

    const result = await uut.resolve({ force: true })

    assert.equal(result, 'https://discovered.example.com')
  })

  it('should explain that discovery requires the consumer-api interface', async () => {
    const get = sandbox.stub().rejects(new Error('should not be called'))
    const config = makeConfig({ interface: 'rest-api' })
    const uut = new PinServiceResolver({ config, axios: { get } })

    try {
      await uut.resolve()

      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, 'INTERFACE=consumer-api')
      assert.include(err.message, 'PIN_SERVICE_URL is required')
      assert.include(err.message, DEFAULT_PIN_SERVICE)
      assert.isTrue(get.notCalled)
    }
  })

  it('should report an unreachable consumer gateway clearly', async () => {
    const get = sandbox.stub().rejects(new Error('connect ECONNREFUSED'))
    const config = makeConfig()
    const uut = new PinServiceResolver({ config, axios: { get } })

    try {
      await uut.resolve()

      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, `Could not reach the consumer gateway at ${GATEWAY}`)
      assert.include(err.message, 'connect ECONNREFUSED')
      assert.include(err.message, 'PIN_SERVICE_URL is required')
      assert.include(err.message, DEFAULT_PIN_SERVICE)
    }
  })

  it('should report when the gateway has not discovered a pin-service', async () => {
    const get = sandbox.stub().callsFake(async (url) => {
      if (url === `${GATEWAY}/ipfs/service`) {
        return { data: { selectedIpfsFileProvider: null } }
      }
      return {
        data: makeNode([peer('peer-a', 'https://other.example', 'generic-service')])
      }
    })
    const config = makeConfig()
    const uut = new PinServiceResolver({ config, axios: { get } })

    try {
      await uut.resolve()

      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, 'has not discovered an ipfs-file-pin-service provider')
      assert.include(err.message, 'PIN_SERVICE_URL is required')
    }
  })

  it('should report when the provider does not advertise WEB2_API', async () => {
    const get = sandbox.stub().callsFake(async (url) => {
      if (url === `${GATEWAY}/ipfs/service`) {
        return { data: { selectedIpfsFileProvider: 'peer-a' } }
      }
      return {
        data: makeNode([peer('peer-a', null)])
      }
    })
    const config = makeConfig()
    const uut = new PinServiceResolver({ config, axios: { get } })

    try {
      await uut.resolve()

      assert.fail('Unexpected code path')
    } catch (err) {
      assert.include(err.message, 'does not advertise a public REST URL')
      assert.include(err.message, 'WEB2_API is unset')
      assert.include(err.message, 'PIN_SERVICE_URL is required')
      assert.include(err.message, DEFAULT_PIN_SERVICE)
    }
  })
})
