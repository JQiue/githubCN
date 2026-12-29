// 词条只保存文字和编号。节点、链接地址及事件监听器留在原页面。
(function (root) {
  const pattern = /⟦(\/?)(\d+)⟧/g;
  const atomic = new Set(["code", "kbd", "img", "br", "input", "button", "hr"]);
  const wrappers = new Set(["a", "strong", "em", "b", "i", "del", "s", "u", "sup", "sub", "mark", "small", "span"]);

  function parse(text) {
    const parts = [];
    const stack = [{ id: -1, parts }];
    const structure = new Map();
    const empty = new Set();
    const closing = new Set([...text.matchAll(pattern)].filter((m) => m[1]).map((m) => m[2]));
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
      const parent = stack.at(-1);
      const plain = text.slice(offset, match.index);
      if (/[⟦⟧]/.test(plain)) return null;
      if (plain) parent.parts.push(plain);
      offset = match.index + match[0].length;
      const id = match[2];
      if (match[1]) {
        if (parent.id !== id) return null;
        if (parent.parts.every((item) => typeof item === "string" && !item.trim())) empty.add(id);
        stack.pop();
      } else {
        if (structure.has(id) || String(Number(id)) !== id) return null;
        const item = { id, parts: closing.has(id) ? [] : null };
        structure.set(id, parent.id + (item.parts ? ":pair" : ":single"));
        parent.parts.push(item);
        if (item.parts) stack.push(item);
      }
    }
    const tail = text.slice(offset);
    if (stack.length !== 1 || /[⟦⟧]/.test(tail)) return null;
    if (tail) parts.push(tail);
    return { parts, structure, empty };
  }

  function preserves(source, value) {
    if (!/[⟦⟧]/.test(source + value)) return true;
    const a = parse(source);
    const b = parse(value);
    if (!a || !b || a.structure.size !== b.structure.size) return false;
    for (const id of b.empty) if (!a.empty.has(id)) return false;
    for (const [id, kind] of a.structure) {
      if (b.structure.get(id) !== kind) return false;
    }
    return true;
  }

  function serializeBlock(block, { live = false, read = (node) => node.nodeValue, excluded } = {}) {
    const tokens = [];
    let text = "";
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = read(node);
        if (/[⟦⟧]/.test(value)) return false;
        text += value;
        return true;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return !live;
      const tag = node.localName;
      if (live) {
        if (!wrappers.has(tag) && !["code", "kbd", "br"].includes(tag)) return false;
        if (excluded(node)) return false;
      } else if (node.matches("a.anchor, textarea, input, [contenteditable], [role=textbox], .cm-editor, .cm-content, .CodeMirror, .monaco-editor, script, style, svg, template")) {
        return true;
      }
      const id = tokens.length;
      const single = atomic.has(tag);
      const wrap = wrappers.has(tag) && (live || tag !== "span");
      if (single || wrap) {
        tokens.push({ type: single ? "atomic" : "wrapper", node: live ? node : node.cloneNode(single) });
        text += `⟦${id}⟧`;
        if (single) return true;
      }
      for (const child of node.childNodes) if (!walk(child)) return false;
      if (wrap) text += `⟦/${id}⟧`;
      return true;
    }
    for (const child of block.childNodes) if (!walk(child)) return null;
    text = root.GithubCN.normalizeKey(text);
    return text ? { text, tokens } : null;
  }

  // 先完整校验，再创建文本节点。界面翻译复用原节点，正文翻译使用副本。
  function rebuildBlock(value, tokens, live = false) {
    const parsed = parse(value);
    if (!parsed || parsed.structure.size !== tokens.length) return null;
    for (const [id, kind] of parsed.structure) {
      if (!tokens[id] || kind.endsWith(":pair") !== (tokens[id].type === "wrapper")) return null;
    }
    function build(parts) {
      return parts.map((part) => {
        if (typeof part === "string") return document.createTextNode(part);
        const original = tokens[part.id].node;
        const node = live ? original : original.cloneNode(!part.parts);
        if (part.parts) node.replaceChildren(...build(part.parts));
        return node;
      });
    }
    const fragment = document.createDocumentFragment();
    fragment.append(...build(parsed.parts));
    return fragment;
  }

  function plain(text) {
    return text.replace(pattern, "");
  }

  root.GithubCNRich = { parse, preserves, plain, serializeBlock, rebuildBlock };
})(globalThis);
