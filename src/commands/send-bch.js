/*
  Command to send BCH to a given address. This is how an agent funds a pin
  payment, or tops up a wallet from another wallet.
*/

// Local libraries
import WalletUtil from '../lib/wallet-util.js'

// Satoshis in one BCH.
const SATS_PER_BCH = 100000000

class SendBch {
  constructor () {
    // Encapsulate dependencies
    this.walletUtil = new WalletUtil()
    this.bchWallet = {} // Placeholder for instance of wallet.
    this.satsPerBch = SATS_PER_BCH

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.sendBch = this.sendBch.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      // Initialize the wallet.
      this.bchWallet = await this.walletUtil.instanceWallet(flags.name)

      // Send the BCH
      const txid = await this.sendBch(flags)

      console.log(`TXID: ${txid}`)
      console.log('\nView this transaction on a block explorer:')
      console.log(`https://bch.loping.net/tx/${txid}`)

      return txid
    } catch (err) {
      console.error('Error in send-bch: ', err.message)
      return 0
    }
  }

  validateFlags (flags = {}) {
    // Exit if wallet not specified.
    const name = flags.name
    if (!name || name === '') {
      throw new Error('You must specify a wallet name with the -n flag.')
    }

    // Exit if address not specified.
    const addr = flags.addr
    if (!addr || addr === '') {
      throw new Error('You must specify a receiver address with the -a flag.')
    }

    // Exit if quantity not specified.
    const qty = flags.qty
    if (!qty || qty === '') {
      throw new Error('You must specify a quantity in BCH with the -q flag.')
    }

    const qtyNum = Number(qty)
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      throw new Error('The quantity (-q) must be a positive number of BCH.')
    }

    return true
  }

  // Give an instance of a wallet, an address, and a quantity, send the BCH.
  // Returns a TXID from a broadcasted transaction.
  async sendBch (flags = {}) {
    try {
      // Update the wallet UTXOs.
      await this.bchWallet.initialize()

      const amountSat = Math.round(Number(flags.qty) * this.satsPerBch)

      const walletBalance = await this.bchWallet.getBalance()
      const balanceSat = Math.round(Number(walletBalance) * this.satsPerBch)

      if (balanceSat < amountSat) {
        throw new Error(
          `Insufficient funds. You are trying to send ${amountSat} sats, but the wallet only has ${balanceSat} sats (${walletBalance} BCH).`
        )
      }

      const receivers = [
        {
          address: flags.addr,
          amountSat
        }
      ]

      const txid = await this.bchWallet.send(receivers)

      return txid
    } catch (err) {
      console.error('Error in sendBCH()')
      throw err
    }
  }
}

export default SendBch
