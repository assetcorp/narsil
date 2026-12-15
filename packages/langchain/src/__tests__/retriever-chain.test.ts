import { TARGET_STARTERS, type Target } from '@delali/narsil-vector-store-shared/testing'
import type { DocumentInterface } from '@langchain/core/documents'
import { Document } from '@langchain/core/documents'
import { StringOutputParser } from '@langchain/core/output_parsers'
import { ChatPromptTemplate } from '@langchain/core/prompts'
import { RunnableLambda, RunnablePassthrough, RunnableSequence } from '@langchain/core/runnables'
import { FakeListChatModel } from '@langchain/core/utils/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NarsilVectorStore } from '../index'
import { TableEmbeddings } from './table-embeddings'

const PASSAGES: Array<[string, number[], Record<string, unknown>]> = [
  ['Refunds reach the original card within five working days.', [1, 0, 0, 0], { source: 'billing' }],
  ['A refund for a gift card arrives as store credit.', [0.9, 0.3, 0, 0], { source: 'billing' }],
  ['Reset a password from the sign-in page.', [0, 1, 0, 0], { source: 'accounts' }],
  ['Refund requests from the old billing system are archived.', [0.95, 0.1, 0, 0.2], { source: 'archive' }],
  ['Two-factor codes expire after thirty seconds.', [0, 0.8, 0.6, 0], { source: 'accounts' }],
]
const QUESTION = 'How long does a refund take?'
const ADDED = 'Refunds to a bank transfer take ten working days.'

function joined(documents: DocumentInterface[]): string {
  return documents.map(document => document.pageContent).join('\n')
}

describe.each(TARGET_STARTERS)('a LangChain.js retriever chain over the %s', (_name, start) => {
  let target: Target

  beforeAll(async () => {
    target = await start({ workers: { enabled: false } })
  })

  afterAll(async () => {
    await target.stop()
  })

  it('answers from the nearest passages, and from a passage that the retriever writes later', async () => {
    const embeddings = new TableEmbeddings(
      new Map([
        ...PASSAGES.map(([text, vector]) => [text, vector] as [string, number[]]),
        [QUESTION, [1, 0.05, 0, 0]],
        [ADDED, [0.99, 0.02, 0, 0]],
      ]),
    )
    const store = await NarsilVectorStore.fromTexts(
      PASSAGES.map(([text]) => text),
      PASSAGES.map(([, , metadata]) => metadata),
      embeddings,
      { narsil: target.narsil, indexName: 'help-centre', metadataSchema: { source: 'verbatim' } },
    )
    const retriever = store.asRetriever({ k: 2, filter: { fields: { source: { eq: 'billing' } } } })
    const prompts: string[] = []
    const chain = RunnableSequence.from([
      { context: retriever.pipe(joined), question: new RunnablePassthrough() },
      ChatPromptTemplate.fromTemplate('Context:\n{context}\n\nQuestion: {question}'),
      RunnableLambda.from(prompt => {
        prompts.push(prompt.toString())
        return prompt
      }),
      new FakeListChatModel({ responses: ['Five working days.', 'Ten working days for a transfer.'] }),
      new StringOutputParser(),
    ])

    await expect(chain.invoke(QUESTION)).resolves.toBe('Five working days.')
    expect(prompts[0]).toContain(`${PASSAGES[0]?.[0]}\n${PASSAGES[1]?.[0]}`)
    expect(prompts[0]).not.toContain(PASSAGES[3]?.[0])

    await retriever.addDocuments([new Document({ pageContent: ADDED, metadata: { source: 'billing' } })])
    await expect(chain.invoke(QUESTION)).resolves.toBe('Ten working days for a transfer.')
    expect(prompts[1]).toContain(`${ADDED}\n${PASSAGES[0]?.[0]}`)
  })
})
