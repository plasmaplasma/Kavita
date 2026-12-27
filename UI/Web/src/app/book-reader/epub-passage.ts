export const passageBlocks = 'p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,figure,img,td';

export function passageAt(root: Element, surface: Document | ShadowRoot, x: number, y: number): Element | null {
  for (const offset of [0, 12, 28, -12]) {
    const hit = surface.elementFromPoint(x, y + offset);
    if (!hit || !root.contains(hit)) continue;
    const block = hit.closest(passageBlocks);
    if (block && root.contains(block)) return block;
    if (hit !== root && !hit.children.length && !hit.closest('app-epub-highlight,.no-observe')) return hit;
  }
  return null;
}

export function resolvePassage(root: Element, path: string): Element | null {
  if (path.includes('/app-book-reader[')) return null;
  let node = root;
  const id = /^id\(["'](.+?)["']\)(.*)$/.exec(path);
  if (id || !path.startsWith('/')) {
    const name = id?.[1] ?? path.replace(/^#/, '');
    if (!name) return null;
    const match = root.id === name ? root : root.querySelector('#' + CSS.escape(name));
    if (!match) return null;
    node = match;
    path = id?.[2] ?? '';
  } else if (!/^\/{1,2}body(?:\[1\])?(?:\/|$)/.test(path)) {
    return null;
  }

  for (const part of path.replace(/^\/{1,2}body(?:\[1\])?/, '').split('/').filter(Boolean)) {
    const step = /^([\w-]+)(?:\[(\d+)\])?$/.exec(part);
    if (!step) return null;
    const children = Array.from(node.children).filter(child => child.localName === step[1]);
    if (!children.length) return node;
    const index = Math.max(0, Number(step[2] ?? 1) - 1);
    node = children[Math.min(index, children.length - 1)];
  }
  return node;
}

export function passagePath(root: Element, element: Element): string {
  const parts: string[] = [];
  for (let node: Element | null = element; node && node !== root; node = node.parentElement) {
    if (/^[\w.:-]+$/.test(node.id) && root.querySelectorAll('#' + CSS.escape(node.id)).length === 1) {
      return ['id("' + node.id + '")', ...parts].join('/');
    }
    let index = 1;
    for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === node.localName) index++;
    }
    parts.unshift(node.localName + '[' + index + ']');
  }
  return ['//body', ...parts].join('/');
}

function hex(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

export function passageKey(element: Element | null): string | undefined {
  if (!element?.matches(passageBlocks) || element.querySelector(passageBlocks)) return undefined;
  const text = element.textContent?.normalize('NFC').replace(/\u00ad/g, '').replace(/\s+/gu, ' ').trim();
  if (!text || text.length < 8) return undefined;

  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    first = Math.imul(first ^ unit, 0x01000193);
    second = Math.imul(second ^ unit, 0x85ebca6b);
  }
  return 'v1:' + hex(first) + hex(second);
}

export function restorePassage(root: Element, path: string, key?: string | null): Element | null {
  const original = resolvePassage(root, path);
  if (!key || !/^v1:[0-9a-f]{16}$/.test(key) || passageKey(original) === key) return original;

  let match: Element | null = null;
  for (const candidate of Array.from(root.querySelectorAll(passageBlocks))) {
    if (passageKey(candidate) !== key) continue;
    if (match) return original;
    match = candidate;
  }
  return match ?? original;
}
