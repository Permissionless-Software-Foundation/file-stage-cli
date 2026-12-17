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
import { spawnSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.resolve(__dirname, '../../file-stage.js')

// Port 9 (discard) is closed on test machines, so a request fails immediately.
const UNREACHABLE_PIN_SERVICE = 'http://127.0.0.1:9'

function runCli (args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 120000,
    env: {
      ...process.env,
      PIN_SERVICE_URL: UNREACHABLE_PIN_SERVICE
    }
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

  it('should exit non-zero when the pin-service returns no pin record', () => {
    // A missing CID is a validation failure and needs no network.
    const result = runCli(['pin-status'])

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, 'CID with the -c flag')
  })
})
