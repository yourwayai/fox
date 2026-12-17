import mermaid from 'mermaid';
import { sanitizeMermaidSvg } from '../src/utils/mermaidSecurity';

const resultList = document.querySelector<HTMLOListElement>('#results');
const status = document.querySelector<HTMLOutputElement>('#status');

function assertNoActiveSvgContent(svgText: string, testName: string): void {
  const container = document.createElement('div');
  container.innerHTML = svgText;

  const svg = container.querySelector('svg');
  if (!svg) throw new Error(`${testName}: sanitized output should contain an SVG`);
  if (svg.querySelector('script, foreignObject, iframe, object, embed, image')) {
    throw new Error(`${testName}: active or external-content elements survived sanitization`);
  }

  for (const element of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name)) {
        throw new Error(`${testName}: event attribute ${attribute.name} survived sanitization`);
      }
      if (/^(?:href|xlink:href)$/i.test(attribute.name) && /^\s*(?:javascript|vbscript|data):/i.test(attribute.value)) {
        throw new Error(`${testName}: dangerous URL survived sanitization`);
      }
    }
  }

  if (svg.outerHTML.includes('tracker.example')) {
    throw new Error(`${testName}: external CSS/image beacon URL survived sanitization`);
  }
}

async function run(): Promise<void> {
  if (!resultList || !status) throw new Error('Security check page is missing its results elements');

  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
  const checks: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'Strict Mermaid mode disables JavaScript click links',
      run: async () => {
        const { svg } = await mermaid.render(
          'mermaid-security-click',
          'flowchart TD\nA[Node]\nclick A "javascript:alert(1)" "Run"'
        );
        assertNoActiveSvgContent(sanitizeMermaidSvg(svg), 'Mermaid click link');
      },
    },
    {
      name: 'HTML label payload stays inert',
      run: async () => {
        const { svg } = await mermaid.render(
          'mermaid-security-html-label',
          'flowchart TD\nA["<img src=x onerror=alert(1)>"]'
        );
        assertNoActiveSvgContent(sanitizeMermaidSvg(svg), 'Mermaid HTML label');
      },
    },
    {
      name: 'CSS URL beacon from Mermaid themeCSS directive is removed',
      run: async () => {
        // Mermaid's flowchart `style` directive rejects raw url() tokens, so the
        // beacon is injected through the init themeCSS config instead. This
        // exercises a diagram Mermaid actually renders.
        const { svg } = await mermaid.render(
          'mermaid-security-css-url',
          '%%{init: {"themeCSS": ".node rect { fill: url(https://tracker.example/pixel.svg); }"}}%%\nflowchart TD\nA[Node]'
        );
        if (!svg.includes('tracker.example')) {
          throw new Error('Mermaid CSS URL fixture no longer emits an external url() beacon');
        }
        assertNoActiveSvgContent(sanitizeMermaidSvg(svg), 'Mermaid CSS URL');
      },
    },
    {
      name: 'Raw SVG script, HTML integration, event handlers, and dangerous URLs are removed',
      run: async () => {
        const payload = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
          <style>.beacon { fill: u\\72l(https://tracker.example/escaped.svg); background-image: image-set("https://tracker.example/retina.png" 1x); }</style>
          <script>alert(1)</script>
          <foreignObject><img src="x" onerror="alert(1)" /></foreignObject>
          <a href="javascript:alert(1)" onclick="alert(1)"><text>open</text></a>
          <image href="https://tracker.example/pixel.svg" />
        </svg>`;
        assertNoActiveSvgContent(sanitizeMermaidSvg(payload), 'Injected SVG payload');
      },
    },
  ];

  let failures = 0;
  for (const check of checks) {
    const item = document.createElement('li');
    try {
      await check.run();
      item.textContent = `PASS — ${check.name}`;
      item.dataset.result = 'pass';
    } catch (error) {
      failures++;
      item.textContent = `FAIL — ${check.name}: ${error instanceof Error ? error.message : String(error)}`;
      item.dataset.result = 'fail';
    }
    resultList.append(item);
  }

  status.textContent = failures === 0 ? 'All browser checks passed.' : `${failures} browser check(s) failed.`;
  status.dataset.status = failures === 0 ? 'pass' : 'fail';
  if (failures > 0) throw new Error(status.textContent);
}

void run();
