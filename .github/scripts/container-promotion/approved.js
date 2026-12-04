const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const registry = 'https://registry.npmjs.org'
const engine = '@delali/narsil'
const predicateType = 'https://slsa.dev/provenance/v1'

async function get(path) {
  const response = await fetch(new URL(path, registry), { redirect: 'error' })
  if (!response.ok) throw new Error(`The npm registry returned HTTP ${response.status} for ${path}`)
  return response
}

async function livePackage(selector) {
  const response = await fetch(`${registry}/@delali%2fnarsil/${selector}`, { redirect: 'error' })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Cannot resolve ${engine}@${selector}: HTTP ${response.status}`)
  return response.json()
}

async function isApproved(release, origin, deadline) {
  const { distTag, version, commit, integrity } = release
  if (
    !['latest', 'next'].includes(distTag) ||
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(version) ||
    typeof version !== 'string' ||
    version.length > 123 ||
    version.endsWith('-rust') ||
    !/^[a-f0-9]{40}$/.test(commit)
  ) {
    throw new Error('Invalid container release identity')
  }
  const tag = distTag === 'next' ? `npm-prerelease/${version}` : `narsil-ts@v${version}`
  const tagged = execFileSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], {
    encoding: 'utf8',
  }).trim()
  if (commit !== tagged) throw new Error(`The release tag ${tag} does not match the recorded commit`)
  const live = await livePackage(version)
  if (!live) return false
  if (deadline !== undefined) {
    const metadata = await (await get('/@delali%2fnarsil')).json()
    const published = Date.parse(metadata.time?.[version])
    if (!Number.isFinite(published)) throw new Error(`npm returned no publication time for ${version}`)
    if (published > deadline) return false
  }
  if (
    live.name !== engine ||
    live.version !== version ||
    live.gitHead !== commit ||
    live.dist?.integrity !== integrity
  ) {
    throw new Error(`The live ${engine}@${version} does not match the release commit and tarball`)
  }

  const tarball = Buffer.from(await (await get(`/@delali/narsil/-/narsil-${version}.tgz`)).arrayBuffer())
  if (`sha512-${createHash('sha512').update(tarball).digest('base64')}` !== integrity)
    throw new Error('The live tarball has the wrong digest')
  const { attestations } = await (await get(`/-/npm/v1/attestations/@delali%2fnarsil@${version}`)).json()
  const attestation = attestations.find(entry => entry.predicateType === predicateType)
  if (!attestation?.bundle) throw new Error('The npm registry has no provenance for the release')
  const archive = join(process.env.RUNNER_TEMP, 'approved.tgz')
  const bundle = join(process.env.RUNNER_TEMP, 'provenance.json')
  writeFileSync(archive, tarball)
  writeFileSync(bundle, JSON.stringify(attestation.bundle))
  const manifest = JSON.parse(execFileSync('tar', ['-xOzf', archive, 'package/package.json']))
  if (manifest.publishConfig?.tag !== distTag) throw new Error('The published tarball specifies a different dist-tag')

  const repository = process.env.GITHUB_REPOSITORY
  const url = `https://github.com/${repository}`
  const verified = JSON.parse(
    execFileSync(
      'gh',
      [
        'attestation',
        'verify',
        archive,
        '--bundle',
        bundle,
        '--repo',
        repository,
        '--digest-alg',
        'sha512',
        '--source-ref',
        'refs/heads/main',
        '--source-digest',
        origin.sha,
        '--deny-self-hosted-runners',
        '--cert-identity',
        `${url}/.github/workflows/publish.yml@refs/heads/main`,
        '--format',
        'json',
      ],
      { encoding: 'utf8' },
    ),
  )
  const certificate = verified[0].verificationResult.signature.certificate
  const invocation = certificate.runInvocationURI
  const prefix = `${url}/actions/runs/${origin.run}/attempts/`
  if (
    certificate.sourceRepositoryIdentifier !== process.env.GITHUB_REPOSITORY_ID ||
    certificate.buildTrigger !== 'workflow_dispatch' ||
    !invocation.startsWith(prefix) ||
    !/^[1-9]\d*$/.test(invocation.slice(prefix.length))
  ) {
    throw new Error('The signed provenance identifies a different release run')
  }
  return true
}

module.exports = { isApproved, livePackage }
