/*
  Primary entry point for the file-stage-cli app (commander.js).

  PS010 v2.0.0 (BCH-only) payment flow:
    pin-quote -> pay sats -> pin-claim-file (upload + pay + claim + status)
*/

// Global npm libraries
import { Command } from 'commander'

// Local libraries
import DownloadFile from './src/commands/download-file.js'
import IPFSFileUpload from './src/commands/file-upload.js'
import PinLatest from './src/commands/pin-latest.js'
import PinStatus from './src/commands/pin-status.js'
import PinQuote from './src/commands/pin-quote.js'
import PinClaim from './src/commands/pin-claim.js'
import PinClaimFile from './src/commands/pin-claim-file.js'
import WalletCreate from './src/commands/wallet-create.js'
import WalletList from './src/commands/wallet-list.js'
import WalletAddrs from './src/commands/wallet-addrs.js'
import WalletBalance from './src/commands/wallet-balance.js'
import SendBch from './src/commands/send-bch.js'
import config from './config/index.js'
import PinServiceResolver from './src/lib/pin-service-resolver.js'

const downloadFile = new DownloadFile()
const ipfsFileUpload = new IPFSFileUpload()
const pinLatest = new PinLatest()
const pinStatus = new PinStatus()
const pinQuote = new PinQuote()
const pinClaim = new PinClaim()
const pinClaimFile = new PinClaimFile()
const walletCreate = new WalletCreate()
const walletList = new WalletList()
const walletAddrs = new WalletAddrs()
const walletBalance = new WalletBalance()
const sendBch = new SendBch()

const program = new Command()

// Wrap a command action so that a failed command always exits non-zero.
//
// The CLI is used by agents that decide whether to retry or stop from the exit
// code alone, so a failure must never exit 0. The error is printed exactly once
// here: individual commands let errors propagate instead of logging them and
// re-throwing (which used to print the same failure twice).
function runCommand (name, action) {
  return async (...args) => {
    try {
      const result = await action(...args)
      // Commands that report a non-success state (pin-status when the data is
      // not pinned or the CID is unknown) return false. Exit non-zero without
      // printing a second error line.
      if (result === false) {
        process.exitCode = 1
      }
    } catch (err) {
      console.error(`Error in ${name}: ${err.message}`)
      process.exitCode = 1
    }
  }
}

// Commands that need a pin-service URL. For these, an unset PIN_SERVICE_URL is
// resolved through the consumer gateway before the command runs.
const PIN_SERVICE_COMMANDS = new Set([
  'download-file',
  'pin-quote',
  'pin-claim-file',
  'pin-claim',
  'pin-status',
  'pin-latest'
])
const pinServiceResolver = new PinServiceResolver()

program
  .name('file-stage')
  .description(
    'CLI for PSFFPP file staging, BCH-paid pinning (PS010 v2), downloads and pin status. Designed for AI agents.'
  )

// ---------------------------------------------------------------------------
// File commands
// ---------------------------------------------------------------------------

program.command('download-file')
  .description('Download a pinned file from the pin-service to the files/ directory.')
  .option('-c, --cid <string>', 'CID of the file to download')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(runCommand('download-file', downloadFile.run))

program.command('file-upload')
  .description('Upload a file from the files/ directory to ipfs-file-stager for staging.')
  .option('-f, --filename <string>', 'File Name (required)')
  .action(runCommand('file-upload', ipfsFileUpload.run))

// ---------------------------------------------------------------------------
// Pin commands
// ---------------------------------------------------------------------------

program.command('pin-quote')
  .description(
    'Get the BCH price quote (satsPerMb + required sats) to pin a file. Does not pay.'
  )
  .option('-f, --filename <string>', 'File name in the files/ directory')
  .option('-b, --bytes <number>', 'File size in bytes (alternative to -f)')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(runCommand('pin-quote', pinQuote.run))

