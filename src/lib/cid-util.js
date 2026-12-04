/*
  Small, dependency-free helpers for deriving an IPFS CIDv1 (raw, sha2-256,
  base32) from file bytes.

  The ipfs-file-stager and ipfs-file-pin-service deal in CIDv1 raw CIDs, which
  look like 'bafkrei...'. Being able to derive the CID locally lets the CLI ask
  the pin-service whether a file is already claimed BEFORE uploading it, so a
  retry does not re-stage (or re-pay for) the same content.

  CID layout (multibase 'b' + base32 of a multihash):
    version        0x01        (CIDv1)
    codec          0x55        (raw)
    multihash code 0x12        (sha2-256)
    digest length  0x20        (32 bytes)
    digest         sha256(bytes)

  Reference: https://github.com/multiformats/cid and the skill's worked
  example: the file `c8-trial-note.txt` from the PSFFPP trial run hashes to
  bafkreicpvbqns2yykpxzz4iom2bteaajh4qkddu22hkcfxvvn5swf364qe.
*/

// node:crypto is used for sha256. The base32 encoder below is tiny, so this
// avoids pulling in another dependency just to render a CID.
import crypto from 'node:crypto'
import fs from 'node:fs'

// RFC 4648 base32, lower case, as used by multibase 'b' (CIDv1 strings).
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

// Byte layout of the CIDv1 raw sha2-256 multihash prefix.
const CIDV1_RAW_SHA256_PREFIX = [0x01, 0x55, 0x12, 0x20]

// Encode a Buffer/Uint8Array as lower-case, unpadded base32.
function base32Encode (bytes) {
  const input = Buffer.from(bytes)

  let value = 0
  let bits = 0
  let output = ''

  for (const byte of input) {
    value = (value << 8) | byte
    bits += 8

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }

  // Pad any leftover bits with zeros to complete the final base32 character.
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }

  return output
}

// Derive the CIDv1 raw sha2-256 CID for a Buffer/Uint8Array of file bytes.
function deriveCidFromBytes (bytes) {
  const digest = crypto.createHash('sha256').update(Buffer.from(bytes)).digest()
  const multihash = Buffer.concat([
    Buffer.from(CIDV1_RAW_SHA256_PREFIX),
    digest
  ])

  return 'b' + base32Encode(multihash)
}

// Derive the CIDv1 raw sha2-256 CID for a file on disk.
function deriveCidFromFile (filePath) {
  return deriveCidFromBytes(fs.readFileSync(filePath))
}

export { base32Encode, deriveCidFromBytes, deriveCidFromFile }

export default { base32Encode, deriveCidFromBytes, deriveCidFromFile }
