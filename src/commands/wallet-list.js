/*
  List available wallets. Only the wallet name and description are shown; the
  mnemonic and private key are never read into the output.
*/

// Global npm libraries
import Table from 'cli-table'
import { promises as fs } from 'fs'
import { readFile } from 'fs/promises'

// Local libraries
import WalletUtil from '../lib/wallet-util.js'

class WalletList {
  constructor () {
    // Encapsulate dependencies
    this.fs = fs
    this.readFile = readFile
    this.Table = Table
    this.walletUtil = new WalletUtil()

    // Bind 'this' object to all subfunctions.
    this.run = this.run.bind(this)
    this.parseWallets = this.parseWallets.bind(this)
    this.displayTable = this.displayTable.bind(this)
  }

  async run (flags = {}) {
    try {
      const walletData = await this.parseWallets()

      this.displayTable(walletData)

      return true
    } catch (err) {
      console.error('Error in wallet-list: ', err.message)
      return 0
    }
  }

  // Parse data from the wallets directory into a formatted array.
  async parseWallets () {
    const dir = this.walletUtil.walletsDir

    let entries
    try {
      entries = await this.fs.readdir(dir)
    } catch (err) {
      // No .wallets/ directory yet means no wallets.
      return []
    }

    const files = entries.filter(name => name.endsWith('.json')).sort()

    if (files.length === 0) {
      console.log('No wallets found.')
      return []
    }

    const retData = []

    for (const file of files) {
      const name = file.slice(0, -'.json'.length)

      let description = ''
      try {
        const walletStr = await this.readFile(`${dir}/${file}`)
        const walletInfo = JSON.parse(walletStr)
        description = (walletInfo.wallet && walletInfo.wallet.description) || ''
      } catch (err) {
        description = '(unreadable wallet file)'
      }

      retData.push([name, description])
    }

    return retData
  }

  // Display table in a table on the command line using cli-table.
  displayTable (data) {
    const table = new Table({
      head: ['Name', 'Description'],
      colWidths: [25, 55]
    })

    for (let i = 0; i < data.length; i++) table.push(data[i])

    const tableStr = table.toString()

    console.log(tableStr)

    return tableStr
  }
}

export default WalletList
