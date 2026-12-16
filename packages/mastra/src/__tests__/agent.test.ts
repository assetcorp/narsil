import { storedDocuments, TARGET_STARTERS, type Target } from '@delali/narsil-vector-store-shared/testing'
import { Agent } from '@mastra/core/agent'
import { InMemoryStore } from '@mastra/core/storage'
import { createMockModel } from '@mastra/core/test-utils/llm-mock'
import type { MastraEmbeddingModel } from '@mastra/core/vector'
import { Memory } from '@mastra/memory'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NarsilVector } from '../index'

const EMBEDDING_DIMENSION = 64
const MEMORY_INDEX = `memory_messages_${EMBEDDING_DIMENSION}`

function wordVector(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSION).fill(0)
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    let bucket = 0
    for (const character of word) bucket = (bucket * 31 + character.charCodeAt(0)) % EMBEDDING_DIMENSION
    vector[bucket] = (vector[bucket] ?? 0) + 1
  }
  return vector
}

const wordEmbedder: MastraEmbeddingModel<string> = {
  specificationVersion: 'v2',
  provider: 'narsil-tests',
  modelId: 'word-buckets',
  maxEmbeddingsPerCall: 100,
  supportsParallelCalls: true,
  doEmbed: async ({ values }) => ({ embeddings: values.map(wordVector) }),
}

describe.each(TARGET_STARTERS)('a Mastra agent whose memory recalls through the %s', (_name, start) => {
  let target: Target

  beforeAll(async () => {
    target = await start({ workers: { enabled: false } })
  })

  afterAll(async () => {
    await target.stop()
  })

  it('writes each message to Narsil and recalls an earlier conversation into the prompt', async () => {
    const prompts: string[] = []
    const capture = (props: unknown) => prompts.push(JSON.stringify((props as { prompt: unknown }).prompt))
    const memory = new Memory({
      storage: new InMemoryStore(),
      vector: new NarsilVector({ id: 'agent-memory', narsil: target.narsil }),
      embedder: wordEmbedder,
      options: { lastMessages: 5, semanticRecall: { topK: 2, messageRange: 0, scope: 'resource' } },
    })
    const agent = new Agent({
      id: 'assistant',
      name: 'assistant',
      instructions: 'Answer from what the person told you.',
      model: createMockModel({ mockText: 'Noted.', spyGenerate: capture, spyStream: capture }),
      memory,
    })

    await agent.generate('My cat is called Pixel and she sleeps on the piano', {
      memory: { thread: 'first-conversation', resource: 'person-1' },
    })
    await agent.generate('What is my cat called?', {
      memory: { thread: 'second-conversation', resource: 'person-1' },
    })
    await memory.settled()

    const stored = await storedDocuments(target.engine, MEMORY_INDEX)
    const texts = stored.map(([, document]) => (document.metadata as { content?: string }).content)
    expect(texts).toContain('My cat is called Pixel and she sleeps on the piano')
    expect(
      stored.every(([, document]) => (document.metadata as { resource_id?: string }).resource_id === 'person-1'),
    ).toBe(true)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('Pixel')
  })
})
