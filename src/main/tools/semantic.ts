import { asRecord, optionalNumber, requireString, ToolError, type AiTool } from './registry.js'

const DEFAULT_LIMIT = 12
const MAX_LIMIT = 30

/**
 * Vector search over the local embedding index.
 *
 * Only offered when an embedding model is configured: without one the tool is
 * absent from the model's toolset instead of failing every call, and the
 * assistant can still use the keyword `search_documents` tool.
 */
export const semanticSearchTool: AiTool = {
  danger: 'read',
  definition: {
    name: 'semantic_search',
    description:
      '按意思而不是关键词检索日志和文档。适合“我以前关于 X 的想法”“和付款流程相关的记录”这类近义查询。'
      + '返回 id、类型、标题、相似度与摘要；需要正文时再用 read_document / read_journal。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '自然语言查询' },
        limit: { type: 'number', description: `返回条数，默认 ${DEFAULT_LIMIT}，上限 ${MAX_LIMIT}` },
      },
      required: ['query'],
    },
  },
  async execute(input, context) {
    if (!context.semantic) {
      throw new ToolError('语义检索尚未配置：请在设置中填写嵌入模型。')
    }
    const args = asRecord(input)
    const query = requireString(args, 'query')
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.round(optionalNumber(args, 'limit') ?? DEFAULT_LIMIT)))
    const hits = await context.semantic.search(query, limit)
    if (!hits.length) return '没有找到语义相关的内容。'
    return JSON.stringify(
      hits.map((hit) => ({
        id: hit.id,
        kind: hit.kind,
        title: hit.title,
        similarity: Number(hit.score.toFixed(3)),
        updatedAt: hit.updatedAt,
        excerpt: hit.snippet,
      })),
      null,
      2,
    )
  },
}