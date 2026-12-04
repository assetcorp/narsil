const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')

const repository = 'assetcorp/narsil'
const indexType = 'application/vnd.oci.image.index.v1+json'
const accept = [
  indexType,
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ')

async function registryToken(write) {
  const url = new URL('https://ghcr.io/token')
  url.searchParams.set('service', 'ghcr.io')
  url.searchParams.set('scope', `repository:${repository}:${write ? 'pull,push' : 'pull'}`)
  const headers = {}
  if (write) {
    const credentials = Buffer.from(`${process.env.GITHUB_ACTOR}:${process.env.GITHUB_TOKEN}`).toString('base64')
    headers.Authorization = `Basic ${credentials}`
  }
  const response = await fetch(url, { headers, redirect: 'error' })
  if (!response.ok) throw new Error(`The container registry refused access: HTTP ${response.status}`)
  const { token } = await response.json()
  if (!token) throw new Error('The container registry returned no token')
  return token
}

async function digestOf(tag, token) {
  const response = await fetch(`https://ghcr.io/v2/${repository}/manifests/${encodeURIComponent(tag)}`, {
    method: 'HEAD',
    headers: { Accept: accept, Authorization: `Bearer ${token}` },
    redirect: 'error',
  })
  if (response.status === 404) return null
  const digest = response.headers.get('docker-content-digest')
  if (!response.ok || !/^sha256:[a-f0-9]{64}$/.test(digest))
    throw new Error(`Cannot resolve ${tag}: HTTP ${response.status}`)
  return digest
}

async function checkVersionTags(version) {
  const token = await registryToken(false)
  for (const tag of [version, `${version}-rust`]) {
    if (await digestOf(tag, token)) throw new Error(`The container registry already holds the immutable tag ${tag}`)
  }
}

async function promote({ version, commit, distTag }, holdsDistTag) {
  const token = await registryToken(true)
  const images = []
  for (const [server, suffix] of [
    ['typescript', ''],
    ['rust', '-rust'],
  ]) {
    const body = readFileSync(`promotion/${server}.json`)
    const index = JSON.parse(body)
    if (index.mediaType !== indexType || index.schemaVersion !== 2) throw new Error(`Invalid ${server} image index`)
    const digest = `sha256:${createHash('sha256').update(body).digest('hex')}`
    const existing = await digestOf(version + suffix, token)
    if (existing && existing !== digest) throw new Error(`The immutable tag ${version}${suffix} holds another image`)
    const tags = [version]
    if (holdsDistTag) {
      tags.push(`sha-${commit.slice(0, 7)}`, distTag)
      if (distTag === 'latest') tags.push(version.split('.').slice(0, 2).join('.'))
    }
    images.push({ body, digest, tags: tags.map(tag => tag + suffix) })
  }
  for (const { body, digest, tags } of images) {
    for (const tag of tags) {
      console.log(`Tagging ${repository}@${digest} as ${tag}`)
      const response = await fetch(`https://ghcr.io/v2/${repository}/manifests/${encodeURIComponent(tag)}`, {
        method: 'PUT',
        headers: { 'Content-Type': indexType, Authorization: `Bearer ${token}` },
        body,
        redirect: 'error',
      })
      if (!response.ok || response.headers.get('docker-content-digest') !== digest) {
        throw new Error(`The registry did not confirm ${tag} at ${digest}: HTTP ${response.status}`)
      }
    }
  }
}

module.exports = { checkVersionTags, promote }

if (require.main === module) {
  checkVersionTags(process.argv[2]).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
