// Only bold markup is interpreted; model output is never parsed as HTML.
export function boldParts(text) {
  const value = String(text ?? "");
  const parts = [];
  const pattern = /\*\*([^*\r\n]+)\*\*/g;
  let end = 0;
  for (const match of value.matchAll(pattern)) {
    if (!match[1].trim()) continue;
    if (match.index > end) parts.push({ text: value.slice(end, match.index), bold: false });
    parts.push({ text: match[1], bold: true });
    end = match.index + match[0].length;
  }
  if (end < value.length) parts.push({ text: value.slice(end), bold: false });
  return parts;
}

export function formattedText(text, tag = "div", className = "") {
  const element = document.createElement(tag);
  element.className = "formatted-text" + (className ? " " + className : "");
  for (const part of boldParts(text)) {
    if (part.bold) {
      const strong = document.createElement("strong");
      strong.textContent = part.text;
      element.append(strong);
    } else element.append(document.createTextNode(part.text));
  }
  return element;
}
