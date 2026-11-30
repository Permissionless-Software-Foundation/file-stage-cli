/*
  List the addresses for a wallet.

  Only public addresses are printed. The mnemonic and private key in the wallet
  file are never displayed.
*/

// Local libraries
import WalletUtil from '../lib/wallet-util.js'

class WalletAddrs {
  constructor () {
    // Encapsulate dependencies
    this.walletUtil = new WalletUtil()

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.getAddrs = this.getAddrs.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      return await this.getAddrs(flags.name)
    } catch (err) {
      console.error('Error in wallet-addrs: ', err.message)
      return 0
    }
  }

  validateFlags (flags = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw new Error('You must specify a wallet name with the -n flag.')
    }

    return true
  }

  async getAddrs (walletName) {
    try {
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
    } catch (err) {
      console.error('Error in getAddrs()')
      throw err
    }
  }
}

export default WalletAddrs
