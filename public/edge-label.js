// 飞书式的标签输入框显示普通文本。Pele 的 br 和 Mermaid 字符实体转换回可读文本。
export function readLabel(text = '') {
  const entity = document.createElement('textarea');
  entity.innerHTML = text.replace(/<br\s*\/?>/gi, '\n').replace(/ﬂ°(°?)([\da-z]+)¶ß/gi, (_, numeric, value) =>
    `&${numeric ? '#' : ''}${value};`);
  return entity.value;
}

// 标签写为 Mermaid 引号文本。换行用 br，管道符和引号使用 Mermaid 字符实体。
function encodeLabel(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/#/g, '#35;').replace(/"/g, '#quot;').replace(/\|/g, '#124;').replace(/\r?\n/g, '<br/>');
}

// 定位显式边 ID 后的箭头和标签，仅替换标签所在区间，保留其它源码。
export function replaceEdgeLabel(source, id, text) {
  // Pele 把空白前最后一个可用的 @ 当作边 ID 的结束符，ID 可包含点号或冒号。
  const tokens = source.matchAll(/"[^"]*"|%%[^\r\n]*|([^\s"]+)@(?![{"])/gu);
  for (const match of tokens) {
    if (match[1] !== id) continue;
    const start = match.index + match[0].length;
    const tail = source.slice(start);
    const arrow = /^[ \t]*(?:[<ox])?[-.=]{2,}(?:[>ox])?/.exec(tail);
    if (!arrow) continue;
    let end = start + arrow[0].length;
    const inline = /^[ \t]+([^|\r\n;<>]+?)[ \t]+([-.=]{2,}[>ox])(?=[ \t]|$)/.exec(source.slice(end));
    const pipe = /^[ \t]*\|(?:"[^"]*"|[^"|\r\n])*\|/.exec(source.slice(end));
    let operator = arrow[0];
    if (pipe) end += pipe[0].length;
    else if (inline && !/[>ox]$/.test(operator)) {
      operator = operator.slice(0, -2) + inline[2];
      end += inline[0].length;
    }
    const label = text.trim() ? `|"${encodeLabel(text)}"|` : '';
    const separator = !label && !/^[\s;]/.test(source.slice(end)) ? ' ' : '';
    return source.slice(0, start) + operator + label + separator + source.slice(end);
  }
  throw new Error('源码中找不到这条连线的显式 ID。');
}
