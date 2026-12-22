import type { Elements } from 'claude-code'

import type { Block } from './blocks'
import { flowWords } from './flow'

// Shorter than this fits on one line nearly everywhere, and stays one piece: nicer to select and copy
const MAY_WRAP = 50

/** Paragraphs with their emotes after the last word. `pngs` has the base64 of every emote in `blocks`. */
export function drawBlocks({ Box, Image, Markdown }: Elements['desktop'], blocks: readonly Block[], pngs: ReadonlyMap<string, string>) {
  const picture = (name: string) => (
    <Box flexShrink={0}>
      <Image source={{ png: pngs.get(name)! }} columns={3} rows={1} alt={name} />
    </Box>
  )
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
