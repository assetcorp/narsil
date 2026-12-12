import assert from 'node:assert/strict'

interface Schema {
  $ref?: string
  properties: Record<string, Schema>
  items: Schema
  required?: string[]
  anyOf: Schema[]
  type?: string
}

function indexed(schema: Schema) {
  return {
    ...schema,
    properties: { ...schema.properties, index: { type: 'string' } },
    required: [...(schema.required ?? []), 'index'],
  }
}

export function assertSearchParity(document: { components: { schemas: Record<string, Schema> } }) {
  const schemas = document.components.schemas
  function reference(name: string) {
    assert.ok(Object.hasOwn(schemas, name), `Missing ${name}`)
    return { $ref: `#/components/schemas/${name}` }
  }
  const [independent, merged] = schemas.HttpMultiQuery.anyOf
  assert.deepEqual(independent.properties.searches.items.properties.query, reference('HttpQueryParams'))
  assert.deepEqual(merged.properties.searches.items, reference('MergeTarget'))
  assert.deepEqual(merged.properties.merge, reference('HttpMergeOptions'))
  const [page, list] = schemas.HttpMultiResult.anyOf
  assert.deepEqual(page, reference('HttpMergedResult'))
  const [success] = list.properties.results.items.anyOf
  assert.deepEqual(success.properties.result, reference('HttpQueryResult'))
  assert.ok(success.required?.includes('result'))
  const local = schemas.MergeTarget.properties.query
  const global = schemas.HttpMergeOptions
  const { ranking, k, pinned, ...options } = global.properties
  assert.ok(ranking && k && pinned)
  for (const field of Object.keys(local.properties)) {
    assert.ok(!Object.hasOwn(global.properties, field), `Duplicate multi-search option ${field}`)
  }
  const single = schemas.HttpQueryParams
  assert.deepEqual(pinned, { ...single.properties.pinned, items: indexed(single.properties.pinned.items) })
  assert.deepEqual({ ...local.properties, ...options, pinned: single.properties.pinned }, single.properties)
  assert.deepEqual([...(local.required ?? []), ...(global.required ?? [])].sort(), [...(single.required ?? [])].sort())
  assert.deepEqual(schemas.HttpIndexedHit, indexed(schemas.HttpHit))
  const result = schemas.HttpQueryResult
  const group = schemas.HttpGroupResult
  const hits = { ...result.properties.hits, items: reference('HttpIndexedHit') }
  assert.deepEqual(group.properties.hits, result.properties.hits)
  const groups = { ...result.properties.groups, items: { ...group, properties: { ...group.properties, hits } } }
  assert.deepEqual(schemas.HttpMergedResult, { ...result, properties: { ...result.properties, hits, groups } })
}
