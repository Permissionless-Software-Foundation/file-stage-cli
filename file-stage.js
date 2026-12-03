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
  .action(downloadFile.run)

program.command('file-upload')
  .description('Upload a file from the files/ directory to ipfs-file-stager for staging.')
  .option('-f, --filename <string>', 'File Name (required)')
  .action(ipfsFileUpload.run)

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
  .action(pinQuote.run)

program.command('pin-claim-file')
  .description(
    'Full PS010 v2 loop: stage the file, pay the BCH quote, submit the Pin Claim, and report pin status.'
  )
  .option('-f, --filename <string>', 'File name in the files/ directory (required)')
  .option('-n, --name <string>', 'Wallet name that pays for the pin (required)')
  .option('-c, --cid <string>', 'CID of an already-staged file (skips upload)')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(pinClaimFile.run)

program.command('pin-claim')
  .description(
    'Submit a Pin Claim to the pin-service when the payment and claim transactions already exist.'
  )
  .option('-p, --proofOfBurnTxid <string>', 'BCH payment txid (required; wire field name retained)')
  .option('-t, --claimTxid <string>', 'Claim transaction ID (required)')
  .option('-f, --filename <string>', 'File name (required)')
  .option('-a, --address <string>', 'BCH address submitting the claim (required)')
  .option('-c, --cid <string>', 'CID of the file (required)')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(pinClaim.run)

program.command('pin-status')
  .description('Get the pin status of a CID from the pin-service.')
  .option('-c, --cid <string>', 'CID of the file to get the pin status of')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(pinStatus.run)

program.command('pin-latest')
  .description('List the latest pins from the pin-service (paginated).')
  .option('-p, --page <number>', 'Page number', '1')
  .option('--resolve-pin-service', 'Discover PIN_SERVICE_URL through the consumer gateway (overrides PIN_SERVICE_URL)')
  .action(pinLatest.run)

// ---------------------------------------------------------------------------
// Wallet commands
// ---------------------------------------------------------------------------

program.command('wallet-create')
  .description('Create a new BCH wallet with name (-n) and description (-d).')
  .option('-n, --name <string>', 'wallet name')
  .option('-d, --description <string>', 'what the wallet is being used for')
  .action(walletCreate.run)

program.command('wallet-list')
  .description('List existing wallets.')
  .action(walletList.run)

program.command('wallet-addrs')
  .description('List the different addresses for a wallet.')
  .option('-n, --name <string>', 'wallet name')
  .action(walletAddrs.run)

program.command('wallet-balance')
  .description('Get balances in BCH and SLP tokens held by the wallet.')
  .option('-n, --name <string>', 'wallet name')
  .action(walletBalance.run)

program.command('send-bch')
  .description('Send BCH to an address.')
  .option('-n, --name <string>', 'wallet name sending BCH')
  .option('-a, --addr <string>', 'address to send BCH to')
  .option('-q, --qty <string>', 'the quantity of BCH to send')
  .action(sendBch.run)

// Resolve the pin-service URL before a pin command runs. If PIN_SERVICE_URL
// was not set, discovery through the consumer gateway is attempted first, so a
// missing service produces one clear error instead of a downstream
// ECONNREFUSED.
program.hook('preAction', async (thisCommand, actionCommand) => {
  if (!PIN_SERVICE_COMMANDS.has(actionCommand.name())) return

  const force = Boolean(actionCommand.opts().resolvePinService) ||
    Boolean(config.resolvePinService)
  const pinService = await pinServiceResolver.resolve({ force })

  if (!config.pinServiceExplicit || force) {
    console.log(`Pin service: ${pinService}`)
  }
})

program.parseAsync(process.argv).catch((err) => {
  console.error('Error:', err.message)
  process.exit(1)
})
