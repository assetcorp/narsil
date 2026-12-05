import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

test('SciFact imports every abstract under its corpus ID and retains the documents after reload', async ({ page }) => {
  const file = new URL('../../../../../data/processed/scifact/scifact-docs.json', import.meta.url)
  const corpus: { id: number }[] = JSON.parse(readFileSync(file, 'utf8'))
  const ids = corpus.map(row => String(row.id)).sort()
  await page.goto('/')
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'SciFact' })
  await card.getByRole('button', { name: 'Configure' }).click()
  await page.getByRole('button', { name: 'Load dataset' }).click()
  await card.getByRole('button', { name: 'View documents' }).click()
  await expect(page.getByText(`1-20 of ${ids.length.toLocaleString('en-US')} documents`)).toBeVisible()
  await page.reload()
  const shown = page.locator('tbody tr td:first-child')
  await expect(shown).toHaveText(ids.slice(0, 20))
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(shown).toHaveText(ids.slice(20, 40))
})
