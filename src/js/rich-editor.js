// 侧边栏和选区小窗共用。只允许修改文字、移动同级标记，不接收 HTML。
(function (root) {
  const rich = root.GithubCNRich;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    .rt-source { overflow-wrap: anywhere; white-space: pre-wrap; }
    .rt-chip {
      display: inline; padding: 1px 4px; border-radius: 5px;
      color: #0969da; background: #ddf4ff; box-decoration-break: clone;
    }
    .rt-fields {
      display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
      border: 1px solid #d1d9e0; border-radius: 6px; padding: 6px; margin-top: 4px;
      font: 13px/1.6 "Segoe UI", "Microsoft YaHei", sans-serif;
      background: #fff; color: #1f2328; max-height: 170px; overflow: auto;
    }
    .rt-fields:focus-within { border-color: #0969da; }
    .rt-fields .rt-chip {
      display: inline-flex; align-items: center; flex-wrap: wrap; gap: 2px;
      max-width: 100%; cursor: grab; border: 1px solid #54aeff66;
    }
    .rt-fields .rt-chip::before { content: "⠿"; font-size: 11px; }
    .rt-slot {
      min-width: 1.3em; min-height: 1.5em; max-width: 100%; cursor: text;
      white-space: pre-wrap; overflow-wrap: anywhere; outline: none;
    }
    .rt-slot:empty { border-bottom: 1px dashed #8c959f; }
    .rt-slot:focus { box-shadow: inset 0 -1px #0969da; }
    @media (prefers-color-scheme: dark) {
      .rt-chip { color: #79c0ff; background: #112d4e; }
      .rt-fields { color: #e6edf3; background: #0d1117; border-color: #3d444d; }
    }
  `);

  function install(scope) {
    if (!scope.adoptedStyleSheets.includes(sheet)) scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
  }
  function span(name) {
    const el = document.createElement("span");
    el.className = name;
    return el;
  }

  function show(element, text, scope = document) {
    if (!text.includes("⟦")) {
      element.textContent = text;
      return;
    }
    const tree = rich.parse(text);
    if (!tree) {
      element.textContent = text;
      return;
    }
    install(scope);
    function render(parent, parts) {
      for (const part of parts) {
        if (typeof part === "string") parent.append(part);
        else {
          const chip = span("rt-chip");
          if (part.parts) render(chip, part.parts);
          else chip.textContent = "#" + (Number(part.id) + 1);
          parent.append(chip);
        }
      }
    }
    const source = span("rt-source");
    render(source, tree.parts);
    element.replaceChildren(source);
  }

  // 译文仍通过原 input 参与保存及草稿更新。普通词条沿用原输入框。
  function edit(input, key, value, scope = document) {
    if (input.nextElementSibling?.classList.contains("rt-fields")) input.nextElementSibling.remove();
    input.value = value;
    input.hidden = false;
    if (!key.includes("⟦")) return;
    const tree = rich.parse(value || key);
    if (!tree || !rich.preserves(key, value || key)) return;
    install(scope);
    const box = span("rt-fields");
    input.hidden = true;
    input.after(box);
    let dragging = null;

    function serialize(group) {
      return Array.from(group.children, (item) => {
        if (item.classList.contains("rt-slot")) return item.textContent;
        const id = item.dataset.id;
        return "⟦" + id + "⟧" + (item.dataset.pair ? serialize(item) + "⟦/" + id + "⟧" : "");
      }).join("");
    }
    function update() {
      input.value = serialize(box);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    function move(chip, target) {
      if (!target || target === chip || target.parentElement !== chip.parentElement) return;
      const marker = document.createComment("");
      chip.replaceWith(marker);
      target.replaceWith(chip);
      marker.replaceWith(target);
      update();
      chip.focus();
    }
    // 移走标记后合并两侧文本，再在目标光标处分开，保持「文字、标记、文字」交替。
    function place(chip, field, offset) {
      const before = chip.previousElementSibling;
      const after = chip.nextElementSibling;
      if (field === after) {
        field = before;
        offset += before.textContent.length;
      }
      before.textContent += after.textContent;
      after.remove();
      const text = field.textContent;
      field.textContent = text.slice(0, offset);
      const tail = slot(field.parentElement, text.slice(offset));
      field.after(chip, tail);
      update();
      chip.focus();
    }
    function slot(group, text) {
      const field = span("rt-slot");
      field.contentEditable = "plaintext-only";
      field.setAttribute("role", "textbox");
      field.setAttribute("aria-label", group === box ? "译文片段" : "标记内译文");
      field.textContent = text;
      field.onbeforeinput = (event) => {
        if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") event.preventDefault();
      };
      field.ondragover = (event) => {
        if (dragging?.parentElement === group) event.preventDefault();
      };
      field.ondrop = (event) => {
        if (dragging?.parentElement !== group) return;
        event.preventDefault();
        event.stopPropagation();
        const options = scope === document ? {} : { shadowRoots: [scope] };
        const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY, options);
        const offset = caret && field.contains(caret.offsetNode) ? caret.offset : field.textContent.length;
        place(dragging, field, offset);
      };
      group.append(field);
      return field;
    }
    function render(group, parts) {
      let text = "";
      for (const part of parts) {
        if (typeof part === "string") {
          if (value || group !== box) text += part;
          continue;
        }
        slot(group, text);
        text = "";
        const chip = span("rt-chip");
        chip.dataset.id = part.id;
        chip.tabIndex = 0;
        chip.draggable = true;
        chip.title = "拖动或用 Alt + ← / → 调整顺序";
        if (part.parts) {
          chip.dataset.pair = "true";
          render(chip, part.parts);
        } else {
          chip.textContent = "#" + (Number(part.id) + 1);
        }
        chip.ondragstart = (event) => {
          event.stopPropagation();
          dragging = chip;
          event.dataTransfer.setData("text/plain", "");
        };
        chip.ondragend = () => { dragging = null; };
        chip.ondragover = (event) => {
          if (dragging?.parentElement === group) event.preventDefault();
        };
        chip.ondrop = (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (dragging) move(dragging, chip);
        };
        chip.onkeydown = (event) => {
          if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const dir = event.key === "ArrowLeft" ? "previousElementSibling" : "nextElementSibling";
          const adjacent = chip[dir];
          if (adjacent[dir]) move(chip, adjacent[dir]);
          else place(chip, adjacent, event.key === "ArrowLeft" ? 0 : adjacent.textContent.length);
        };
        group.append(chip);
      }
      slot(group, text);
    }
    render(box, tree.parts);
    box.oninput = update;
    box.onkeydown = (event) => {
      if (event.isComposing || !["Enter", "Escape"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" && input.form) input.form.requestSubmit();
      else input.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, bubbles: true }));
    };
    box.ondrop = (event) => event.preventDefault();
  }

  function focus(input) {
    const target = input.hidden ? input.nextElementSibling.querySelector(".rt-slot") : input;
    target.focus();
  }

  Object.assign(rich, { show, edit, focus });
})(globalThis);
