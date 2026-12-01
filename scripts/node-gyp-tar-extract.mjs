import { pipeline } from 'node:stream/promises'

// tar 8 extract() reads `file` or `input`. node-gyp 12 pipes a download into
// the stream that tar 7 returned. Collect the hashed bytes and pass them as
// `input`. The checksum transform still sees every byte.
export async function extractHashedDownload(body, shaSum, tar, options) {
  const chunks = []
  await pipeline(body, shaSum, async function (source) {
    for await (const chunk of source) chunks.push(chunk)
  })
  await tar.extract({
    input: Buffer.concat(chunks),
    strip: options.strip,
    cwd: options.cwd,
    filter: options.filter,
    onwarn: options.onwarn
  })
}