program.command('pin-claim-file')
  .description(
    'Full PS010 v2 loop: stage the file, pay the BCH quote, submit the Pin Claim, and report pin status.'
  )
  .option('-f, --filename <string>', 'File name in the files/ directory (required)')
  .option('-n, --name <string>', 'Wallet name that pays for the pin (required)')
  .option('-c, --cid <string>', 'CID of an already-staged file (skips upload)')
  .option('--claim-wait <seconds>', 'Seconds to wait for the claim TX to confirm before giving up (default 1800, or CLAIM_CONFIRM_TIMEOUT_SECONDS)')
  .option('--force-pin', 'Skip the pre-payment claim check; only use when you know the CID is unclaimed')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(runCommand('pin-claim-file', pinClaimFile.run))

program.command('pin-claim')
  .description(
    'Submit a Pin Claim to the pin-service when the payment and claim transactions already exist.'
  )
  .option('-p, --proofOfBurnTxid <string>', 'BCH payment txid (required; wire field name retained)')
  .option('-t, --claimTxid <string>', 'Claim transaction ID (required)')
  .option('-f, --filename <string>', 'File name (required)')
  .option('-a, --address <string>', 'BCH address submitting the claim (required)')
  .option('-c, --cid <string>', 'CID of the file (required)')
  .option('--force-pin', 'Skip the pre-payment claim check; only use when you know the CID is unclaimed')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(runCommand('pin-claim', pinClaim.run))

program.command('pin-status')
  .description('Get the pin status of a CID from the pin-service.')
  .option('-c, --cid <string>', 'CID of the file to get the pin status of')
  .option('--json', 'Output clean JSON only (public record, or {status:"not-found",cid,receipt} on 404)')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(runCommand('pin-status', pinStatus.run))

program.command('pin-latest')
  .description('List the latest pins from the pin-service (paginated).')
  .option('-p, --page <number>', 'Page number', '1')
  .option('--json', 'Output the pin list as JSON')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(runCommand('pin-latest', pinLatest.run))

// ---------------------------------------------------------------------------
// Wallet commands
// ---------------------------------------------------------------------------

program.command('wallet-create')
  .description('Create a new BCH wallet with name (-n) and description (-d).')
  .option('-n, --name <string>', 'wallet name')
  .option('-d, --description <string>', 'what the wallet is being used for')
  .action(runCommand('wallet-create', walletCreate.run))

program.command('wallet-list')
  .description('List existing wallets.')
  .action(runCommand('wallet-list', walletList.run))

program.command('wallet-addrs')
  .description('List the different addresses for a wallet.')
  .option('-n, --name <string>', 'wallet name')
  .action(runCommand('wallet-addrs', walletAddrs.run))

program.command('wallet-balance')
  .description('Get balances in BCH and SLP tokens held by the wallet.')
  .option('-n, --name <string>', 'wallet name')
  .action(runCommand('wallet-balance', walletBalance.run))

program.command('send-bch')
  .description('Send BCH to an address.')
  .option('-n, --name <string>', 'wallet name sending BCH')
  .option('-a, --addr <string>', 'address to send BCH to')
  .option('-q, --qty <string>', 'the quantity of BCH to send')
  .action(runCommand('send-bch', sendBch.run))

// Resolve the pin-service URL before a pin command runs. If PIN_SERVICE_URL
// was not set, discovery through the consumer gateway is attempted first, so a
// missing service produces one clear error instead of a downstream
// ECONNREFUSED.
program.hook('preAction', async (thisCommand, actionCommand) => {
  if (!PIN_SERVICE_COMMANDS.has(actionCommand.name())) return

  const force = Boolean(actionCommand.opts().resolvePinService) ||
    Boolean(config.resolvePinService)
  const pinService = await pinServiceResolver.resolve({ force })

  // One line on stderr naming the resolved endpoints, so stdout stays clean
  // for machine-readable output (pin-status --json). Discovery updates
  // config.pinService, so this reports the discovered URL when used.
  console.error(
    `using pin-service ${pinService} | stager ${config.stageService}`
  )
})

program.parseAsync(process.argv).catch((err) => {
  // Errors raised before a command runs (for example by the preAction
  // pin-service resolver) land here. Print once and exit non-zero.
  console.error('Error:', err.message)
  process.exit(1)
})
