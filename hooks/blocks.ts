// The app draws pictures as blocks, never inside a sentence. So the only emotes that become
// pictures are the ones ending a top-level paragraph, and the message is cut around those
// paragraphs. Everything here errs on the side of not cutting: an uncut emote is still
// readable as a name, half a code fence is not.

/** `emotes` go right after `text`, which is empty for a paragraph of nothing but emotes. */
export type Block = { text: string; emotes: string[] }

// A line that makes its run something other than a plain paragraph: indentation (maybe list
// content), quote, heading, list item, table row, setext underline / table delimiter, rule
const CONSTRUCT = /^(?:\s|>|#{1,6}(?:\s|$)|[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$)|\||[\s|:=-]+$|(?:[*_]\s*){3,}$)/
const HEADING = /^#{1,6}(?:\s|$)/
// Link definitions and raw HTML reach across blank lines, so a message with either stays whole
const FAR_REACHING = /^[\s>*+-]*(?:\[[^\]]+\]:|<(?:[!?/]|[a-z][a-z0-9-]*(?:[\s/>]|$)))/i

function cutTail(paragraph: string, isEmote: (name: string) => boolean): Block {
  const emotes: string[] = []
  let text = paragraph.trimEnd()
  for (;;) {
    const word = /\S+$/.exec(text)?.[0]
    if (word === undefined || !isEmote(word)) return { text, emotes }
    emotes.unshift(word)
    // A backslash before the newline is a hard break; with nothing after it, it would show
    text = text.slice(0, -word.length).replace(/(?:\\?\n|[ \t])+$/, '')
  }
}

/** The message in drawing order, or undefined when no emote ends a paragraph. */
export function splitBlocks(markdown: string, isEmote: (name: string) => boolean): Block[] | undefined {
  const lines = markdown.split('\n')
  const blocks: Block[] = []
  let from = 0 // first line not in `blocks` yet
  let start = 0 // first line of the current run of non-blank lines
  let fence: { mark: string; indent: number } | undefined

  const endRun = (end: number) => {
    const run = lines.slice(start, end)
    const tail = cutTail(run.join('\n'), isEmote)
    // The cut text is checked too: "a\n= KEKW" must not turn into a heading
    if (tail.emotes.length === 0 || [...run, ...tail.text.split('\n')].some(line => CONSTRUCT.test(line))) return
    const before = lines.slice(from, start).join('\n')
    if (before.trim() !== '') blocks.push({ text: before, emotes: [] })
    blocks.push(tail)
    from = end
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (fence !== undefined) {
      // Whether this still belongs to an indented fence depends on the list around it. Not guessing
      if (fence.indent > 0 && /^\S/.test(line)) return undefined
      const close = /^( *)(`{3,}|~{3,})\s*$/.exec(line)
      const indent = close?.[1]!.length ?? 0
      if (close !== null && (fence.indent === 0 ? indent <= 3 : indent === fence.indent) && close[2]!.startsWith(fence.mark)) {
        // After an indented one `start` stays put: the indentation in the run then rules it out
        if (fence.indent === 0) start = i + 1
        fence = undefined
      }
      continue
    }
    const open = /^(\s*)(`{3,}(?!.*`)|~{3,})/.exec(line)
    if (open !== null) {
      fence = { mark: open[2]!, indent: open[1]!.length }
      if (fence.indent === 0) endRun(i)
    } else if (FAR_REACHING.test(line)) {
      return undefined
    } else if (line.trim() === '' || HEADING.test(line)) {
      endRun(i)
      start = i + 1
    }
  }
  if (fence === undefined) endRun(lines.length)
  if (blocks.length === 0) return undefined
  const rest = lines.slice(from).join('\n')
  if (rest.trim() !== '') blocks.push({ text: rest, emotes: [] })
  return blocks
}
