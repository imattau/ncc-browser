/** Decode sidecar media only after bounding its encoded response size. */
export function decodeBoundedBase64(encoded, maxBytes, decodeBase64) {
  if (typeof encoded !== 'string') throw new TypeError('The attachment data is not valid base64 text.')
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError('The attachment byte limit is invalid.')
  if (typeof decodeBase64 !== 'function') throw new TypeError('The attachment decoder is unavailable.')
  if (encoded.length > Math.ceil(maxBytes / 3) * 4) {
    throw new Error('The downloaded attachment exceeds the 25 MB limit.')
  }
  const plaintext = decodeBase64(encoded)
  if (!(plaintext instanceof Uint8Array)) throw new TypeError('The attachment decoder returned invalid data.')
  if (plaintext.byteLength > maxBytes) {
    plaintext.fill(0)
    throw new Error('The downloaded attachment exceeds the 25 MB limit.')
  }
  return plaintext
}
