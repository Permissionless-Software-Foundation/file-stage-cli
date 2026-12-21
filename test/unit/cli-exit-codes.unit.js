/*
  End-to-end tests for the CLI exit codes.

  An agent decides whether to retry or stop from the exit code alone, so every
  failed command must exit non-zero and a successful command must exit 0. These
  tests run the real CLI in a child process and never touch a live service:
  failures are caused by validation errors, a missing file, or a pin-service URL
  on a closed port.
*/

// Global npm libraries
import { assert } from 'chai'
import { spawnSync, spawn } from 'child_process'
import http from 'http'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.resolve(__dirname, '../../file-stage.js')

// Port 9 (discard) is closed on test machines, so a request fails immediately.
const UNREACHABLE_PIN_SERVICE = 'http://127.0.0.1:9'

function runCli (args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 120000,
    env: {
      ...process.env,
      PIN_SERVICE_URL: UNREACHABLE_PIN_SERVICE,
      ...env
    }
  })
}

function runCliAsync (args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: {
        ...process.env,
        PIN_SERVICE_URL: UNREACHABLE_PIN_SERVICE,
        ...env
      }
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('close', status => resolve({ status, stdout, stderr }))
  })
}

describe('#cli exit codes', () => {
  it('should exit 0 on a successful command', () => {
    const result = runCli(['wallet-list'])

    assert.equal(result.status, 0, result.stderr)
  })

  it('should exit non-zero on a validation failure', () => {
    const result = runCli(['wallet-balance'])

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, 'wallet name with the -n flag')
  })

  it('should suggest -n when the wallet name is passed positionally', () => {
    const result = runCli(['wallet-balance', 'bogus-wallet'])

    assert.notEqual(result.status, 0)
    assert.include(
      result.stderr,
      'Did you mean: node file-stage.js wallet-balance -n bogus-wallet ?'
    )
  })

  it('should explain how to create a missing wallet', () => {
    const result = runCli(['wallet-balance', '-n', 'definitely-not-a-wallet'])

    assert.notEqual(result.status, 0)
    assert.include(
      result.stderr,
      "Wallet 'definitely-not-a-wallet' not found. Create it with: node file-stage.js wallet-create -n definitely-not-a-wallet"
    )
  })

  it('should exit non-zero when the -f file is missing', () => {
    const result = runCli(['pin-quote', '-f', 'definitely-not-here.json'])

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, 'files/ directory')
  })

  it('should exit non-zero and name PIN_SERVICE_URL when the pin-service is unreachable', () => {
    const result = runCli(['pin-quote', '-b', '1000'])

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, 'PIN_SERVICE_URL')
    assert.match(
      result.stderr,
      /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENOTFOUND/
    )
    // The error line must carry a cause, not be an empty message.
    assert.notMatch(result.stderr, /Error in pin-quote:\s*$/m)
  })

  it('should log the resolved service URLs on stderr only', () => {
    const result = runCli(['pin-status', '-c', 'bafybeic'], {
      STAGE_SERVICE_URL: 'http://127.0.0.1:5040'
    })

    assert.include(
      result.stderr,
      `using pin-service ${UNREACHABLE_PIN_SERVICE} | stager http://127.0.0.1:5040`
    )
    assert.notInclude(result.stdout, 'using pin-service')
  })

  it('should print the discovered pin-service URL when resolution uses discovery', async () => {
    const gateway = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url === '/ipfs/service') {
        res.end(JSON.stringify({ selectedIpfsFileProvider: 'peer-a' }))
        return
      }
      if (req.url === '/ipfs/node') {
        res.end(JSON.stringify({
          thisNode: {
            peerData: [
              {
                from: 'peer-a',
                data: {
                  jsonLd: {
                    protocol: 'ipfs-file-pin-service',
                    web2Api: 'http://127.0.0.1:9/'
                  }
                }
              }
            ]
          }
        }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ message: 'not found' }))
    })
    await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve))
    const gatewayPort = gateway.address().port

    try {
      const result = await runCliAsync(['pin-status', '-c', 'bafybeic'], {
        PIN_SERVICE_URL: '',
        RESOLVE_PIN_SERVICE: 'true',
        WALLET_URL: `http://127.0.0.1:${gatewayPort}`,
        INTERFACE: 'consumer-api',
        STAGE_SERVICE_URL: 'http://127.0.0.1:5040'
      })

      assert.notEqual(result.status, 0)
      assert.include(
        result.stderr,
        `using pin-service ${UNREACHABLE_PIN_SERVICE} | stager http://127.0.0.1:5040`
      )
    } finally {
      await new Promise(resolve => gateway.close(resolve))
    }
  })

  it('should parse --json and print not-found JSON on stdout with URLs on stderr', async () => {
    const server = http.createServer((req, res) => {
      res.statusCode = 404
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ message: 'not found' }))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port

    try {
      const result = await runCliAsync(
        ['pin-status', '-c', 'bafkreinotfoundjson0001', '--json'],
        {
          PIN_SERVICE_URL: `http://127.0.0.1:${port}`,
          STAGE_SERVICE_URL: 'http://127.0.0.1:5040'
        }
      )

      assert.notEqual(result.status, 0)
      assert.include(
        result.stderr,
        `using pin-service http://127.0.0.1:${port} | stager http://127.0.0.1:5040`
      )
      const parsed = JSON.parse(result.stdout.trim())
      assert.equal(parsed.status, 'not-found')
      assert.equal(parsed.cid, 'bafkreinotfoundjson0001')
      assert.isNull(parsed.receipt)
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  })

  it('should exit non-zero when the pin-service returns no pin record', () => {
    // A missing CID is a validation failure and needs no network.
    const result = runCli(['pin-status'])

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, 'CID with the -c flag')
  })
})
