export type SafeNode =
  | {type: 'text'; value: string}
  | {type: 'strong'; children: SafeNode[]}
  | {type: 'em'; children: SafeNode[]}
  | {type: 'code'; value: string}
  | {type: 'link'; href: string; children: SafeNode[]}
  | {type: 'br'};

export type SafeBlock =
  | {type: 'p'; children: SafeNode[]}
  | {type: 'h2'; text: string}
  | {type: 'h3'; text: string}
  | {type: 'blockquote'; children: SafeNode[]}
  | {type: 'ul'; items: SafeNode[][]}
  | {type: 'ol'; items: SafeNode[][]}
  | {type: 'figure'; src: string; alt: string; caption?: string}
  | {type: 'hr'};

function safeHref(raw: string | null, baseUrl?: string): string | null {
  if (!raw) return null;
  try {
    const resolved = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function parseInlineNodes(node: Node, baseUrl?: string): SafeNode[] {
  const out: SafeNode[] = [];
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      const value = child.textContent ?? '';
      if (value) out.push({type: 'text', value});
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'strong' || tag === 'b') {
      out.push({type: 'strong', children: parseInlineNodes(el, baseUrl)});
    } else if (tag === 'em' || tag === 'i') {
      out.push({type: 'em', children: parseInlineNodes(el, baseUrl)});
    } else if (tag === 'code') {
      out.push({type: 'code', value: el.textContent ?? ''});
    } else if (tag === 'br') {
      out.push({type: 'br'});
    } else if (tag === 'a') {
      const href = safeHref(el.getAttribute('href'), baseUrl);
      const children = parseInlineNodes(el, baseUrl);
      if (href) {
        out.push({type: 'link', href, children});
      } else {
        out.push(...children);
      }
    } else if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
      // Strictly drop unsafe embedded elements
      return;
    } else {
      out.push(...parseInlineNodes(el, baseUrl));
    }
  });
  return out;
}

function hasVisibleText(nodes: SafeNode[]): boolean {
  return nodes.some((n) => {
    if (n.type === 'text' || n.type === 'code') return n.value.trim().length > 0;
    if (n.type === 'br') return false;
    return hasVisibleText(n.children);
  });
}

export function parseSafeArticleHtml(html: string, baseUrl?: string, heroImageUrl?: string): SafeBlock[] {
  if (!html || !html.trim()) return [];
  if (typeof DOMParser === 'undefined') {
    return [{type: 'p', children: [{type: 'text', value: html.replace(/<[^>]+>/g, ' ').trim()}]}];
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks: SafeBlock[] = [];
  let inlineBuffer: SafeNode[] = [];

  const flushInlineBuffer = () => {
    if (hasVisibleText(inlineBuffer)) {
      blocks.push({type: 'p', children: inlineBuffer});
    }
    inlineBuffer = [];
  };

  const walk = (container: Element) => {
    container.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent ?? '';
        if (text.trim()) {
          inlineBuffer.push({type: 'text', value: text});
        }
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;

      const el = child as Element;
      const tag = el.tagName.toLowerCase();

      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'noscript' || tag === 'form' || tag === 'object' || tag === 'embed') {
        return;
      }

      if (tag === 'h1' || tag === 'h2') {
        flushInlineBuffer();
        const text = (el.textContent ?? '').trim();
        if (text) blocks.push({type: 'h2', text});
        return;
      }

      if (tag === 'h3' || tag === 'h4' || tag === 'h5') {
        flushInlineBuffer();
        const text = (el.textContent ?? '').trim();
        if (text) blocks.push({type: 'h3', text});
        return;
      }

      if (tag === 'p') {
        flushInlineBuffer();
        // Extract standalone images inside paragraphs
        const imgs = Array.from(el.querySelectorAll('img'));
        const inline = parseInlineNodes(el, baseUrl);
        if (hasVisibleText(inline)) {
          blocks.push({type: 'p', children: inline});
        }
        for (const img of imgs) {
          const src = safeHref(img.getAttribute('src') ?? img.getAttribute('data-src'), baseUrl);
          if (src && src !== heroImageUrl) {
            blocks.push({
              type: 'figure',
              src,
              alt: img.getAttribute('alt')?.trim() || 'Article photograph',
            });
          }
        }
        return;
      }

      if (tag === 'blockquote') {
        flushInlineBuffer();
        const children = parseInlineNodes(el, baseUrl);
        if (hasVisibleText(children)) {
          blocks.push({type: 'blockquote', children});
        }
        return;
      }

      if (tag === 'ul' || tag === 'ol') {
        flushInlineBuffer();
        const items: SafeNode[][] = [];
        el.querySelectorAll(':scope > li').forEach((li) => {
          const nodes = parseInlineNodes(li, baseUrl);
          if (hasVisibleText(nodes)) items.push(nodes);
        });
        if (items.length > 0) {
          blocks.push({type: tag, items});
        }
        return;
      }

      if (tag === 'figure') {
        flushInlineBuffer();
        const img = el.querySelector('img');
        const figcaption = el.querySelector('figcaption')?.textContent?.trim();
        if (img) {
          const src = safeHref(img.getAttribute('src') ?? img.getAttribute('data-src'), baseUrl);
          if (src && src !== heroImageUrl) {
            blocks.push({
              type: 'figure',
              src,
              alt: img.getAttribute('alt')?.trim() || figcaption || 'Editorial figure',
              caption: figcaption,
            });
          }
        }
        return;
      }

      if (tag === 'img') {
        flushInlineBuffer();
        const src = safeHref(el.getAttribute('src') ?? el.getAttribute('data-src'), baseUrl);
        if (src && src !== heroImageUrl) {
          blocks.push({
            type: 'figure',
            src,
            alt: el.getAttribute('alt')?.trim() || 'Editorial photograph',
          });
        }
        return;
      }

      if (tag === 'hr') {
        flushInlineBuffer();
        blocks.push({type: 'hr'});
        return;
      }

      if (tag === 'div' || tag === 'article' || tag === 'section' || tag === 'main') {
        flushInlineBuffer();
        walk(el);
        return;
      }

      inlineBuffer.push(...parseInlineNodes(el, baseUrl));
    });
  };

  walk(doc.body);
  flushInlineBuffer();
  return blocks;
}
