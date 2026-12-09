import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(packageRoot, 'dist')

function moduleFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return moduleFiles(path)
    return entry.name.endsWith('.mjs') ? [path] : []
  })
}

function exportedLocals(source) {
  const locals = new Map()
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier === undefined && statement.exportClause) {
      if (!ts.isNamedExports(statement.exportClause)) continue
      for (const element of statement.exportClause.elements) {
        locals.set((element.propertyName ?? element.name).text, element.name.text)
      }
    }
    const exportsDeclaration = ts.getModifiers(statement)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
    if (exportsDeclaration && ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) locals.set(declaration.name.text, declaration.name.text)
      }
    }
  }
  return locals
}

function collectPatternTargets(node, targets) {
  if (ts.isIdentifier(node)) targets.add(node.text)
  else if (ts.isParenthesizedExpression(node)) collectPatternTargets(node.expression, targets)
  else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    collectPatternTargets(node.left, targets)
  } else if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) collectPatternTargets(node.expression, targets)
  else if (ts.isShorthandPropertyAssignment(node)) targets.add(node.name.text)
  else if (ts.isPropertyAssignment(node)) collectPatternTargets(node.initializer, targets)
  else if (ts.isObjectLiteralExpression(node))
    for (const property of node.properties) collectPatternTargets(property, targets)
  else if (ts.isArrayLiteralExpression(node))
    for (const element of node.elements) collectPatternTargets(element, targets)
}

function isPattern(node) {
  return ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)
}

function destructuredTargets(source) {
  const targets = new Set()
  const visit = node => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isPattern(node.left)) {
      collectPatternTargets(node.left, targets)
    }
    if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && isPattern(node.initializer)) {
      collectPatternTargets(node.initializer, targets)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return targets
}

const offenders = []
const files = moduleFiles(dist)
for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const targets = destructuredTargets(source)
  const late = [...exportedLocals(source)].filter(([local]) => targets.has(local)).map(([, exported]) => exported)
  if (late.length > 0) offenders.push({ file: relative(packageRoot, file), late })
}

if (offenders.length > 0) {
  console.error(
    `FAIL ${offenders.length} module(s) in dist/ export a binding that a destructuring assignment fills after the module loads:`,
  )
  for (const { file, late } of offenders) console.error(`  ${file}: ${late.join(', ')}`)
  console.error(
    'Turbopack records an export that object destructuring fills as the value that the binding holds while the module loads, so every reader of that export receives undefined. The check refuses every destructuring shape, because another bundler release can treat the others the same way.',
  )
  console.error(
    'Export a function declaration that calls the bound value, or stop exporting the binding from the module that a bundler loads.',
  )
  process.exit(1)
}

console.log(`ok  the ${files.length} modules in dist/ export no binding that a destructuring assignment fills`)
