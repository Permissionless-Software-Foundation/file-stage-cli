/*
  Unit tests for the CIDv1 (raw sha2-256) derivation helpers.
*/

// Global npm libraries
import { assert } from 'chai'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Local libraries
import CidUtil, {
  base32Encode,
  deriveCidFromBytes,
  deriveCidFromFile
} from '../../../src/lib/cid-util.js'

// Known-good vector from the live PSFFPP v2 trial record:
//   CID      bafkreicpvbqns2yykpxzz4iom2bteaajh4qkddu22hkcfxvvn5swf364qe
//   filename c8-trial-note.txt
//   sha256   4fa860d96b1853ef9cf10e66833200093f20a18e9ad1d422deb56f6562efdc81
//   size     145 bytes
// The bytes below (including the trailing newline) reproduce it exactly.
const KNOWN_CID = 'bafkreicpvbqns2yykpxzz4iom2bteaajh4qkddu22hkcfxvvn5swf364qe'
const KNOWN_SHA256 = '4fa860d96b1853ef9cf10e66833200093f20a18e9ad1d422deb56f6562efdc81'
const KNOWN_CONTENT =
  'C8 hands-on trial — file-stage-cli fresh-user run\n' +
  'Date: 2026-12-03\n' +
  'Wallet: c8block\n' +
  'Purpose: validate the public PSFFPP v2 pin path end to end.\n'

// CIDv1 raw sha2-256 for an empty payload (well-known IPFS vector).
const EMPTY_CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'

describe('#cid-util', () => {
  describe('#deriveCidFromBytes()', () => {
    it('should reproduce a known real CIDv1 raw sha2-256 CID', () => {
      const bytes = Buffer.from(KNOWN_CONTENT, 'utf8')

      // Sanity-check the vector itself before trusting the derivation.
      assert.equal(bytes.length, 145)
      assert.equal(
        crypto.createHash('sha256').update(bytes).digest('hex'),
        KNOWN_SHA256
      )

      assert.equal(deriveCidFromBytes(bytes), KNOWN_CID)
    })

    it('should reproduce the empty-payload CID', () => {
      assert.equal(deriveCidFromBytes(Buffer.alloc(0)), EMPTY_CID)
    })

    it('should be exposed on the default export', () => {
      assert.equal(
        CidUtil.deriveCidFromBytes(Buffer.from(KNOWN_CONTENT, 'utf8')),
        KNOWN_CID
      )
    })
  })

  describe('#base32Encode()', () => {
    it('should encode the multihash part of a known CID', () => {
      const multihash = Buffer.from(
        '01551220' + KNOWN_SHA256,
        'hex'
      )

      assert.equal('b' + base32Encode(multihash), KNOWN_CID)
    })
  })

  describe('#deriveCidFromFile()', () => {
    it('should derive the CID from the exact file bytes', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cid-util-'))
      const filePath = path.join(tmpDir, 'c8-trial-note.txt')

      try {
        fs.writeFileSync(filePath, KNOWN_CONTENT)

        assert.equal(deriveCidFromFile(filePath), KNOWN_CID)
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })
})
