import js from '@eslint/js'
import tsParser from '@typescript-eslint/parser'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import prettier from 'eslint-config-prettier'
import sonarjs from 'eslint-plugin-sonarjs'
import maxCommentLines from './eslint-rules/max-comment-lines.js'

const TS = ['src/**/*.ts', 'e2e/**/*.ts']
const JS = ['eslint-rules/**/*.js']

const BAN_SKIP = {
  selector: 'MemberExpression[property.name=/^(skip|fixme)$/]',
  message: 'Delete the journey, or prove the behaviour in a Vitest test.'
}
const BAN_SCREENSHOT = {
  selector: 'MemberExpression[property.name=/^(toHaveScreenshot|toMatchSnapshot)$/]',
  message: 'Assert user-visible state and GET /state instead of a screenshot.'
}
const BAN_INPUT = {
  selector:
    'MemberExpression[property.name=/^(mouse|touchscreen|click|dblclick|tap|dispatchEvent|dragTo|dragAndDrop)$/]',
  message: 'Use the click helpers in e2e/canvas.ts.'
}

const BAN_GREY_FILTER = {
  selector: 'MemberExpression[property.name=/^(addColorMatrix|desaturate|grayscale|blackWhite)$/]',
  message: 'Grey a disabled look with a -BW sprite, not a filter.'
}

const CASTS_PATH = '(^|\\/)casts(\\.(ts|js))?$'
const CASTS_MESSAGE = 'Only src/api/client.ts and src/api/types.ts may import casts.'
const BAN_CASTS_IMPORT = {
  selector: `ImportExpression[source.value=/${CASTS_PATH}/]`,
  message: CASTS_MESSAGE
}
const BAN_COMPUTED_IMPORT = {
  selector: "ImportExpression[source.type!='Literal']",
  message: 'Write the import() path as a plain string.'
}

const HTML_SINKS =
  'innerHTML|outerHTML|srcdoc|insertAdjacentHTML|createContextualFragment|parseFromString|setHTMLUnsafe|parseHTMLUnsafe|write|writeln|createElement|dom|createFromHTML|createFromCache'

const BAN_HTML_SINK = {
  selector: `MemberExpression[computed=false][property.name=/^(${HTML_SINKS})$/], MemberExpression[computed=true][property.value=/^(${HTML_SINKS})$/]`,
  message: 'Draw text with Phaser game objects, never turn a string into HTML or script.'
}

export default [
  { ignores: ['src/api/schema.gen.ts', 'e2e/test-results/**', 'e2e/playwright-report/**'] },
  { linterOptions: { noInlineConfig: true } },
  js.configs.recommended,
  ...tsPlugin.configs['flat/strict-type-checked'],
  ...tsPlugin.configs['flat/stylistic-type-checked'],
  {
    files: TS,
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      sonarjs,
      local: { rules: { 'max-comment-lines': maxCommentLines } }
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      'sonarjs/cognitive-complexity': ['error', 15],
      'sonarjs/no-nested-conditional': 'error',
      'no-unneeded-ternary': 'error',
      eqeqeq: ['error', 'always'],
      'no-param-reassign': 'error',
      'max-params': ['error', 4],
      'max-depth': ['error', 3],
      complexity: ['error', 10],
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/strict-boolean-expressions': 'error',
      'no-inline-comments': 'error',
      'local/max-comment-lines': ['error', { max: 2, declarationMax: 0 }]
    }
  },
  { files: JS, ...tsPlugin.configs['flat/disable-type-checked'] },
  {
    files: JS,
    plugins: { sonarjs, local: { rules: { 'max-comment-lines': maxCommentLines } } },
    rules: {
      'sonarjs/cognitive-complexity': ['error', 15],
      'local/max-comment-lines': ['error', { max: 2, declarationMax: 0 }],
      'no-inline-comments': 'error'
    }
  },
  {
    files: ['src/**/*.test.ts', 'src/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-extraneous-class': 'off'
    }
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.ts', 'src/test/**/*.ts', 'src/api/casts.ts'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }]
    }
  },
  {
    files: TS,
    ignores: ['src/api/client.ts', 'src/api/types.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [{ regex: CASTS_PATH, message: CASTS_MESSAGE }] }
      ]
    }
  },
  {
    files: ['src/api/client.ts', 'src/api/casts.ts'],
    rules: {
      '@typescript-eslint/no-unnecessary-type-parameters': 'off'
    }
  },
  {
    files: ['src/api/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/rendering', '**/ui', '**/scenes'],
              message: 'api sits below the rendering layers'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/**/*.ts'],
    languageOptions: { globals: { window: 'readonly' } },
    rules: {
      'no-restricted-syntax': [
        'error',
        BAN_GREY_FILTER,
        BAN_HTML_SINK,
        BAN_CASTS_IMPORT,
        BAN_COMPUTED_IMPORT
      ],
      'no-eval': 'error',
      'no-script-url': 'error'
    }
  },
  {
    files: ['e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        BAN_SKIP,
        BAN_SCREENSHOT,
        BAN_INPUT,
        BAN_CASTS_IMPORT,
        BAN_COMPUTED_IMPORT
      ]
    }
  },
  {
    files: ['e2e/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['test'],
              message: 'Import test from ./fixtures so every spec checks for CSP violations.'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['e2e/canvas.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        BAN_SKIP,
        BAN_SCREENSHOT,
        BAN_CASTS_IMPORT,
        BAN_COMPUTED_IMPORT
      ]
    }
  },
  prettier,
  {
    files: [...TS, ...JS],
    rules: {
      curly: ['error', 'all']
    }
  }
]
