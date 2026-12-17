/*
  Create a new BCH wallet.

  SECURITY: the wallet file holds the mnemonic and private key. This command
  never prints them. It prints the public Cash Address and tells the user where
  the file is, so they can back it up.
*/

// Global npm libraries
import BchWallet from 'minimal-slp-wallet'

// Local libraries
import WalletUtil from '../lib/wallet-util.js'
import { walletNameError } from '../lib/flag-util.js'

class WalletCreate {
  constructor () {
    // Encapsulate all dependencies
    this.BchWallet = BchWallet
    this.walletUtil = new WalletUtil()

    // Bind 'this' object to all subfunctions
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.createWallet = this.createWallet.bind(this)
  }

  async run (flags = {}, command = {}) {
    this.validateFlags(flags, command)

    const filename = this.walletUtil.walletPath(flags.name)
    const displayPath = this.walletUtil.walletDisplayPath(flags.name)
    const description = flags.description || ''

    const walletData = await this.createWallet(filename, description)

    // Only public data is printed. Never the mnemonic or private key.
    console.log(`\nWallet '${flags.name}' created.`)
    console.log(`Cash Address: ${walletData.cashAddress}`)
    console.log(`Wallet file: ${displayPath}`)
    console.log('\nIMPORTANT: back up the wallet file now. It contains the mnemonic')
    console.log('and private key, which are the only way to recover the funds.')
    console.log('Do not share, print, or commit it. .wallets/ is git-ignored.')

    // Return only public information, so a caller can not accidentally log
    // the secrets.
    return {
      name: flags.name,
      cashAddress: walletData.cashAddress,
      slpAddress: walletData.slpAddress,
      legacyAddress: walletData.legacyAddress,
      description,
      walletFile: displayPath
    }
  }

  validateFlags (flags = {}, command = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw walletNameError('wallet-create', command)
    }

    return true
  }

  // Create a new wallet file. Returns the full wallet data (which contains
  // secrets) so that it can be saved, but does not print it.
  async createWallet (filename, desc = '') {
    if (!filename || typeof filename !== 'string') {
      throw new Error('filename required.')
    }

    // Configure the wallet library. noUpdate prevents the library from
    // contacting the network while generating the wallet.
    const advancedConfig = { noUpdate: true }

    this.bchWallet = new this.BchWallet(undefined, advancedConfig)
    await this.bchWallet.walletInfoPromise

    // Create the initial wallet JSON object.
    const walletData = {
      wallet: { ...this.bchWallet.walletInfo }
    }
    walletData.wallet.description = desc

    // Write out the basic information into a json file for other apps to use.
    await this.walletUtil.saveWallet(filename, walletData)

    return walletData.wallet
  }
}

export default WalletCreate
