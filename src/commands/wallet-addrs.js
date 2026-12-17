/*
  List the addresses for a wallet.

  Only public addresses are printed. The mnemonic and private key in the wallet
  file are never displayed.
*/

// Local libraries
import WalletUtil from '../lib/wallet-util.js'
import { walletNameError } from '../lib/flag-util.js'

class WalletAddrs {
  constructor () {
    // Encapsulate dependencies
    this.walletUtil = new WalletUtil()

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.getAddrs = this.getAddrs.bind(this)
  }

  async run (flags = {}, command = {}) {
    this.validateFlags(flags, command)

    return this.getAddrs(flags.name)
  }

  validateFlags (flags = {}, command = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw walletNameError('wallet-addrs', command)
    }

    return true
  }

  async getAddrs (walletName) {
    const walletData = await this.walletUtil.loadWallet(walletName)

    console.log(' ')
    console.log(`Cash Address: ${walletData.cashAddress}`)
    console.log(`SLP Address: ${walletData.slpAddress}`)
    console.log(`Legacy Address: ${walletData.legacyAddress}`)
    console.log(' ')

    // Return only the public addresses.
    return {
      cashAddress: walletData.cashAddress,
      slpAddress: walletData.slpAddress,
      legacyAddress: walletData.legacyAddress
    }
  }
}

export default WalletAddrs
