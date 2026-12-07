const TOP_LEVEL = new Set([
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration',
  'FunctionDeclaration',
  'VariableDeclaration',
  'ClassDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSEnumDeclaration',
  'TSModuleDeclaration',
  'TSDeclareFunction'
])

const MEMBER = new Set([
  'MethodDefinition',
  'PropertyDefinition',
  'AccessorProperty',
  'TSAbstractMethodDefinition',
  'TSAbstractPropertyDefinition',
  'TSAbstractAccessorProperty',
  'TSPropertySignature',
  'TSMethodSignature',
  'TSIndexSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
  'TSEnumMember'
])

function documentsDeclaration(sourceCode, lastComment) {
  const token = sourceCode.getTokenAfter(lastComment)
  if (!token || token.loc.start.line !== lastComment.loc.end.line + 1) {
    return false
  }
  let node = sourceCode.getNodeByRangeIndex(token.range[0])
  while (node.parent && node.parent.type !== 'Program' && node.parent.range[0] === token.range[0]) {
    node = node.parent
  }
  return MEMBER.has(node.type) || (node.parent?.type === 'Program' && TOP_LEVEL.has(node.type))
}

export default {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Limit the number of lines in a comment block'
    },
    schema: [
      {
        type: 'object',
        properties: {
          max: { type: 'integer', minimum: 1 },
          declarationMax: { type: 'integer', minimum: 0 }
        },
        additionalProperties: false
      }
    ],
    defaultOptions: [{ max: 2 }],
    messages: {
      tooLong: 'A comment is at most {{max}} lines. Shorten it or delete it.',
      onDeclaration:
        'A comment above a declaration is at most {{max}} lines. Delete it, or move its rule into a name or a test.'
    }
  },
  create(context) {
    const [{ max, declarationMax }] = context.options
    const { sourceCode } = context
    return {
      Program() {
        const blocks = []
        let prev
        for (const comment of sourceCode.getAllComments()) {
          const { start, end } = comment.loc
          const token = sourceCode.getTokenBefore(comment)
          if (token && token.loc.end.line === start.line) {
            prev = undefined
            continue
          }
          if (prev && start.line - prev.loc.end.line <= 1) {
            Object.assign(blocks[blocks.length - 1], { end, last: comment })
          } else {
            blocks.push({ start, end, last: comment })
          }
          prev = comment
        }
        for (const { start, end, last } of blocks) {
          const onDeclaration =
            declarationMax !== undefined && documentsDeclaration(sourceCode, last)
          const [messageId, limit] = onDeclaration
            ? ['onDeclaration', declarationMax]
            : ['tooLong', max]
          if (end.line - start.line + 1 > limit) {
            context.report({ loc: { start, end }, messageId, data: { max: limit } })
          }
        }
      }
    }
  }
}
