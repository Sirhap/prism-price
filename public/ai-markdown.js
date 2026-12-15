/**
 * Shared AI answer renderer. This is a bounded Markdown subset, not an HTML
 * sanitizer: only known DOM elements are created; model text never becomes HTML.
 */
(() => {
  const MAX_CHARS = 65536;
  const MAX_NODES = 4096;
  const MAX_DEPTH = 6;
  const MAX_COLUMNS = 32;
  const listItem = /^([ \t]*)([-+*]|\d{1,9}[.)])[ \t]+(.+)$/;
  const fence = /^(`{3,}|~{3,})/;
  const rule = /^(?:-{3,}|\*{3,}|_{3,})$/;

  function safeLink(raw) {
    if (!/^(?:https?:\/\/[^/]|\/(?!\/))/i.test(raw) || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;
    try {
      const url = new URL(raw, window.location.origin);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
      if (raw.startsWith("/") && url.origin !== window.location.origin) return null;
      return url.href;
    } catch {
      return null;
    }
  }

  // Split only on unescaped separators outside of inline code.
  function cells(line) {
    const parts = [];
    const text = line.trim();
    let value = "";
    let i = text.startsWith("|") ? 1 : 0;
    while (i < text.length) {
      const c = text[i++];
      if (c === "\\" && i < text.length) {
        value += c + text[i++];
      } else if (c === "`") {
        let width = 1;
        while (text[i] === "`") { i++; width++; }
        const end = text.indexOf("`".repeat(width), i);
        if (end < 0) value += "`".repeat(width);
        else {
          value += text.slice(i - width, end + width).replace(/\\\|/g, "|");
          i = end + width;
        }
      } else if (c === "|") {
        parts.push(value.trim());
        if (parts.length > MAX_COLUMNS) return [];
        value = "";
      } else {
        value += c;
      }
    }
    if (value || !text.endsWith("|")) parts.push(value.trim());
    return parts;
  }

  function tableAt(lines, i) {
    const divider = lines[i + 1];
    if (!divider?.includes("|") || !lines[i].includes("|") || !/^[\s|:-]+$/.test(divider)) return null;
    const align = cells(divider);
    if (!align.length || align.length > MAX_COLUMNS || !align.every(s => /^:?-+:?$/.test(s))) return null;
    const header = cells(lines[i]);
    return header.length === align.length ? { header, align } : null;
  }

  function render(container, markdown) {
    const source = String(markdown ?? "");
    container.classList.add("ai-markdown");
    let remaining = MAX_NODES;
    function budget() {
      if (--remaining < 0) throw new RangeError("Markdown node limit");
    }
    function appendText(parent, text) {
      budget();
      parent.append(text);
    }
    function add(parent, tag, text) {
      budget();
      const el = document.createElement(tag);
      if (text != null) el.textContent = text;
      parent.appendChild(el);
      return el;
    }

    function inline(parent, text, depth = 0, allowLink = true) {
      // Limit work on long lines and deeply nested or unterminated delimiters.
      if (depth >= MAX_DEPTH || text.length > 8192) {
        appendText(parent, text);
        return;
      }
      const token = /\\[\\`*_[\]~|!()]|`+|\*{1,3}|_{1,3}|~~|!?\[/g;
      const link = /((?:\\.|[^\]\\]){1,512})\]\(([^()\s]{1,2048})\)/y;
      let start = 0;
      let match;
      while ((match = token.exec(text))) {
        const marker = match[0];
        const pos = match.index;
        const after = token.lastIndex;
        const flush = () => {
          if (pos > start) appendText(parent, text.slice(start, pos));
        };
        if (marker[0] === "\\") {
          flush();
          appendText(parent, marker[1]);
        } else if (marker.endsWith("[")) {
          link.lastIndex = after;
          const parts = link.exec(text);
          if (!parts) continue;
          flush();
          const href = allowLink && marker === "[" && safeLink(parts[2]);
          if (href) {
            const anchor = add(parent, "a");
            anchor.href = href;
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer nofollow";
            inline(anchor, parts[1], depth + 1, false);
          } else {
            // Show image alt text and blocked link labels without fetching anything.
            appendText(parent, parts[1]);
          }
          token.lastIndex = link.lastIndex;
        } else {
          const code = marker[0] === "`";
          if (!code && (/\s/.test(text[after]) || (marker[0] === "_" && /[a-z0-9]/i.test(text[pos - 1] || "")))) continue;
          const end = text.indexOf(marker, after);
          if (end <= after || (!code && (/\s/.test(text[end - 1]) || text[end - 1] === "\\"))) continue;
          flush();
          const value = text.slice(after, end);
          if (code) add(parent, "code", value);
          else {
            const wrapper = add(parent, marker === "~~" ? "del" : marker.length === 1 ? "em" : "strong");
            inline(marker.length === 3 ? add(wrapper, "em") : wrapper, value, depth + 1, allowLink);
          }
          token.lastIndex = end + marker.length;
        }
        start = token.lastIndex;
      }
      if (start < text.length) appendText(parent, text.slice(start));
    }

    function table(parent, lines, i, { header, align }) {
      const scroll = add(parent, "div");
      scroll.className = "ai-markdown-table";
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", window.PrismI18n?.isEn?.() ? "Scrollable table" : "表格，可横向滚动");
      const el = add(scroll, "table");
      function row(section, data, tag) {
        const tr = add(section, "tr");
        align.forEach((spec, j) => {
          const cell = add(tr, tag);
          if (tag === "th") cell.setAttribute("scope", "col");
          if (spec.endsWith(":")) cell.className = spec.startsWith(":") ? "ai-md-center" : "ai-md-right";
          else if (spec.startsWith(":")) cell.className = "ai-md-left";
          inline(cell, data[j] ?? "");
        });
      }
      row(add(el, "thead"), header, "th");
      const body = add(el, "tbody");
      i += 2;
      while (lines[i]?.includes("|")) {
        const data = cells(lines[i]);
        if (!data.length || data.length > header.length) break;
        row(body, data, "td");
        i++;
      }
      return i;
    }

    function list(parent, lines, i, depth, first) {
      const ordered = /^\d/.test(first[2]);
      const el = add(parent, ordered ? "ol" : "ul");
      if (ordered) el.start = parseInt(first[2], 10);
      while (i < lines.length) {
        const item = listItem.exec(lines[i]);
        if (!item || item[1] !== first[1] || /^\d/.test(item[2]) !== ordered) break;
        const indent = lines[i++].length - item[3].length;
        const content = [item[3]];
        while (i < lines.length) {
          const next = lines[i];
          const spaces = next.length - next.trimStart().length;
          if (next.trim() && spaces <= item[1].length) break;
          content.push(next.slice(Math.min(indent, spaces)));
          i++;
        }
        blocks(add(el, "li"), content, depth + 1);
      }
      return i;
    }

    function blocks(parent, lines, depth = 0) {
      if (depth >= MAX_DEPTH) {
        parent.textContent = lines.join("\n");
        return;
      }
      let paragraph;
      let i = 0;
      while (i < lines.length) {
        const line = lines[i].trim();
        const open = fence.exec(line);
        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        const grid = tableAt(lines, i);
        const item = listItem.exec(lines[i]);
        if (!line) {
          i++;
        } else if (open) {
          const code = [];
          i++;
          while (i < lines.length) {
            const raw = lines[i++];
            const close = raw.trim();
            if (close.startsWith(open[1]) && /^(?:`+|~+)$/.test(close)) break;
            code.push(raw);
          }
          const pre = add(parent, "pre");
          pre.tabIndex = 0;
          add(pre, "code", code.join("\n"));
        } else if (heading) {
          inline(add(parent, "h" + heading[1].length), heading[2]);
          i++;
        } else if (rule.test(line)) {
          add(parent, "hr");
          i++;
        } else if (line.startsWith(">")) {
          const quote = [];
          while (lines[i]?.trimStart().startsWith(">")) quote.push(lines[i++].trimStart().replace(/^> ?/, ""));
          blocks(add(parent, "blockquote"), quote, depth + 1);
        } else if (grid) {
          i = table(parent, lines, i, grid);
        } else if (item) {
          i = list(parent, lines, i, depth, item);
        } else {
          if (paragraph) add(paragraph, "br");
          else paragraph = add(parent, "p");
          inline(paragraph, line);
          i++;
          continue;
        }
        paragraph = null;
      }
    }

    const root = document.createDocumentFragment();
    try {
      if (source.length > MAX_CHARS) throw new RangeError("Markdown size limit");
      blocks(root, source.replace(/\r\n?/g, "\n").split("\n"));
      container.replaceChildren(root);
    } catch {
      // Keep the full answer readable even if a limit is exceeded.
      const fallback = document.createElement("pre");
      fallback.tabIndex = 0;
      fallback.textContent = source;
      container.replaceChildren(fallback);
    }
  }

  window.PrismMarkdown = Object.freeze({ render });
})();
