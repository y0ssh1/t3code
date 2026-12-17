function excerpt(line: string) {
  const value = line
    .replace(/^([-+*]|\d+[.)])\s+/, "")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/<[^<>\n]+>/g, " ")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return value.length > 180 ? value.slice(0, 179).trimEnd() + "…" : value;
}

// Prefer a task in the action list over an unchecked acceptance criterion.
export function boardPreview(body: string) {
  let first = "";
  let summary = "";
  let next = "";
  let todo = "";
  let completed = 0;
  let total = 0;
  let section = "";
  let fence = "";
  for (const raw of body.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (fence) {
      if (line.startsWith(fence) && line.replace(/^(?:`+|~+)/, "").trim() === "") fence = "";
      continue;
    }
    const code = line.match(/^(`{3,}|~{3,})/);
    if (code) {
      fence = code[1]!;
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.+)/);
    if (heading) {
      section = heading[1]!.toLowerCase();
      continue;
    }
    if (!line || /^(?:[>|]|[-*_]{3,}$)/.test(line)) continue;
    const task = line.match(/^(?:[-+*]|\d+[.)])\s+\[([ xX])\](?:\s+|$)(.*)/);
    if (task) {
      total++;
      if (task[1] !== " ") completed++;
      else {
        const text = excerpt(task[2]!);
        next ||= text;
        if (/\b(?:to[- ]?do|next steps|tasks)\b|やること|作業項目|タスク/.test(section))
          todo ||= text;
      }
      continue;
    }
    if (!first) first = excerpt(line);
    if (
      !summary &&
      /解決すること|目的|概要|^(?:summary|overview|goal|objective|purpose)\b/.test(section)
    )
      summary = excerpt(line);
  }
  return { summary: summary || first, nextTask: todo || next || null, completed, total };
}
