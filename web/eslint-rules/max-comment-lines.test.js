import parser from '@typescript-eslint/parser'
import { RuleTester } from 'eslint'
import rule from './max-comment-lines.js'

const ruleTester = new RuleTester()
const max2 = [{ max: 2 }]

ruleTester.run('max-comment-lines', rule, {
  valid: [
    { code: '// one\n// two\nconst a = 1', options: max2 },
    { code: '// a\n// b\n\n// c\n// d\nconst a = 1', options: max2 },
    { code: '/* a\n b */\nconst a = 1', options: max2 },
    { code: '// a\n// b\nconst a = 1\n// c\nconst b = 2', options: max2 },
    { code: '// a\n// b\n// c\nconst a = 1', options: [{ max: 3 }] },
    { code: '// a\n// b\nconst a = 1', options: [] },
    { code: 'const a = 1 // x\n// b\n// c\nconst b = 2', options: max2 }
  ],
  invalid: [
    {
      code: '// a\n// b\n// c\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong', data: { max: 2 } }]
    },
    {
      code: '/**\n * a\n * b\n */\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong' }]
    },
    {
      code: '/* a\n b\n c */\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong' }]
    },
    {
      code: '// a\n// b\n// c\n// d\nconst a = 1',
      options: [{ max: 3 }],
      errors: [{ messageId: 'tooLong', data: { max: 3 } }]
    },
    {
      code: '// a\n// b\n// c\nconst a = 1',
      options: [],
      errors: [{ messageId: 'tooLong', data: { max: 2 } }]
    },
    {
      code: 'const a = 1 // x\n// b\n// c\n// d\nconst b = 2',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 2, endLine: 4 }]
    },
    {
      code: '// a\n/* b */\n// c\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 1, endLine: 3 }]
    },
    {
      code: '/* a\n b */\n// c\n// d\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 1, endLine: 4 }]
    },
    {
      code: '// a\n/* b */ // c\n// d\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 1, endLine: 3 }]
    },
    {
      code: '/* a\n b */ /* c\n d */\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 1, endLine: 3 }]
    },
    {
      code: '// a\r\n// b\r\n// c\r\nconst a = 1',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 1, endLine: 3 }]
    },
    {
      code: 'function f() {\n    // a\n    // b\n    // c\n    return 1\n}',
      options: max2,
      errors: [{ messageId: 'tooLong', line: 2, endLine: 4 }]
    }
  ]
})

const onDeclaration = [{ max: 2, declarationMax: 0 }]
const ts = { parser }

ruleTester.run('max-comment-lines declarationMax', rule, {
  valid: [
    { code: '// a\n\nconst a = 1', options: onDeclaration },
    { code: 'function f() {\n  // a\n  const a = 1\n}', options: onDeclaration },
    { code: '// a\nf()', options: onDeclaration },
    { code: 'const a = 1 // a\nconst b = 2', options: onDeclaration },
    { code: '// a\n// b\nconst a = 1', options: max2 }
  ],
  invalid: [
    {
      code: '// a\nconst a = 1',
      options: onDeclaration,
      errors: [{ messageId: 'onDeclaration', data: { max: 0 } }]
    },
    {
      code: '/** a */\nfunction f() {}',
      options: onDeclaration,
      errors: [{ messageId: 'onDeclaration' }]
    },
    {
      code: '// a\nexport const a = 1',
      options: onDeclaration,
      errors: [{ messageId: 'onDeclaration' }]
    },
    {
      code: '// a\nexport default class A {}',
      options: onDeclaration,
      errors: [{ messageId: 'onDeclaration' }]
    },
    {
      code: 'class A {\n  // a\n  f() {}\n  // b\n  private g() {}\n}',
      options: onDeclaration,
      languageOptions: ts,
      errors: [
        { messageId: 'onDeclaration', line: 2 },
        { messageId: 'onDeclaration', line: 4 }
      ]
    },
    {
      code: 'class A {\n  // a\n  x = 1\n}',
      options: onDeclaration,
      errors: [{ messageId: 'onDeclaration', line: 2 }]
    },
    {
      code: 'interface A {\n  // a\n  x: number\n}',
      options: onDeclaration,
      languageOptions: ts,
      errors: [{ messageId: 'onDeclaration', line: 2 }]
    },
    {
      code: 'let a: {\n  // a\n  x: number\n}',
      options: onDeclaration,
      languageOptions: ts,
      errors: [{ messageId: 'onDeclaration', line: 2 }]
    },
    {
      code: 'enum E {\n  // a\n  X\n}',
      options: onDeclaration,
      languageOptions: ts,
      errors: [{ messageId: 'onDeclaration', line: 2 }]
    },
    {
      code: '// a\ntype A = number',
      options: onDeclaration,
      languageOptions: ts,
      errors: [{ messageId: 'onDeclaration' }]
    },
    {
      code: '// a\ndeclare function f(): void',
      options: onDeclaration,
      languageOptions: ts,
      errors: [{ messageId: 'onDeclaration' }]
    }
  ]
})
