/*
  Check the balance of a wallet in terms of BCH and SLP tokens.
*/

// Local libraries
import WalletUtil from '../lib/wallet-util.js'

// Satoshis in one BCH.
const SATS_PER_BCH = 100000000

class WalletBalance {
  constructor () {
    // Encapsulate dependencies
    this.walletUtil = new WalletUtil()
    this.satsPerBch = SATS_PER_BCH

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.getBalances = this.getBalances.bind(this)
    this.displayBalance = this.displayBalance.bind(this)
    this.getTokenBalances = this.getTokenBalances.bind(this)
  }

  async run (flags = {}) {
    try {
      this.validateFlags(flags)

      // Initialize the wallet.
      this.bchWallet = await this.walletUtil.instanceWallet(flags.name)
      await this.bchWallet.initialize()

      // Get the wallet with updated UTXO data.
      const walletData = await this.getBalances()

      // Display wallet balances on the screen.
      const summary = this.displayBalance(walletData, flags)

      return summary
    } catch (err) {
      console.error('Error in wallet-balance: ', err.message)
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

  // Sum the BCH UTXOs and attach the totals to the wallet object.
  async getBalances () {
    try {
      const utxoStore = this.bchWallet.utxos.utxoStore
      const bchUtxos = (utxoStore && utxoStore.bchUtxos) || []

      let satBalance = 0
      for (let i = 0; i < bchUtxos.length; i++) {
        satBalance += bchUtxos[i].value
      }
      const bchBalance = satBalance / this.satsPerBch
      this.bchWallet.satBalance = satBalance
      this.bchWallet.bchBalance = bchBalance

      return this.bchWallet
    } catch (err) {
      console.log('Error in getBalances()')
      throw err
    }
  }

  // Take the updated wallet data and display it on the screen.
  displayBalance (walletData, flags = {}) {
    try {
      console.log(
        `BCH balance: ${walletData.satBalance} satoshis or ${walletData.bchBalance} BCH`
      )

      const utxoStore = walletData.utxos.utxoStore || {}
      const slpUtxos = utxoStore.slpUtxos || {}
      const type1 = (slpUtxos.type1 && slpUtxos.type1.tokens) || []
      const group = (slpUtxos.group && slpUtxos.group.tokens) || []
      const nft = (slpUtxos.nft && slpUtxos.nft.tokens) || []

      const tokenUtxos = type1.concat(group, nft)

      console.log('\nTokens:')
      const tokens = this.getTokenBalances(tokenUtxos)
      if (tokens.length === 0) {
        console.log('(none)')
      }
      for (let i = 0; i < tokens.length; i++) {
        const thisToken = tokens[i]
        console.log(`${thisToken.ticker} ${thisToken.qty} ${thisToken.tokenId}`)
      }

      // Print out minting batons
      const type1Batons = (slpUtxos.type1 && slpUtxos.type1.mintBatons) || []
      const groupBatons = (slpUtxos.group && slpUtxos.group.mintBatons) || []
      const mintBatons = type1Batons.concat(groupBatons)
      if (mintBatons.length > 0) {
        console.log('\nMinting Batons: ')

        for (let i = 0; i < mintBatons.length; i++) {
          const thisBaton = mintBatons[i]

          let type = 'Fungible'
          if (thisBaton.tokenType === 129) type = 'Group'

          console.log(`${thisBaton.ticker} (${type}) ${thisBaton.tokenId}`)
        }
      }

      return {
        satBalance: walletData.satBalance,
        bchBalance: walletData.bchBalance,
        tokens
      }
    } catch (err) {
      console.error('Error in displayBalance()')
      throw err
    }
  }

  // Add up the token balances by token ID.
  // At the moment, minting batons, NFTs, and group tokens are not suported as
  // fungible balances.
  getTokenBalances (tokenUtxos = []) {
    const balances = new Map()

    for (let i = 0; i < tokenUtxos.length; i++) {
      const thisUtxo = tokenUtxos[i]
      const tokenId = thisUtxo.tokenId
      if (!tokenId) continue

      const existing = balances.get(tokenId) || {
        ticker: thisUtxo.ticker,
        tokenId,
        qty: 0
      }

      existing.ticker = thisUtxo.ticker || existing.ticker
      existing.qty += parseFloat(thisUtxo.qtyStr)
      balances.set(tokenId, existing)
    }

    return Array.from(balances.values())
  }
}

export default WalletBalance
