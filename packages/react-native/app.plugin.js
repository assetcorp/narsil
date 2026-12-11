const { createRunOncePlugin, withGradleProperties } = require('expo/config-plugins')
const packageJson = require('./package.json')

const ARCHITECTURES_PROPERTY = 'reactNativeArchitectures'
const NARSIL_ARCHITECTURES = 'arm64-v8a,armeabi-v7a,x86_64'

function withNarsilArchitectures(config) {
  return withGradleProperties(config, modified => {
    const properties = modified.modResults
    const existing = properties.find(item => item.type === 'property' && item.key === ARCHITECTURES_PROPERTY)
    if (existing === undefined) {
      properties.push({ type: 'property', key: ARCHITECTURES_PROPERTY, value: NARSIL_ARCHITECTURES })
    } else {
      existing.value = NARSIL_ARCHITECTURES
    }
    return modified
  })
}

function withNarsil(config, options = {}) {
  if (options.keep32BitAndroid === true) return config
  return withNarsilArchitectures(config)
}

module.exports = createRunOncePlugin(withNarsil, packageJson.name, packageJson.version)
