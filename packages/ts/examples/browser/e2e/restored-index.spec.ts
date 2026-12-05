import { expect, test } from '@playwright/test'
import { loadPlaces } from './app'

test('a large saved catalogue can be paged after reload and the map opens only for a geographic index', async ({
  page,
}) => {
  const documents = Array.from({ length: 140_000 }, (_, i) => ({
    id: String(i).padStart(6, '0'),
    title: 'Catalogue entry',
  }))
  await page.goto('/')
  const catalogue = page.locator('[data-slot="card"]').filter({ hasText: 'Your Dataset' })
  await catalogue.getByRole('button', { name: 'Configure' }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'catalogue.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(documents)),
  })
  await page.getByRole('button', { name: 'Load dataset' }).click()
  await catalogue.getByRole('button', { name: 'View documents' }).click({ timeout: 60_000 })
  await page.reload()
  const ids = page.locator('tbody tr td:first-child')
  await expect(ids).toHaveText(documents.slice(0, 20).map(document => document.id))
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(ids).toHaveText(documents.slice(20, 40).map(document => document.id))

  await expect(page.getByTitle('Map', { exact: true })).toHaveAttribute('aria-disabled', 'true')
  await page.goto('/map')
  await expect(page.getByRole('link', { name: 'Load World Places to open the map.' })).toBeVisible()
  await expect(page.getByLabel('Distance in kilometres')).toHaveCount(0)
  await loadPlaces(page)
  await catalogue.getByRole('button', { name: 'View documents' }).click()
  await page.getByTitle('Map', { exact: true }).click()
  await expect(page.getByTestId('map-matches').locator('[data-place-id]').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'catalogue', exact: true })).toHaveCount(0)
})
