import type { Elements } from 'claude-code'

import type { Block } from './blocks'
import { flowWords } from './flow'

// Shorter than this fits on one line nearly everywhere, and stays one piece: nicer to select and copy
const MAY_WRAP = 50

export type Strip = { webp: string; frames: number; ms: number }

const FRAME = 44 // STRIP_PX in emotefont.py
const SIZE = 22 // CSS px, about what the still picture gets
const MAX_CHARS = 100_000 // what the app takes in one drawing

/** A window one frame wide over the strip, which jumps along a frame at a time. */
export function stripSvg({ webp, frames, ms }: Strip): string {
  const width = FRAME * frames
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FRAME} ${FRAME}" width="${SIZE}" height="${SIZE}"><style>` +
    `@keyframes play{to{transform:translateX(-${width}px)}}g{animation:play ${ms}ms steps(${frames}) infinite}` +
    `@media (prefers-reduced-motion:reduce){g{animation:none}}</style>` +
    `<g><image href="data:image/webp;base64,${webp}" width="${width}" height="${FRAME}"/></g></svg>`
  )
}

/** Paragraphs with their emotes after the last word. `pngs` has the base64 of every emote in `blocks`. */
export function drawBlocks({ Box, Image, Markdown, Svg }: Elements['desktop'], blocks: readonly Block[], pngs: ReadonlyMap<string, string>, strips: ReadonlyMap<string, Strip>) {
  // Words are drawn with an entity or two around them, hence the generous share for text
  let room = MAX_CHARS - blocks.reduce((sum, { text }) => sum + text.length * 3, 0)
  const picture = (name: string) => {
    const strip = strips.get(name)
    const svg = strip && stripSvg(strip)
    const moves = svg !== undefined && svg.length < room
    if (moves) room -= svg.length
    return (
      <Box flexShrink={0}>
        {moves ? <Svg source={svg} alt={name} width={SIZE} height={SIZE} /> : <Image source={{ png: pngs.get(name)! }} columns={3} rows={1} alt={name} />}
      </Box>
    )
  }
  const paragraph = ({ text, emotes }: Block) => {
    if (emotes.length === 0) return <Markdown text={text} />
    const words = text.length > MAY_WRAP ? flowWords(text) : undefined
    if (words !== undefined) {
      return (
        <Box flexDirection="row" flexWrap="wrap" alignItems="flex-end">
          {words.map(word => (
            <Markdown text={word} />
          ))}
          {emotes.map(picture)}
        </Box>
      )
    }
    return (
      <Box flexDirection="row" alignItems="flex-end" columnGap={1}>
        {text !== '' && (
          <Box flexShrink={1} minWidth={0}>
            <Markdown text={text} />
          </Box>
        )}
        {emotes.map(picture)}
      </Box>
    )
  }
  return (
    <Box flexDirection="column" gap="md">
      {blocks.map(paragraph)}
    </Box>
  )
}
