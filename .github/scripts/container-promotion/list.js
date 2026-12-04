const { appendFileSync } = require('node:fs')
const { request } = require('../github-api.js')

async function main() {
  const repository = process.env.GITHUB_REPOSITORY
  const pending = []
  for (let page = 1; ; page++) {
    const listing = await request(
      `/repos/${repository}/actions/artifacts?name=pending-npm-container-promotion&per_page=100&page=${page}`,
    )
    for (const artifact of listing.artifacts) {
      const source = artifact.workflow_run
      if (artifact.expired || source?.head_branch !== 'main' || source.head_repository_id !== source.repository_id)
        continue
      const run = await request(`/repos/${repository}/actions/runs/${source.id}`)
      if (
        run.path !== '.github/workflows/publish.yml' ||
        run.event !== 'workflow_dispatch' ||
        run.head_branch !== 'main'
      )
        continue
      if (
        run.repository.id !== run.head_repository.id ||
        String(run.repository.id) !== process.env.GITHUB_REPOSITORY_ID
      )
        continue
      pending.push({ artifact: artifact.id, run: run.id, sha: run.head_sha, created: artifact.created_at })
    }
    if (listing.artifacts.length < 100) break
  }
  pending.sort((left, right) => left.artifact - right.artifact)
  appendFileSync(process.env.GITHUB_OUTPUT, `pending=${JSON.stringify(pending.slice(0, 256))}\n`)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
