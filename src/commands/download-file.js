/*
  Download a file pinned to the PSFFPP network, given its CID.

  The file is read from the ipfs-file-pin-service instance configured in
  config.pinService. The file must have a valid Pin Claim and must already be
  pinned by that service.
*/

// Global npm libraries
import axios from 'axios'
import config from '../../config/index.js'
import fs from 'fs'

// Local libraries
import {
  describeRequestError,
  PUBLIC_PIN_SERVICE_URL
} from '../lib/request-error.js'

// Hack to get __dirname back.
// https://blog.logrocket.com/alternatives-dirname-node-js-es-modules/
import * as url from 'url'
const __dirname = url.fileURLToPath(new URL('.', import.meta.url))

class DownloadFile {
  constructor () {
    // Encapsulate Dependencies
    this.axios = axios
    this.config = config
    this.fs = fs

    this.run = this.run.bind(this)
    this.getInfo = this.getInfo.bind(this)
    this.validateFlags = this.validateFlags.bind(this)
    this.downloadFile = this.downloadFile.bind(this)
    this.writeStreamError = this.writeStreamError.bind(this)
    this.writeStreamFinished = this.writeStreamFinished.bind(this)
    this.requestError = this.requestError.bind(this)
  }

  async run (flags = {}) {
    this.validateFlags(flags)

    const fileInfo = await this.getInfo(flags)

    const { filename } = fileInfo

    await this.downloadFile({ filename, flags })

    return true
  }

  // Download the file from the ipfs-file-pin-service IPFS node. It is
  // connected to the pinned content, so it can serve the file over HTTP as a
  // readable stream.
  async downloadFile (inObj = {}) {
    const { filename, flags } = inObj

    // Open the file for writing.
    const filePath = `${__dirname}../../files/${filename}`
    const writableStream = this.fs.createWriteStream(filePath)
    writableStream.on('error', this.writeStreamError)
    writableStream.on('finish', this.writeStreamFinished)

    // Get the readable stream for the file.
    const downloadUrl = `${this.config.pinService}/ipfs/download/${flags.cid}`
    let result
    try {
      result = await this.axios.get(downloadUrl, { responseType: 'stream' })
    } catch (err) {
      throw this.requestError(downloadUrl, err)
    }
    const fileReadStream = result.data

    for await (const buf of fileReadStream) {
      writableStream.write(buf)
    }
    writableStream.end()

    console.log(
      `...download complete. File ${filename} saved to the files directory.`
    )

    return true
  }

  writeStreamError (error) {
    console.log(
      `An error occured while writing to the file. Error: ${error.message}`
    )

    return true
  }

  writeStreamFinished () {
    console.log('File has finished downloading.')

    return true
  }

  // Get the pin status (metadata) of a file from the pin-service.
  async getInfo (flags = {}) {
    const url = `${this.config.pinService}/ipfs/pin-status/${flags.cid}`

    let response
    try {
      response = await this.axios.get(url)
    } catch (err) {
      throw this.requestError(url, err)
    }

    const { data } = response

    // The pin-service returns the pin model for the CID. It is empty if the
    // CID has never been claimed.
    if (!data || !data.cid) {
      throw new Error(`CID ${flags.cid} not found!`)
    }

    // Only files that have actually been pinned can be downloaded.
    if (data.dataPinned === false) {
      throw new Error(
        `CID ${flags.cid} has not been pinned yet. Check pin-status and try again later.`
      )
    }

    return data
  }

  // Turn a failed request into an error that names the cause, PIN_SERVICE_URL,
  // its current value and the public pin-service.
  requestError (url, err) {
    return describeRequestError({
      url,
      err,
      serviceName: 'ipfs-file-pin-service',
      envVar: 'PIN_SERVICE_URL',
      currentUrl: this.config.pinService,
      publicUrl: PUBLIC_PIN_SERVICE_URL
    })
  }

  // Validate the command line flags.
  validateFlags (flags = {}) {
    const cid = flags.cid
    if (!cid || cid === '') {
      throw new Error('You must specify a CID with the -c flag.')
    }

    return true
  }
}

export default DownloadFile
