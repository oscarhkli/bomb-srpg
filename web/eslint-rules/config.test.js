import { join } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
import config from '../eslint.config.js'

const eslint = new ESLint({
  cwd: join(import.meta.dirname, '..'),
  overrideConfigFile: true,
  overrideConfig: config
})

async function lint(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages
}

async function ruleIds(filePath, code) {
  return (await lint(filePath, code)).map((message) => message.ruleId)
}

async function restrictions(filePath, code) {
  const messages = await lint(filePath, code)
  return messages
    .filter((message) => message.ruleId.startsWith('no-restricted-'))
    .map((message) => message.message)
}

const SKIP = 'Delete the journey, or prove the behaviour in a Vitest test.'
const SCREENSHOT = 'Assert user-visible state and GET /state instead of a screenshot.'
const INPUT = 'Use the click helpers in e2e/canvas.ts.'
const GREY = 'Grey a disabled look with a -BW sprite, not a filter.'
const SINK = 'Draw text with Phaser game objects, never turn a string into HTML or script.'

describe('lint config', { timeout: 30_000 }, () => {
  it.each([
    [
      '@typescript-eslint/no-non-null-assertion',
      'src/main.ts',
      'export const f = (a?: number) => a!'
    ],
    [
      'sonarjs/no-nested-conditional',
      'src/main.ts',
      'export const f = (a: boolean, b: boolean): number => (a ? 1 : b ? 2 : 3)'
    ],
    ['no-unneeded-ternary', 'src/main.ts', 'export const f = (a: boolean) => (a ? true : false)'],
    ['eqeqeq', 'e2e/flows.ts', 'export const f = (a: number) => a == 1'],
    ['no-param-reassign', 'src/main.ts', 'export function f(a: number) {\n  a = 1\n  return a\n}'],
    [
      'max-params',
      'src/main.ts',
      'export const f = (a: number, b: number, c: number, d: number, e: number) => a + b + c + d + e'
    ],
    [
      'max-depth',
      'src/main.ts',
      'export function f(a: boolean) {\n  if (a) {\n    if (a) {\n      if (a) {\n        if (a) {\n          return 1\n        }\n      }\n    }\n  }\n  return 0\n}'
    ],
    [
      'complexity',
      'e2e/flows.ts',
      'export const f = (a: number) =>\n  a === 1 || a === 2 || a === 3 || a === 4 || a === 5 || a === 6 || a === 7 || a === 8 || a === 9 || a === 10 || a === 11'
    ],
    [
      '@typescript-eslint/no-shadow',
      'src/main.ts',
      'const a = 1\nexport const f = (a: number) => a\nexport const b = a'
    ],
    [
      '@typescript-eslint/prefer-readonly',
      'src/main.ts',
      'export class A {\n  private a = 1\n  get() {\n    return this.a\n  }\n}'
    ],
    [
      '@typescript-eslint/strict-boolean-expressions',
      'src/main.ts',
      'export const f = (a: string | undefined) => (a ? 1 : 2)'
    ],
    [
      '@typescript-eslint/consistent-type-assertions',
      'src/main.ts',
      'export const f = (a: unknown) => a as string'
    ]
  ])('reports %s', async (rule, filePath, code) => {
    expect(await ruleIds(filePath, `${code}\n`)).toContain(rule)
  })

  it.each([
    ['src/main.ts', "import { toUnitID } from './api/casts'\nexport const a = toUnitID"],
    ['src/api/client.test.ts', "import { toUnitID } from './casts'\nexport const a = toUnitID"],
    ['src/ui/backButton.ts', "export { toUnitID } from '../api/casts.ts'"],
    ['e2e/flows.ts', "export * from '../src/api/casts'"]
  ])('bans a casts import in %s', async (filePath, code) => {
    expect(await ruleIds(filePath, `${code}\n`)).toContain(
      '@typescript-eslint/no-restricted-imports'
    )
  })

  it.each(['src/main.ts', 'e2e/flows.ts', 'e2e/canvas.ts'])(
    'bans a dynamic casts import in %s',
    async (filePath) => {
      const code = "export const f = () => import('../src/api/casts')\n"
      expect(await ruleIds(filePath, code)).toContain('no-restricted-syntax')
    }
  )

  it.each(['src/api/client.ts', 'src/api/types.ts'])('lets %s import casts', async (filePath) => {
    const code = "import { toUnitID } from './casts'\nexport const a = toUnitID\n"
    expect(await ruleIds(filePath, code)).not.toContain('@typescript-eslint/no-restricted-imports')
  })

  it.each([
    ['skip', 'e2e/flows.ts', SKIP],
    ['fixme', 'e2e/flows.ts', SKIP],
    ['skip', 'e2e/canvas.ts', SKIP],
    ['fixme', 'e2e/canvas.ts', SKIP],
    ['toHaveScreenshot', 'e2e/flows.ts', SCREENSHOT],
    ['toMatchSnapshot', 'e2e/flows.ts', SCREENSHOT],
    ['toHaveScreenshot', 'e2e/canvas.ts', SCREENSHOT],
    ['toMatchSnapshot', 'e2e/canvas.ts', SCREENSHOT],
    ['mouse', 'e2e/flows.ts', INPUT],
    ['touchscreen', 'e2e/flows.ts', INPUT],
    ['click', 'e2e/flows.ts', INPUT],
    ['dblclick', 'e2e/flows.ts', INPUT],
    ['tap', 'e2e/flows.ts', INPUT],
    ['dispatchEvent', 'e2e/flows.ts', INPUT],
    ['dragTo', 'e2e/flows.ts', INPUT],
    ['dragAndDrop', 'e2e/flows.ts', INPUT],
    ['addColorMatrix', 'src/main.ts', GREY],
    ['desaturate', 'src/main.ts', GREY],
    ['grayscale', 'src/main.ts', GREY],
    ['blackWhite', 'src/main.ts', GREY],
    ['innerHTML', 'src/main.ts', SINK],
    ['outerHTML', 'src/main.ts', SINK],
    ['srcdoc', 'src/main.ts', SINK],
    ['insertAdjacentHTML', 'src/main.ts', SINK],
    ['createContextualFragment', 'src/main.ts', SINK],
    ['parseFromString', 'src/main.ts', SINK],
    ['setHTMLUnsafe', 'src/main.ts', SINK],
    ['parseHTMLUnsafe', 'src/main.ts', SINK],
    ['write', 'src/main.ts', SINK],
    ['writeln', 'src/main.ts', SINK],
    ['createElement', 'src/main.ts', SINK],
    ['dom', 'src/main.ts', SINK],
    ['createFromHTML', 'src/main.ts', SINK],
    ['createFromCache', 'src/main.ts', SINK]
  ])('bans .%s in %s', async (name, filePath, message) => {
    const code = `export const f = (a: Record<string, unknown>) => a.${name}\n`
    expect(await restrictions(filePath, code)).toEqual([expect.stringContaining(message)])
  })

  it.each([
    ['click', 'e2e/canvas.ts'],
    ['mouse', 'e2e/canvas.ts'],
    ['click', 'src/main.ts'],
    ['skip', 'src/main.ts'],
    ['innerHTML', 'e2e/flows.ts'],
    ['grayscale', 'e2e/flows.ts']
  ])('allows .%s in %s', async (name, filePath) => {
    const code = `export const f = (a: Record<string, unknown>) => a.${name}\n`
    expect(await restrictions(filePath, code)).toEqual([])
  })

  it.each(['../ui', '../rendering', '../scenes', '../ui/TurnPanel'])(
    'bans an api import of %s',
    async (source) => {
      const code = `export * from '${source}'\n`
      expect(await ruleIds('src/api/client.ts', code)).toContain('no-restricted-imports')
    }
  )

  it.each(['src/main.ts', 'e2e/flows.ts', 'e2e/canvas.ts'])(
    'bans a computed or template import() path in %s',
    async (filePath) => {
      for (const path of ['`../src/api/casts`', "'../src/api/' + 'casts'", 'name']) {
        const code = `export const f = (name: string) => [name, import(${path})]\n`
        expect(await restrictions(filePath, code)).toEqual([
          'Write the import() path as a plain string.'
        ])
      }
    }
  )

  it.each(['src/main.ts', 'e2e/flows.ts', 'e2e/canvas.ts'])(
    'allows a plain string import() in %s',
    async (filePath) => {
      const code = "export const f = () => import('../src/boot')\n"
      expect(await restrictions(filePath, code)).toEqual([])
    }
  )
})
