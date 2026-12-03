/*
  Upload a file from the files/ directory to ipfs-file-stager (staging).

  Staging makes the content (CID) available on an IPFS node so that the
  pin-service can find it when the Pin Claim is processed. Staging is free; the
  pin itself is paid for in BCH (see pin-quote / pin-claim-file).
*/

// Global npm libraries
import axios from 'axios'
import config from '../../config/index.js'
import fs from 'fs'
import FormData from 'form-data'

// Local libraries
import { PUBLIC_STAGE_SERVICE_URL } from '../lib/request-error.js'

// Hack to get __dirname back.
// https://blog.logrocket.com/alternatives-dirname-node-js-es-modules/
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

// Matches ipfs-file-stager max upload size (see ipfs-use-cases.js/upload).
const MAX_UPLOAD_BYTES = 100 * 1000 * 1000

class IPFSFileUpload {
  constructor () {
    // Encapsulate Dependencies
    this.axios = axios
    this.config = config
    this.fs = fs

    this.run = this.run.bind(this)
    this.fileUpload = this.fileUpload.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
  }

  async run (flags = {}) {
    this.validateFlags(flags)

    const result = await this.fileUpload(flags)

    console.log(result)

    return true
  }

  async fileUpload (flags = {}) {
    const filePath = `${__dirname}../../files/${flags.filename}`

    if (!this.fs.existsSync(filePath)) {
      throw new Error('File not found: ' + filePath)
    }

    const formData = new FormData()

    const axiosConfig = {
      headers: formData.getHeaders(),
      maxContentLength: MAX_UPLOAD_BYTES,
      maxBodyLength: MAX_UPLOAD_BYTES
    }
    formData.append('file', this.fs.createReadStream(filePath), flags.filename)

    let response
    try {
      response = await this.axios.post(
        `${this.config.stageService}/ipfs/upload`,
        formData,
        axiosConfig
      )
    } catch (err) {
      // Name the stager and STAGE_SERVICE_URL: a staging failure must not be
      // mistaken for a pin or payment failure. Include the underlying cause
      // even when axios did not supply a message.
      const cause = err.code && !String(err.message || '').includes(err.code)
        ? `${err.code}: ${err.message || 'no response'}`
        : (err.message || err.code || String(err))

      throw new Error(
        `Could not reach the ipfs-file-stager at ${this.config.stageService} to stage the file: ${cause}. ` +
        'Check STAGE_SERVICE_URL and that the stager is running. ' +
        `The public stager is ${PUBLIC_STAGE_SERVICE_URL}.`
      )
    }
    const { data } = response

    if (!data.success) {
      throw new Error(
        `The ipfs-file-stager at ${this.config.stageService} rejected the upload: ${data.message || 'Upload failed'}`
      )
    }

    return data
  }

  // Validate the command line flags.
  validateFlags (flags = {}) {
    const filename = flags.filename
    if (!filename || filename === '') {
      throw new Error('You must specify a filename with the -f flag.')
    }

    return true
  }
}

export default IPFSFileUpload
