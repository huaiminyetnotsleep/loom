/** 解码 renderToStaticMarkup 输出属性里的 HTML 转义，便于和类名逐字比较。 */
export function decodeStaticMarkup(markup: string): string {
  return markup.replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
}

/**
 * 从静态标记里取出所有表头 `<th>` 开标签与表体第一行的 `<td>` 开标签（已解码），
 * 供表格测试逐列比对列定义里的宽度类。
 */
export function tableHeadAndRowTags(markup: string): { heads: string[]; cells: string[] } {
  const decoded = decodeStaticMarkup(markup)
  const heads = decoded.match(/<th[\s>][^>]*>/g) ?? []
  const bodyStart = decoded.indexOf('<tbody')
  const body = bodyStart === -1 ? '' : decoded.slice(bodyStart)
  // 只取表体第一行：多行时后面的行不参与逐列比对。
  const firstRowEnd = body.indexOf('</tr>')
  const firstRow = firstRowEnd === -1 ? body : body.slice(0, firstRowEnd)
  const cells = firstRow.match(/<td[\s>][^>]*>/g) ?? []
  return { heads, cells }
}
