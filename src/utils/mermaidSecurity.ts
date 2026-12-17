import DOMPurify from 'dompurify';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * CSSOM serializes CSS escapes and comments before we inspect a declaration,
 * so escaped or comment-separated `url(...)` tokens cannot hide a resource
 * URL from this check. Local SVG paint-server references such as
 * `url(#arrowhead)` remain available to Mermaid.
 */
function matchingCssParen(value: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;

  for (let index = openIndex; index < value.length; index++) {
    const char = value[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }

    if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return index;
  }

  return -1;
}

function splitCssFunctionArguments(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  let start = 0;

  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }

    if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }

  parts.push(value.slice(start).trim());
  return parts;
}

function parseCssString(value: string): string | null {
  const quote = value[0];
  if (quote !== '"' && quote !== "'") return null;

  let escaped = false;
  for (let index = 1; index < value.length; index++) {
    const char = value[index];
    if (escaped) escaped = false;
    else if (char === '\\') escaped = true;
    else if (char === quote) return value.slice(1, index);
  }

  return null;
}

function hasExternalCssResource(cssValue: string): boolean {
  // Callers pass CSSOM-normalized values, so escaped identifiers and comments
  // have already been parsed using the browser's CSS tokenizer.
  let quote: string | null = null;
  let escaped = false;

  for (let index = 0; index < cssValue.length; index++) {
    const char = cssValue[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (!/[a-z_-]/i.test(char)) continue;
    const nameStart = index;
    while (index + 1 < cssValue.length && /[a-z0-9_-]/i.test(cssValue[index + 1])) index++;
    const name = cssValue.slice(nameStart, index + 1).toLowerCase();
    let openIndex = index + 1;
    while (openIndex < cssValue.length && /\s/.test(cssValue[openIndex])) openIndex++;
    if (cssValue[openIndex] !== '(') continue;

    const closeIndex = matchingCssParen(cssValue, openIndex);
    if (closeIndex < 0) return true;
    const argsText = cssValue.slice(openIndex + 1, closeIndex).trim();
    const args = splitCssFunctionArguments(argsText);

    if (name === 'url') {
      const target = (parseCssString(argsText) ?? argsText).trim();
      if (!target.startsWith('#')) return true;
    }

    if (name === 'image') {
      const target = parseCssString(args[0] || '')?.trim();
      if (target && !target.startsWith('#')) return true;
    }

    if (name === 'image-set' || name === '-webkit-image-set') {
      const hasExternalStringSource = args.some((candidate) => {
        const target = parseCssString(candidate)?.trim();
        return target !== undefined && target !== null && !target.startsWith('#');
      });
      if (hasExternalStringSource) return true;
    }

    // Recurse into nested functions too: cross-fade(), gradients, and similar
    // constructs can contain url() or image() sources.
    if (hasExternalCssResource(argsText)) return true;

    // Continue scanning after this function; nested functions were checked
    // recursively above.
    index = closeIndex;
  }

  return false;
}

function stripExternalUrlsFromDeclarations(style: CSSStyleDeclaration): void {
  for (let index = style.length - 1; index >= 0; index--) {
    const property = style.item(index);
    if (hasExternalCssResource(style.getPropertyValue(property))) {
      style.removeProperty(property);
    }
  }
}

function stripExternalUrlsFromRules(
  rules: CSSRuleList,
  deleteRule: (index: number) => void
): void {
  for (let index = rules.length - 1; index >= 0; index--) {
    const rule = rules[index];

    // Do not retain imports, even when CSSOM accepts them in a detached sheet.
    if (rule.type === CSSRule.IMPORT_RULE) {
      deleteRule(index);
      continue;
    }

    const style = (rule as CSSStyleRule).style;
    if (style && typeof style.removeProperty === 'function') {
      stripExternalUrlsFromDeclarations(style);
    }

    const groupedRule = rule as CSSGroupingRule;
    const nestedRules = groupedRule.cssRules;
    if (nestedRules && typeof groupedRule.deleteRule === 'function') {
      stripExternalUrlsFromRules(nestedRules, (nestedIndex) => groupedRule.deleteRule(nestedIndex));
    }

    // Catch resource-bearing descriptors or other CSS rule forms without a
    // mutable CSSStyleDeclaration. At this point cssText is CSSOM-normalized.
    if (hasExternalCssResource(rule.cssText)) {
      deleteRule(index);
    }
  }
}

function createDetachedStyleSheet(cssText: string): CSSStyleSheet | null {
  if (typeof CSSStyleSheet !== 'undefined') {
    try {
      const sheet = new CSSStyleSheet();
      if (typeof sheet.replaceSync === 'function') {
        sheet.replaceSync(cssText);
        return sheet;
      }
    } catch {
      // Fall through to an inert document for WebKit versions without the
      // constructable stylesheet API or for CSS rejected by replaceSync.
    }
  }

  try {
    const inertDocument = document.implementation.createHTMLDocument('Fox SVG CSS sanitizer');
    const styleElement = inertDocument.createElement('style');
    styleElement.disabled = true;
    styleElement.textContent = cssText;
    inertDocument.head.append(styleElement);
    return styleElement.sheet;
  } catch {
    return null;
  }
}

function sanitizeSvgCss(svgRoot: SVGSVGElement): void {
  for (const styleElement of Array.from(svgRoot.querySelectorAll('style'))) {
    const sheet = createDetachedStyleSheet(styleElement.textContent || '');
    if (!sheet) {
      // Fail closed if the browser cannot parse the stylesheet safely.
      styleElement.remove();
      continue;
    }

    stripExternalUrlsFromRules(sheet.cssRules, (index) => sheet.deleteRule(index));
    styleElement.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
  }

  for (const element of [svgRoot, ...Array.from(svgRoot.querySelectorAll<SVGElement>('*'))]) {
    stripExternalUrlsFromDeclarations(element.style);

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.localName.toLowerCase();
      const value = attribute.value.trim();

      if (name === 'href') {
        // Only links may point out of the SVG. Other href-bearing SVG elements
        // (for example <use> or <feImage>) can fetch resources automatically.
        if (element.localName.toLowerCase() !== 'a' && !value.startsWith('#')) {
          element.removeAttributeNode(attribute);
        }
        continue;
      }

      if (name === 'style') continue;

      // SVG presentation attributes such as fill, filter and marker-end are
      // CSS values too. Let CSSOM normalize their values before checking URLs.
      const probe = document.createElementNS(SVG_NAMESPACE, 'g');
      probe.style.setProperty(name, attribute.value);
      const parsedValue = probe.style.getPropertyValue(name);
      if (parsedValue && hasExternalCssResource(parsedValue)) {
        element.removeAttributeNode(attribute);
      }
    }
  }
}

/**
 * Mermaid diagrams come from user documents or AI responses. Keep only SVG
 * markup and remove HTML integration points and embedded active content before
 * React inserts the generated markup into the page.
 */
export function sanitizeMermaidSvg(svg: string): string {
  if (typeof window === 'undefined' || !svg) return '';

  const purifiedSvg = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: ['foreignObject', 'script', 'iframe', 'object', 'embed', 'image'],
    RETURN_TRUSTED_TYPE: false,
  }) as string;

  try {
    const svgDocument = new DOMParser().parseFromString(purifiedSvg, 'image/svg+xml');
    const root = svgDocument.documentElement;
    if (root.localName.toLowerCase() !== 'svg' || svgDocument.querySelector('parsererror')) return '';

    sanitizeSvgCss(root as unknown as SVGSVGElement);
    return new XMLSerializer().serializeToString(root);
  } catch {
    // Invalid or unsupported SVG/CSS is not inserted into the live document.
    return '';
  }
}
