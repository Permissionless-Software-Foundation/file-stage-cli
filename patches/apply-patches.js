/*
  Applies the minimal P2SH32 payment patches to the published dependencies in
  node_modules. See patches/README.md for the root cause and why these patches
  are vendored here.

  The script is idempotent: each patch carries a marker that is written into
  the patched file. If the marker is already present the patch is skipped. If
  the target snippet can not be found (e.g. a dependency was upgraded and the
  code changed), the script exits non-zero so the failure is loud rather than
  silently regressing P2SH32 payments.

  Run with: node patches/apply-patches.js
  Check only (no writes, exits non-zero if any patch is missing):
    node patches/apply-patches.js --check
*/

import fs from 'fs'
import path from 'path'

// Hack to get __dirname back.
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

const REPO_ROOT = path.resolve(__dirname, '..')

// Marker prefix added to every patched file, so a patch can be detected even
// if only part of it is present.
const MARKER_PREFIX = 'P2SH32-PATCH(file-stage-cli):'

const PATCHES = [
  {
    id: 'bch-js-address-isP2SH32Address',
    marker: `${MARKER_PREFIX} address.isP2SH32Address`,
    file: 'node_modules/@psf/bch-js/src/address.js',
    find: `  // Translate address from any address format into a specific format.
  toLegacyAddress (address) {`,
    replace: `  // ${MARKER_PREFIX} address.isP2SH32Address
  // Detect a P2SH32 cash address: cashaddr version byte 11 (type P2SH bits
  // 0b001 = 8, hash size bits 0b011 = 3). P2SH32 addresses hash a 32-byte
  // hash256 with OP_HASH256 and can not be represented in legacy base58.
  isP2SH32Address (address) {
    if (typeof address !== 'string') return false

    let decoded
    try {
      decoded = this._decodeCashAddress(address)
    } catch (error) {
      return false
    }

    // Restrict to BCH prefixes; ecashaddrjs also decodes eCash (XEC) prefixes.
    if (!['bitcoincash', 'bchtest', 'bchreg'].includes(decoded.prefix)) {
      return false
    }

    // ecashaddrjs maps version byte 11 to type 'P2SH' with a 32-byte hash.
    return decoded.type === 'P2SH' && decoded.hash.length === 32
  }

  // Translate address from any address format into a specific format.
  toLegacyAddress (address) {`
  },
  {
    id: 'bch-js-transaction-builder-p2sh32',
    marker: `${MARKER_PREFIX} transaction-builder.p2sh32OutputScript`,
    file: 'node_modules/@psf/bch-js/src/transaction-builder.js',
    find: `  addOutput (scriptPubKey, amount) {
    try {
      this.transaction.addOutput(
        TransactionBuilder._address.toLegacyAddress(scriptPubKey),
        amount
      )
    } catch (error) {
      this.transaction.addOutput(scriptPubKey, amount)
    }
  }`,
    replace: `  addOutput (scriptPubKey, amount) {
    // ${MARKER_PREFIX} transaction-builder.p2sh32OutputScript
    // P2SH32 cash addresses can not be represented in legacy base58, so build
    // the locking script directly before trying the legacy address path.
    const p2sh32Script = TransactionBuilder.p2sh32OutputScript(scriptPubKey)
    if (p2sh32Script) {
      this.transaction.addOutput(p2sh32Script, amount)
      return
    }

    try {
      this.transaction.addOutput(
        TransactionBuilder._address.toLegacyAddress(scriptPubKey),
        amount
      )
    } catch (error) {
      this.transaction.addOutput(scriptPubKey, amount)
    }
  }

  // Build the P2SH32 locking script for a P2SH32 cash address, or return null
  // if the input is not a P2SH32 cash address.
  // Locking bytecode: OP_HASH256 <32-byte hash256> OP_EQUAL -> aa20<hash>87
  static p2sh32OutputScript (address) {
    if (typeof address !== 'string') return null
    if (
      !TransactionBuilder._address ||
      !TransactionBuilder._address.isP2SH32Address(address)
    ) {
      return null
    }

    const { hash } = TransactionBuilder._address._decodeCashAddress(address)

    return Buffer.concat([
      Buffer.from([0xaa, 0x20]),
      Buffer.from(hash),
      Buffer.from([0x87])
    ])
  }`
  },
  {
    id: 'minimal-slp-wallet-send-bch-p2sh32',
    marker: `${MARKER_PREFIX} send-bch.createTransaction`,
    file: 'node_modules/minimal-slp-wallet/lib/send-bch.js',
    find: `      // Add outputs
      outputs.forEach(receiver => {
        transactionBuilder.addOutput(
          this.bchjs.Address.toLegacyAddress(receiver.address),
          receiver.amountSat)
      })`,
    replace: `      // Add outputs
      // ${MARKER_PREFIX} send-bch.createTransaction
      // P2SH32 cash addresses have a 32-byte hash and can not be converted to
      // a legacy address. Pass them through unchanged; the TransactionBuilder
      // builds the P2SH32 locking script directly.
      outputs.forEach(receiver => {
        const address = this.bchjs.Address.isP2SH32Address(receiver.address)
          ? receiver.address
          : this.bchjs.Address.toLegacyAddress(receiver.address)

        transactionBuilder.addOutput(address, receiver.amountSat)
      })`
  }
]

function applyPatch (patch, { checkOnly }) {
  const filePath = path.join(REPO_ROOT, patch.file)

  let content
  try {
    content = fs.readFileSync(filePath, 'utf8')
  } catch (err) {
    throw new Error(
      `Patch ${patch.id}: could not read ${patch.file}: ${err.message}`
    )
  }

  if (content.includes(patch.marker)) return 'already applied'

  const occurrences = content.split(patch.find).length - 1
  if (occurrences !== 1) {
    throw new Error(
      `Patch ${patch.id}: expected to find target snippet exactly once in ` +
      `${patch.file}, found ${occurrences}. The dependency version may have ` +
      'changed; re-check patches/README.md before fixing.'
    )
  }

  if (checkOnly) return 'missing'

  const patched = content.replace(patch.find, patch.replace)
  fs.writeFileSync(filePath, patched)
  return 'applied'
}

function main () {
  const checkOnly = process.argv.includes('--check')
  let failed = false

  for (const patch of PATCHES) {
    try {
      const result = applyPatch(patch, { checkOnly })
      console.log(`[p2sh32-patch] ${patch.id}: ${result}`)
      if (checkOnly && result !== 'already applied') failed = true
    } catch (err) {
      console.error(`[p2sh32-patch] ERROR: ${err.message}`)
      failed = true
    }
  }

  if (failed) {
    console.error(
      '[p2sh32-patch] P2SH32 payment patches are NOT applied. ' +
      'Run: node patches/apply-patches.js'
    )
    process.exit(1)
  }
}

main()
