import { MAX_DEPTH } from './constants'

export function uniqueKeys(json: string): boolean {
  const stack: Array<Set<string> | null> = []
  for (let at = 0; at < json.length; at++) {
    const c = json[at]
    if (c === '{' || c === '[') {
      if (stack.length >= MAX_DEPTH) return false
      stack.push(c === '{' ? new Set() : null)
    } else if (c === '}' || c === ']') stack.pop()
    else if (c === '"') {
      const start = at
      while (++at < json.length && json[at] !== '"') if (json[at] === '\\') at++
      let next = at + 1
      while (next < json.length && /\s/.test(json[next])) next++
      if (json[next] !== ':') continue
      const keys = stack.at(-1)
      const key: string = JSON.parse(json.slice(start, at + 1))
      if (!keys || keys.has(key)) return false
      keys.add(key)
    }
  }
  return stack.length === 0
}
