// Copyright © 2026 Robert Jackson
// SPDX-License-Identifier: MIT
import { requireTq8Bytes } from './signing.ts'

/** A transport failure from before anything reached LoTW; its message says so. */
export class LotwNotSentError extends Error {}

/** An upload transport error with a diagnostic safe to show in HaLo. */
export class LotwUploadTransportError extends Error {}

/** A lost connection or timeout, not a redirect or a local refusal. */
export class LotwNetworkError extends LotwUploadTransportError {}

export type LotwUploadResult =
  | { state: 'queued' }
  | { state: 'rejected'; message?: string }
  | { state: 'unknown'; detail: string }

export interface LotwUploadRequest {
  url: 'https://lotw.arrl.org/lotw/upload'
  method: 'POST'
  redirect: 'error'
  headers: { 'Content-Type': string }
  body: Uint8Array
  timeout: number
}

export type LotwUploadTransport = (
  request: LotwUploadRequest,
) => Promise<{ status: number; body: string }>

const ENDPOINT = 'https://lotw.arrl.org/lotw/upload'
const BOUNDARY_PREFIX = '----Ham2KLogUpload'
const MAX_RESPONSE_LENGTH = 64 * 1024

function ascii(value: string): Uint8Array {
  return Uint8Array.from(value, (character) => character.charCodeAt(0))
}

function hasBytes(body: Uint8Array, needle: Uint8Array): boolean {
  let offset = body.indexOf(needle[0])
  while (offset !== -1 && offset + needle.length <= body.length) {
    if (needle.every((byte, index) => body[offset + index] === byte)) return true
    offset = body.indexOf(needle[0], offset + 1)
  }
  return false
}

function multipart(tq8: Uint8Array, filename: string): Pick<LotwUploadRequest, 'headers' | 'body'> {
  if (!/^[A-Za-z0-9_-]+\.tq8$/.test(filename)) throw new Error('Invalid LoTW filename')
  let attempt = 0
  let boundary = `${BOUNDARY_PREFIX}${attempt}`
  while (hasBytes(tq8, ascii(boundary))) {
    attempt += 1
    if (attempt >= 32) throw new Error('Unable to delimit the LoTW multipart payload')
    boundary = `${BOUNDARY_PREFIX}${attempt}`
  }
  const header = ascii(
    `--${boundary}\r\nContent-Disposition: form-data; name="upfile"; filename="${filename}"\r\n` +
      'Content-Type: application/octet-stream\r\n\r\n',
  )
  const footer = ascii(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array(header.length + tq8.length + footer.length)
  body.set(header)
  body.set(tq8, header.length)
  body.set(footer, header.length + tq8.length)
  return { headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body }
}

const MAX_MESSAGE_LENGTH = 200

/**
 * LoTW's own words on a rejection, from the comment TQSL reads them from
 * (`<!-- .UPLMESSAGE. … -->`). Markup is dropped and only printable ASCII
 * is kept, capped in length: the text lands in an operator-facing message.
 */
function rejectionMessage(body: string): string | undefined {
  const matches = [...body.matchAll(/<!--\s*\.UPLMESSAGE\.\s*([\s\S]*?)\s*-->/gi)]
  if (matches.length !== 1) return undefined
  const text = matches[0][1]
    .replace(/<[^>]*>/g, ' ')
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return undefined
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : text
}

export function parseLotwUploadResponse(status: number, body: string): LotwUploadResult {
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    return { state: 'unknown', detail: 'Invalid HTTP status' }
  }
  const httpStatus = `HTTP ${status}`
  if (status < 200 || status >= 300) return { state: 'unknown', detail: httpStatus }
  if (body.length > MAX_RESPONSE_LENGTH) {
    return { state: 'unknown', detail: `${httpStatus} with a response over the size limit` }
  }

  const matches = [...body.matchAll(/<!--\s*\.UPL\.\s+([\s\S]*?)\s*-->/gi)]
  if (matches.length === 0) {
    return { state: 'unknown', detail: `${httpStatus} with no LoTW acknowledgement` }
  }
  if (matches.length > 1) {
    return { state: 'unknown', detail: `${httpStatus} with multiple LoTW acknowledgements` }
  }

  const result = matches[0][1].trim().toLowerCase()
  if (result === 'accepted') return { state: 'queued' }
  if (result === 'rejected') {
    const message = rejectionMessage(body)
    return message === undefined ? { state: 'rejected' } : { state: 'rejected', message }
  }
  return { state: 'unknown', detail: `${httpStatus} with an unrecognized LoTW acknowledgement` }
}

export async function uploadLotwTq8(
  tq8: Uint8Array,
  filename: string,
  transport: LotwUploadTransport,
  timeLeft: () => number,
): Promise<LotwUploadResult> {
  requireTq8Bytes(tq8)
  // LoTW recognizes a duplicate by the signed file's MD5. Retry once from
  // the same bytes, never by signing the contacts or compressing them again.
  const request: Omit<LotwUploadRequest, 'timeout'> = {
    ...multipart(tq8, filename),
    url: ENDPOINT,
    method: 'POST',
    redirect: 'error',
  }
  let firstFailure: LotwUploadResult | undefined
  for (;;) {
    try {
      // The host sets a body-size-aware timeout. Clamp it only to the time
      // left in this push, including on a second attempt.
      const { status, body } = await transport({ ...request, timeout: Math.floor(timeLeft()) })
      const result = parseLotwUploadResponse(status, body)
      // A refusal of the retry does not tell us whether the first POST landed.
      if (firstFailure && result.state === 'rejected') return firstFailure
      if (
        firstFailure ||
        ![500, 502, 503, 504].includes(status) ||
        body.length > MAX_RESPONSE_LENGTH ||
        /\.UPL\./i.test(body)
      ) {
        return result
      }
      firstFailure = result
    } catch (error) {
      if (error instanceof LotwNotSentError) {
        // The retry may have run out of time, but the first POST went out.
        if (firstFailure) return firstFailure
        throw error
      }
      const detail =
        error instanceof LotwUploadTransportError ? error.message : 'Upload request failed'
      const result: LotwUploadResult = { state: 'unknown', detail }
      if (firstFailure || !(error instanceof LotwNetworkError)) return result
      firstFailure = result
    }
  }
}
