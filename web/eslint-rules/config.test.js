import { join } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
import config from '../eslint.config.js'

const eslint = new ESLint({
  cwd: join(import.meta.dirname, '..'),
  overrideConfigFile: true,
  overrideConfig: config
})

async function ruleIds(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.map((message) => message.ruleId)
}

describe('lint config', { timeout: 30_000 }, () => {
  it.each([
    [
      'no-nested-ternary',
      'src/main.ts',
      'export const f = (a: boolean, b: boolean): number => (a ? 1 : b ? 2 : 3)'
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
})
