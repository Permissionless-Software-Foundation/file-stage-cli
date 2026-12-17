/*
  Wallet-based utility functions used by several different commands.

  SECURITY: wallet files contain the mnemonic and private key that control the
  funds. They live only under .wallets/ (git-ignored, chmod 600). Nothing in
  this file logs, prints or returns those secrets to the console.
*/

// Global npm libraries
import { promises as fs } from 'fs'
import { readFile } from 'fs/promises'
import path from 'path'
import BchWallet from 'minimal-slp-wallet'
import PSFFPP from 'psffpp'

// Local libraries
import config from '../../config/index.js'

// Hack to get __dirname back.
// https://blog.logrocket.com/alternatives-dirname-node-js-es-modules/
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

// Absolute path of the .wallets/ directory, with the `src/lib/../../` noise
// resolved away.
const WALLETS_DIR = path.resolve(__dirname, '../../.wallets')

class WalletUtil {
  constructor () {
    // Encapsulate all dependencies
    this.fs = fs
    this.readFile = readFile
    this.config = config
    this.BchWallet = BchWallet
    this.PSFFPP = PSFFPP
    this.walletsDir = WALLETS_DIR

    // Bind 'this' object to all subfunctions.
    this.saveWallet = this.saveWallet.bind(this)
    this.loadWallet = this.loadWallet.bind(this)
    this.walletPath = this.walletPath.bind(this)
    this.walletDisplayPath = this.walletDisplayPath.bind(this)
    this.instanceWallet = this.instanceWallet.bind(this)
    this.instancePsffpp = this.instancePsffpp.bind(this)
  }

  // Resolve the path of a wallet file, rejecting names that could escape the
  // .wallets/ directory.
  walletPath (walletName) {
    if (!walletName || typeof walletName !== 'string') {
      throw new Error('walletName is required.')
    }
    if (/[\\/]/.test(walletName)) {
      throw new Error('walletName must not contain path separators.')
    }

    return `${this.walletsDir}/${walletName}.json`
  }

  // Human-readable path of a wallet file, relative to the repository root, so
  // that CLI output reads `./.wallets/<name>.json` instead of an absolute path
  // containing `src/lib/../../`.
  walletDisplayPath (walletName) {
    if (!walletName || typeof walletName !== 'string') {
      throw new Error('walletName is required.')
    }

    return `./.wallets/${walletName}.json`
  }

  // Save wallet data to a JSON file. The file is created with owner-only
  // permissions (0600) because it holds the mnemonic and private key.
  async saveWallet (filename, walletData) {
    await this.fs.mkdir(this.walletsDir, { recursive: true, mode: 0o700 })
    await this.fs.writeFile(filename, JSON.stringify(walletData, null, 2), {
      mode: 0o600
    })
    // writeFile() only applies the mode when it creates the file, so enforce it
    // on overwrites too.
    await this.fs.chmod(filename, 0o600)

    return true
  }

  // Load the 'wallet' object from a wallet file. The returned object contains
  // the mnemonic and private key: do not print or persist it anywhere else.
  async loadWallet (walletName) {
    const filename = this.walletPath(walletName)

    let walletStr
    try {
      walletStr = await this.readFile(filename)
    } catch (err) {
      // A missing wallet file is a normal user error, not a filesystem
      // failure. Tell the caller how to create the wallet instead of dumping
      // a raw ENOENT with an absolute path.
      if (err && err.code === 'ENOENT') {
        throw new Error(
          `Wallet '${walletName}' not found. Create it with: node file-stage.js wallet-create -n ${walletName}`
        )
      }
      throw err
    }

    const walletData = JSON.parse(walletStr)

    if (!walletData || !walletData.wallet || !walletData.wallet.mnemonic) {
      throw new Error(`Wallet file ${filename} is not a valid wallet.`)
    }

    return walletData.wallet
  }

  // Takes the wallet name as input and returns an instance of
  // minimal-slp-wallet. Note: It will usually be best to run the
  // bchWallet.initialize() command after calling this function, to retrieve
  // the UTXOs held by the wallet.
  async instanceWallet (walletName) {
    const walletData = await this.loadWallet(walletName)

    // Use info from the config file on how to initialize the wallet lib.
    const advancedConfig = {
      restURL: this.config.walletUrl,
      interface: this.config.interface,
      hdPath: walletData.hdPath
    }

    const bchWallet = new this.BchWallet(walletData.mnemonic, advancedConfig)

    await bchWallet.walletInfoPromise

    return bchWallet
  }

  // Instantiate the psffpp library (PS010 Pin Claim builder) with an instance
  // of minimal-slp-wallet.
  instancePsffpp (wallet) {
    if (!wallet) {
      throw new Error('Must pass instance of minimal-slp-wallet.')
    }

    const psffpp = new this.PSFFPP({
      wallet,
      feeRateSatPerByte: this.config.feeRateSatPerByte
    })

    return psffpp
  }
}

export default WalletUtil
