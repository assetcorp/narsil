const { appendFileSync, readFileSync } = require('node:fs')
const { isApproved, livePackage } = require('./approved.js')
const { promote } = require('./registry.js')

const APPROVAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

async function main() {
  const origin = JSON.parse(process.env.ORIGIN)
  const release = JSON.parse(readFileSync('promotion/release.json', 'utf8'))
  const created = Date.parse(origin.created)
  if (!Number.isFinite(created)) throw new Error('The pending release has no creation time')
  const summary = message => appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`)
  const deadline = created + APPROVAL_WINDOW_MS
  const expired = Date.now() >= deadline
  if (await isApproved(release, origin, expired ? deadline : undefined)) {
    const tagged = await livePackage(release.distTag)
    await promote(release, tagged?.version === release.version)
    summary(`Promoted the TypeScript and Rust images for ${release.version} from release run ${origin.run}.`)
  } else if (expired) {
    summary(
      `The seven-day promotion window for ${release.version} expired. This workflow will stop checking release run ${origin.run}.`,
    )
  } else {
    summary(`Waiting for npm to publish ${release.version} under ${release.distTag}.`)
    return
  }
  appendFileSync(process.env.GITHUB_OUTPUT, 'finished=true\n')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
