// Finds the PNGs inside TwitchEmotes.ttf. The font is the one file every install has:
// strikes/ only exists where emotefont.py ran. Layout is what build_font writes, a single
// CBLC index subtable of format 1 over image format 17:
// https://learn.microsoft.com/typography/opentype/spec/cblc

/** Where a table sits in the font, from the first bytes of the file. */
export function findTable(head: Uint8Array, tag: string): { offset: number; length: number } {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  for (let i = 0, at = 12; i < view.getUint16(4); i++, at += 16) {
    if (String.fromCharCode(...head.subarray(at, at + 4)) === tag) return { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) }
  }
  throw new Error(`no ${tag} table`)
}

/** Maps an emote's glyph character to where its PNG sits in the CBDT table. */
export function strikeLookup(cblc: Uint8Array): (glyph: string) => { offset: number; length: number } | undefined {
  const view = new DataView(cblc.buffer, cblc.byteOffset, cblc.byteLength)
  const array = view.getUint32(8) // first BitmapSize record: indexSubTableArrayOffset
  const first = view.getUint16(array)
  const last = view.getUint16(array + 2)
  const sub = array + view.getUint32(array + 4)
  if (view.getUint16(sub) !== 1 || view.getUint16(sub + 2) !== 17) throw new Error('not a font emotefont.py built')
  const images = view.getUint32(sub + 4)
  return glyph => {
    const id = glyph.codePointAt(0)! - 0x100000 + 1 // 0 is .notdef
    if (id < first || id > last) return undefined
    const at = sub + 8 + 4 * (id - first)
    // Format 17 puts 5 bytes of metrics and a uint32 length ahead of the PNG
    const offset = view.getUint32(at) + 9
    return { offset: images + offset, length: view.getUint32(at + 4) - offset }
  }
}
