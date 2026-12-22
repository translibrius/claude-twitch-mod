// The app can't say where a wrapped paragraph's last line ends, so a picture beside the text
// lands at the far edge. Handing the words over one by one lets the row wrap them itself, and
// the emote goes where the next word would.

// Whole words only, with the inline markup a chat reply uses. Anything else: undefined, not a guess
const PIECE = /^(?:[^\s*_~`[\]<>\\&|]|(`+)[^`]+\1|\[[^[\]]+\]\([^\s()]+\)|\*\*[^\s*_~`[\]<>\\&|]+\*\*|\*[^\s*_~`[\]<>\\&|]+\*)+$/
const MAX_WORDS = 150
const LINK = /\[([^[\]]+)\]\([^\s()]+\)/g
const MAX_WORD = 40 // as drawn, so without a link's address. One word can't break across lines, so a long `code span` would stick out

/** The paragraph as one markdown snippet per word, or undefined when it has to stay in one piece. */
export function flowWords(paragraph: string): string[] | undefined {
  if (paragraph.includes('\n')) return undefined
  const spread = paragraph.replace(/(`+)[^`]+\1|(\*\*?)(?=\S)([^*`]*[^*`\s])\2/g, (all, _tick, mark?: string, inner?: string) =>
    mark === undefined ? all : inner!.split(/\s+/).map(word => mark + word + mark).join(' '))
  const words = spread.match(/(?:(`+)[^`]+\1|\[[^[\]]+\]\([^\s()]+\)|\S)+/g) ?? []
  if (words.length > MAX_WORDS || words.some(word => word.replace(LINK, '$1').length > MAX_WORD || !PIECE.test(word))) return undefined
  // Alone, "-" or "1." would be a list and "#" a heading. A zero-width space in front keeps them
  // words. Spaces are entities, since a renderer trims real ones off the end
  return words.map(word => (/^[a-z*`[]/i.test(word) ? '' : '&#8203;') + word + '&nbsp;')
}
