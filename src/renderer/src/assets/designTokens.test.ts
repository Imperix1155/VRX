/// <reference types="node" />

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import ts from 'typescript'
import { optimize } from '@tailwindcss/node'
import { describe, expect, it } from 'vitest'

const rendererRoot = join(process.cwd(), 'src/renderer')
const rendererSource = join(rendererRoot, 'src')
const tokenDeclaration = join(rendererSource, 'assets/main.css')
const rendererEntry = join(rendererRoot, 'index.html')
const fontDirectory = join(rendererSource, 'assets/fonts')
const fontSources = JSON.parse(readFileSync(join(fontDirectory, 'SOURCES.json'), 'utf8')) as {
  fonts: Record<
    string,
    {
      package: string
      version: string
      tarball: string
      fontFile: string
      fontSha256: string
      licenseFile: string
      licenseSha256: string
    }
  >
}
const css = readFileSync(tokenDeclaration, 'utf8')
const indexHtml = readFileSync(rendererEntry, 'utf8')
const sourceExtensions = new Set([
  '.css',
  '.html',
  '.js',
  '.jsx',
  '.less',
  '.sass',
  '.scss',
  '.ts',
  '.tsx'
])
const tailwindColorChannels = String.raw`(?:accent|bg|border(?:-[xytrblse])?|caret|decoration|divide(?:-[xy])?|fill|from|outline|placeholder|ring(?:-offset)?|shadow|stroke|text|to|via)`
const tailwindPalette = String.raw`(?:amber|black|blue|cyan|emerald|fuchsia|gray|green|indigo|lime|neutral|orange|pink|purple|red|rose|sky|slate|stone|teal|violet|white|yellow|zinc)`
const cssNamedColors = String.raw`(?:aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgray|darkgreen|darkgrey|darkkhaki|darkmagenta|darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|darkslateblue|darkslategray|darkslategrey|darkturquoise|darkviolet|deeppink|deepskyblue|dimgray|dimgrey|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gray|green|greenyellow|grey|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|lightblue|lightcoral|lightcyan|lightgoldenrodyellow|lightgray|lightgreen|lightgrey|lightpink|lightsalmon|lightseagreen|lightskyblue|lightslategray|lightslategrey|lightsteelblue|lightyellow|lime|limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|mediumpurple|mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|mediumvioletred|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orange|orangered|orchid|palegoldenrod|palegreen|paleturquoise|palevioletred|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategray|slategrey|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen)`
const rawColorPatterns = [
  new RegExp(String.raw`\b${tailwindColorChannels}-${tailwindPalette}(?:-|\/|\b)`),
  new RegExp(String.raw`\b${tailwindColorChannels}-\[[a-z]+\]`, 'i'),
  new RegExp(
    String.raw`\b(?:color|background(?:-color)?|border(?:-[a-z]+)?|outline|fill|stroke|box-shadow|text-shadow)\s*:\s*${cssNamedColors}\b`,
    'i'
  ),
  /#[\da-f]{3,8}\b/i,
  /\b(?:color|hsla?|hwb|lab|lch|oklab|oklch|rgba?)\s*\(/i
]

function themeBlock(selector: string): string {
  const match = css.match(
    new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*{([^}]+)}`)
  )
  expect(match, `${selector} theme block`).not.toBeNull()
  return match?.[1] ?? ''
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return sourceExtensions.has(extname(entry.name)) ? [path] : []
  })
}

function stripScriptComments(source: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, source)
  const chunks: string[] = []

  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token !== ts.SyntaxKind.SingleLineCommentTrivia &&
      token !== ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      chunks.push(scanner.getTokenText())
    }
  }

  return chunks.join('')
}

function scannableCss(source: string, path: string | null): string {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '')
  if (path !== tokenDeclaration) return withoutComments

  return withoutComments.replace(
    /(?:^|(?<=[}\n]))\s*((?::root)|(?:\[data-theme=(?:"light"|'light')\]))\s*{([^{}]*)}/g,
    (_match: string, selector: string, body: string) => {
      const sanitizedBody = body.replace(
        /(--[\w-]+\s*:)\s*[^;]+;/g,
        '$1 var(--raw-color-guard-allowed);'
      )

      return `${selector} {${sanitizedBody}}`
    }
  )
}

function scannableSource(source: string, extension: string, path: string | null): string {
  if (['.css', '.less', '.sass', '.scss'].includes(extension)) return scannableCss(source, path)
  if (extension === '.html') {
    // Strip HTML comments to a fixpoint — a single pass can leave a `<!--`
    // behind on nested/crafted input (CodeQL: incomplete multi-char sanitization).
    let stripped = source
    let prev: string
    do {
      prev = stripped
      stripped = stripped.replace(/<!--[\s\S]*?-->/g, '')
    } while (stripped !== prev)
    return stripped
  }
  return stripScriptComments(source)
}

function rawColorViolations(
  source: string,
  extension = '.tsx',
  path: string | null = null
): string[] {
  const scannable = scannableSource(source, extension, path)
  return rawColorPatterns.flatMap((pattern) => scannable.match(pattern) ?? [])
}

/** Collect every `@layer components { … }` span in (comment-stripped) CSS by
 *  brace-counting. Shared by the .glass / .glass-frosted layer pins. */
function componentsLayerSpans(code: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  for (const layer of code.matchAll(/@layer components/g)) {
    const openBrace = code.indexOf('{', layer.index)
    let depth = 0
    for (let i = openBrace; i < code.length; i++) {
      if (code[i] === '{') depth++
      else if (code[i] === '}' && --depth === 0) {
        spans.push([openBrace, i])
        break
      }
    }
  }
  return spans
}

describe('renderer design token contract', () => {
  it.each([
    [
      'Inter',
      '@fontsource-variable/inter',
      '5.3.0',
      '3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62',
      '3b0a5fca3d17942cde889069889dedbbbd075e9b599968c82a95f4d944e9b345'
    ],
    [
      'VT323',
      '@fontsource/vt323',
      '5.3.0',
      '8ddbebcc1048154132e1d78eb9b1f7850bca1b7d857035ccf1cb4318ebc615b6',
      '27d9af34210253e7ca1251fbace86c6f65b40031d6ce1a75493a1b2093631298'
    ]
  ])(
    'bundles the pinned, licensed %s WOFF2 face',
    (family, packageName, version, fontSha256, licenseSha256) => {
      const source = fontSources.fonts[family]
      if (!source) throw new Error(`missing SOURCES.json entry for ${family}`)
      expect(source.package).toBe(packageName)
      expect(source.version).toBe(version)
      expect(source.tarball).toBe(
        `https://registry.npmjs.org/${packageName}/-/${packageName.split('/').at(-1)}-${version}.tgz`
      )

      const font = readFileSync(join(fontDirectory, source.fontFile))
      const license = readFileSync(join(fontDirectory, source.licenseFile), 'utf8')

      expect(font.subarray(0, 4).toString('ascii')).toBe('wOF2')
      expect(createHash('sha256').update(font).digest('hex')).toBe(fontSha256)
      expect(createHash('sha256').update(license).digest('hex')).toBe(licenseSha256)
      expect(source.fontSha256).toBe(fontSha256)
      expect(source.licenseSha256).toBe(licenseSha256)
      expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1')
      expect(license).toMatch(/^Copyright /)
    }
  )

  it.each([
    ['Inter', '400 800', 'inter-latin-wght-normal.woff2'],
    ['VT323', '400', 'vt323-latin-400-normal.woff2']
  ])('loads %s from its local WOFF2 asset', (family, weight, fontFile) => {
    const face = css.match(
      new RegExp(`@font-face\\s*{[^}]*font-family:\\s*['"]${family}['"][^}]*}`, 's')
    )?.[0]

    expect(face, `${family} @font-face`).toBeDefined()
    expect(face).toMatch(new RegExp(`font-weight:\\s*${weight.replace(' ', '\\s+')};`))
    expect(face).toContain(`url('./fonts/${fontFile}')`)
    expect(face).toMatch(/format\('woff2(?:-variations)?'\)/)
    expect(face).toMatch(/font-display:\s*swap;/)
  })

  it('restricts renderer fonts to local files', () => {
    const csp = indexHtml.match(/Content-Security-Policy[\s\S]*?content="([^"]+)"/)?.[1]

    expect(csp).toBeDefined()
    expect(csp).toMatch(/(?:^|;)\s*font-src\s+'self'\s*(?:;|$)/)
    expect(indexHtml).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/)
  })

  it.each([':root', "[data-theme='light']"])(
    '%s defines every shared surface and error token',
    (selector) => {
      const block = themeBlock(selector)

      expect(block).toMatch(/--border:\s*[^;]+;/)
      expect(block).toMatch(/--surface-hover:\s*[^;]+;/)
      expect(block).toMatch(/--control-fill:\s*[^;]+;/)
      expect(block).toMatch(/--control-fill-hover:\s*[^;]+;/)
      expect(block).toMatch(/--error:\s*[^;]+;/)
    }
  )

  it.each([
    [
      ':root',
      [
        ['--policy-public', 'ed7ab6'],
        ['--policy-public-text', 'ed7ab6'],
        ['--policy-private', '62d3e8'],
        ['--policy-private-text', '62d3e8']
      ]
    ],
    [
      "[data-theme='light']",
      [
        ['--policy-public', 'c84f91'],
        ['--policy-public-text', '8b3265'],
        ['--policy-private', '228eaa'],
        ['--policy-private-text', '17667a']
      ]
    ]
  ] as const)('%s pins the approved Rose and Ice policy-space tokens', (selector, tokens) => {
    const block = themeBlock(selector)

    for (const [name, hex] of tokens) {
      expect(block).toContain(`${name}: ${['#', hex].join('')};`)
    }
  })

  it.each([
    ['Tailwind palette utility', ['hover:bg', 'white/10'].join('-')],
    ['Tailwind gradient stop', ['from', 'blue-500'].join('-')],
    ['Tailwind placeholder', ['placeholder', 'zinc-400'].join('-')],
    ['Tailwind border axis', ['border-x', 'red-500'].join('-')],
    ['Tailwind ring offset', ['ring-offset', 'slate-950'].join('-')],
    ['Tailwind fill', ['fill', 'emerald-300'].join('-')],
    ['Tailwind stroke', ['stroke', 'amber-700'].join('-')],
    ['arbitrary named color', ['bg-[', 'rebeccapurple', ']'].join('')],
    ['arbitrary hex color', ['border-t-[', '#', '123456', ']'].join('')],
    ['hex literal', ['#', 'f0c'].join('')],
    ['RGB function', ['rgb', '(1 2 3 / 50%)'].join('')],
    ['modern color function', ['oklch', '(50% 0.2 30)'].join('')]
  ])('detects a raw %s', (_name, source) => {
    expect(rawColorViolations(source)).not.toHaveLength(0)
  })

  it.each([
    'bg-[var(--control-fill)]',
    'hover:bg-[var(--control-fill-hover)]',
    'color: var(--text);',
    'motion-safe:transition-colors'
  ])('allows semantic token usage: %s', (source) => {
    expect(rawColorViolations(source)).toEqual([])
  })

  it.each([
    [
      '/* ',
      ['bg', 'red-500'].join('-'),
      ' ',
      ['#', 'fff'].join(''),
      ' ',
      ['rgb', '(1 2 3)'].join(''),
      ' */ bg-[var(--control-fill)]'
    ].join(''),
    ['// ', ['text', 'blue-500'].join('-'), '\ncolor: var(--text);'].join('')
  ])('ignores raw colors in comments: %s', (source) => {
    expect(rawColorViolations(source)).toEqual([])
  })

  it('allows raw color values only in authoritative token declarations', () => {
    const fixture = [
      ':root { --fixture: ',
      ['#', 'fff'].join(''),
      '; } [data-theme="light"] { --fixture: ',
      ['rgb', '(1 2 3)'].join(''),
      '; }'
    ].join('')

    expect(rawColorViolations(fixture, '.css', tokenDeclaration)).toEqual([])
  })

  it('rejects local token declarations outside the authoritative token file', () => {
    const fixture = [':root { --fixture: ', ['#', 'fff'].join(''), '; }'].join('')

    expect(
      rawColorViolations(fixture, '.css', join(rendererSource, 'components/local.css'))
    ).not.toHaveLength(0)
  })

  it.each([
    ['body { background: ', ['#', 'fff'].join(''), '; }'].join(''),
    ['.component { color: ', ['rgb', '(1 2 3)'].join(''), '; }'].join(''),
    [':root { color: ', ['hsl', '(0 0% 0%)'].join(''), '; }'].join(''),
    [':root .component { --fixture: ', ['#', 'fff'].join(''), '; }'].join(''),
    ['[data-theme="light"] .component { --fixture: ', ['#', 'fff'].join(''), '; }'].join('')
  ])('rejects raw component CSS: %s', (source) => {
    expect(
      rawColorViolations(source, '.css', join(rendererSource, 'components/local.css'))
    ).not.toHaveLength(0)
  })

  it('includes renderer entry HTML in the guarded source extensions', () => {
    expect(sourceFiles(rendererRoot)).toContain(join(rendererRoot, 'index.html'))
  })

  it('keeps raw colors out of renderer source except the token declaration', () => {
    const violations = sourceFiles(rendererRoot).flatMap((path) =>
      rawColorViolations(readFileSync(path, 'utf8'), extname(path), path).map(
        (match) => `${relative(rendererRoot, path)}: ${match}`
      )
    )

    expect(violations).toEqual([])
  })

  it('keeps .glass inside @layer components so positioning utilities can win (VRX-225)', () => {
    // The v0.10.0 in-flow-drawer bug: `.glass { position: relative }` as
    // UNLAYERED author CSS beats every Tailwind utility (unlayered > layered),
    // so `glass fixed` computed `relative` and the drawer rendered at the
    // bottom of the list. No runtime test can see a cascade fight (jsdom
    // doesn't cascade), so this structural check is the only available pin:
    // the `.glass` rule must be DECLARED within an `@layer components` block.
    // Comments narrate these exact tokens (the rule documents itself), so scan
    // comment-stripped CSS — matching prose would pin nothing.
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    expect(spans.length).toBeGreaterThan(0)
    // EVERY `.glass` selector must sit inside one of them. Checking only
    // the first occurrence would let a later unlayered `.glass` rule silently
    // re-beat the `fixed` utility (Codex review catch, VRX-225). The selector
    // pattern also matches `.glass-frosted` / `.glass::before` — those must
    // live in the layer too, and they do.
    const occurrences = [...code.matchAll(/\.glass[^{}]*\{/g)]
    expect(occurrences.length).toBeGreaterThan(0)
    for (const occ of occurrences) {
      const at = occ.index
      expect(
        spans.some(([start, end]) => at > start && at < end),
        `.glass rule at index ${at} is OUTSIDE @layer components — it would beat position utilities again`
      ).toBe(true)
    }
  })

  it('keeps .glass-frosted inside @layer components and on the frost token (VRX-226)', () => {
    // Same cascade reasoning as the .glass pin above: the frosted modifier
    // must live in @layer components (source order after .glass carries the
    // override of the `background:` shorthand's implicit transparent color).
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    expect(spans.length).toBeGreaterThan(0)

    const rule = /\.glass-frosted\s*{([^{}]*)}/g
    const declarations = [...code.matchAll(rule)]
    expect(declarations.length).toBeGreaterThan(0)
    for (const decl of declarations) {
      const at = decl.index
      expect(
        spans.some(([start, end]) => at > start && at < end),
        `.glass-frosted rule at index ${at} is OUTSIDE @layer components`
      ).toBe(true)
      // Var-only (the raw-color guard allows no rgba outside the token
      // blocks): the underlay color comes from the themed --glass-frost token,
      // and BOTH filter longhands consume the frosted blur token.
      expect(decl[1]).toMatch(/background-color:\s*var\(--glass-frost\)\s*;/)
      expect(decl[1]).toMatch(/(?<!-webkit-)backdrop-filter:\s*var\(--glass-blur-frosted\)\s*;/)
      expect(decl[1]).toMatch(/-webkit-backdrop-filter:\s*var\(--glass-blur-frosted\)\s*;/)
    }

    // ORDER is load-bearing, not stylistic: .glass-frosted and .glass share
    // specificity, and .glass's `background:` shorthand resets background-color
    // to transparent — if the modifier ever moves BEFORE .glass, the underlay
    // silently vanishes and list text bleeds through again (Codex review,
    // VRX-226). Assert every base .glass rule precedes every .glass-frosted rule.
    const baseGlass = [...code.matchAll(/\.glass\s*{/g)]
    expect(baseGlass.length).toBeGreaterThan(0)
    const lastBase = Math.max(...baseGlass.map((m) => m.index))
    const firstFrosted = Math.min(...declarations.map((m) => m.index))
    expect(
      firstFrosted,
      '.glass-frosted must come AFTER the base .glass rule (source order carries the override)'
    ).toBeGreaterThan(lastBase)

    // Theme parity: both token blocks must define the frost pair — dropping the
    // light overrides would silently inherit the dark frost.
    const root = css.match(/:root\s*{[\s\S]*?\n}/)?.[0] ?? ''
    const light = css.match(/\[data-theme=['"]light['"]\]\s*{[\s\S]*?\n}/)?.[0] ?? ''
    for (const [name, block] of [
      [':root', root],
      ["[data-theme='light']", light]
    ] as const) {
      expect(block, `${name} token block not found`).not.toBe('')
      expect(block, `${name} is missing --glass-frost`).toContain('--glass-frost:')
      expect(block, `${name} is missing --glass-blur-frosted`).toContain('--glass-blur-frosted:')
    }
  })

  it('keeps .glass-frosted-heavy inside @layer components and on the heavy frost token (VRX-245)', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    expect(spans.length).toBeGreaterThan(0)

    const rule = /\.glass-frosted-heavy\s*{([^{}]*)}/g
    const declarations = [...code.matchAll(rule)]
    expect(declarations.length).toBeGreaterThan(0)
    for (const decl of declarations) {
      const at = decl.index
      expect(
        spans.some(([start, end]) => at > start && at < end),
        `.glass-frosted-heavy rule at index ${at} is OUTSIDE @layer components`
      ).toBe(true)
      expect(decl[1]).toMatch(/background-color:\s*var\(--glass-frost-heavy\)\s*;/)
      expect(decl[1]).toMatch(/(?<!-webkit-)backdrop-filter:\s*var\(--glass-blur-frosted\)\s*;/)
      expect(decl[1]).toMatch(/-webkit-backdrop-filter:\s*var\(--glass-blur-frosted\)\s*;/)
    }

    // Source order: the heavy modifier must follow the base .glass rule so its
    // background-color override wins over the .glass shorthand.
    const baseGlass = [...code.matchAll(/\.glass\s*{/g)]
    expect(baseGlass.length).toBeGreaterThan(0)
    const lastBase = Math.max(...baseGlass.map((m) => m.index))
    const firstHeavy = Math.min(...declarations.map((m) => m.index))
    expect(
      firstHeavy,
      '.glass-frosted-heavy must come AFTER the base .glass rule (source order carries the override)'
    ).toBeGreaterThan(lastBase)

    // Theme parity for the heavy frost token too — exact values, not just
    // presence (a typo'd or dark-value-in-light copy/paste would still pass
    // a bare "exists" check). Built via join() rather than a literal so the
    // raw-color guard above doesn't flag this fixture as a source violation.
    const root = css.match(/:root\s*{[\s\S]*?\n}/)?.[0] ?? ''
    const light = css.match(/\[data-theme=['"]light['"]\]\s*{[\s\S]*?\n}/)?.[0] ?? ''
    for (const [name, block, value] of [
      [':root', root, ['rgba', '(13, 15, 22, 0.94)'].join('')],
      ["[data-theme='light']", light, ['rgba', '(250, 251, 253, 0.96)'].join('')]
    ] as const) {
      expect(block, `${name} is missing --glass-frost-heavy`).toContain(
        `--glass-frost-heavy: ${value};`
      )
    }
  })

  it('keeps the explicit information material opaque and composable with platform tint (VRX-276)', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    const rule = /\.glass-information\s*{([^{}]*)}/g
    const declarations = [...code.matchAll(rule)]
    expect(declarations).toHaveLength(1)
    const declaration = declarations[0]
    if (declaration === undefined) throw new Error('glass-information declaration is missing')
    expect(spans.some(([start, end]) => declaration.index > start && declaration.index < end)).toBe(
      true
    )
    expect(declaration[1]).toMatch(/background-color:\s*var\(--glass-information\)\s*;/)

    // Tint must override only the image. Its old shorthand cleared the opaque
    // information backing after the modifier had applied it.
    for (const selector of ['tint-vrc', 'tint-cvr']) {
      const tint = new RegExp(`\\.${selector}\\s*{([^{}]*)}`).exec(code)?.[1] ?? ''
      expect(tint).toMatch(/background-image:\s*var\(--tint-(?:vrc|cvr)-bg\)\s*;/)
      expect(tint).not.toMatch(/background:\s*/)
    }

    const root = css.match(/:root\s*{[\s\S]*?\n}/)?.[0] ?? ''
    const light = css.match(/\[data-theme=['"]light['"]\]\s*{[\s\S]*?\n}/)?.[0] ?? ''
    for (const [name, block, value] of [
      [':root', root, ['rgb', '(13, 15, 22)'].join('')],
      ["[data-theme='light']", light, ['rgb', '(255, 255, 255)'].join('')]
    ] as const) {
      expect(block, `${name} is missing opaque information material`).toContain(
        `--glass-information: ${value};`
      )
    }
  })

  // Owner, 2026-11-04: small parts over pictures are glass chips. Their word
  // sits on a heavy card-color frost over the blurred art, never on bare art.
  const chipFrost = /color-mix\(in srgb, var\(--glass-information\) 74%, transparent\)/

  it('backs the Where access pill with a heavy card-color frost, so art glows through but never sits bare under its word', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = /(?:^|\n)\.linked-world-pill\s*{([^{}]*)}/.exec(code)?.[1] ?? ''
    expect(rule).toMatch(chipFrost)
    expect(rule).toMatch(/(?<!-webkit-)backdrop-filter:\s*var\(--glass-blur\)\s*;/)
    // No theme or state swaps it for a see-through backing.
    const rules = [...code.matchAll(/([^{}]*\.linked-world-pill[^{}]*){([^{}]*)}/g)]
    expect(rules.map(([, selector]) => selector!.trim())).toContain('.linked-world-pill')
    for (const [, selector, body] of rules) {
      if (selector!.trim() !== '.linked-world-pill')
        expect(body, selector).not.toMatch(/background/)
    }
  })

  it('gives dark picture badges a heavy card-color frost, so art never sits bare under their word', () => {
    const root = css.match(/:root\s*{[\s\S]*?\n}/)?.[0] ?? ''
    for (const platform of ['vrc', 'cvr']) {
      expect(root).toContain(
        `--plat-${platform}-picture-badge-bg: color-mix(in srgb, var(--glass-information) 74%, transparent);`
      )
    }
  })

  it('backs the platform tag over a picture with its tint on a heavy card-color frost', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = /\.linked-world-tags \.linked-world-platform\s*{([^{}]*)}/.exec(code)?.[1] ?? ''
    expect(rule).toMatch(/linear-gradient\(var\(--linked-badge-bg\),\s*var\(--linked-badge-bg\)\)/)
    expect(rule).toMatch(chipFrost)
  })
})

describe('compiled glass material', () => {
  it.each(['glass', 'glass-frosted', 'glass-frosted-heavy', 'glass-layer', 'glass-chip'])(
    'preserves the standard backdrop-filter through Tailwind optimization for .%s',
    (className) => {
      const rules = [
        ...css
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .matchAll(new RegExp(`\\.${className}\\s*\\{[^{}]*\\}`, 'g'))
      ]
      expect(rules).toHaveLength(1)
      // Exercise the same optimizer as @tailwindcss/vite. Source declarations
      // alone can pass while emitted CSS loses the only property Electron accepts.
      const emitted = optimize(rules[0]![0], { minify: true }).code
      expect(emitted).toMatch(/(?<!-webkit-)backdrop-filter:var\(--glass-blur(?:-frosted)?\)/)
    }
  )

  it('blurs back panels and sheets on a layer under their content, after the information backing', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    // The element itself never takes a backdrop-filter: that would make it the
    // containing block for fixed descendants (the friend drawer sits inside the
    // Friends list panel).
    const base = /\.glass-panel,\s*\.glass-sheet\s*\{([^{}]*)\}/.exec(code)
    expect(base).not.toBeNull()
    expect(base![1]).toMatch(/(?<!-webkit-)backdrop-filter:\s*none\s*;/)
    expect(base![1]).toMatch(/background-color:\s*transparent\s*;/)
    const layer = /\.glass-panel::after,\s*\.glass-sheet::after\s*\{[^{}]*\}/.exec(code)
    expect(layer).not.toBeNull()
    const emitted = optimize(layer![0], { minify: true }).code
    expect(emitted).toMatch(/(?<!-webkit-)backdrop-filter:var\(--glass-blur-frosted\)/)
    expect(emitted).toMatch(/background-color:var\(--glass-panel\)/)
    expect(emitted).toMatch(/z-index:-2/)
    expect(code).toMatch(
      /\.glass-sheet::after\s*\{\s*background-color:\s*var\(--glass-sheet\)\s*;\s*\}/
    )
    for (const match of [base!, layer!]) {
      expect(spans.some(([start, end]) => match.index > start && match.index < end)).toBe(true)
    }
    // Same specificity as .glass-information, so it must follow it to win.
    const information = code.search(/\.glass-information\s*\{/)
    expect(base!.index).toBeGreaterThan(information)

    const root = css.match(/:root\s*{[\s\S]*?\n}/)?.[0] ?? ''
    const light = css.match(/\[data-theme=['"]light['"]\]\s*{[\s\S]*?\n}/)?.[0] ?? ''
    for (const block of [root, light]) {
      expect(block).toMatch(/--glass-panel:\s*rgba\(/)
      expect(block).toMatch(/--glass-sheet:\s*rgba\(/)
    }
  })

  it('lets every blur layer reach past the right and bottom edges, trimmed back to the box', () => {
    // On a scaled display the GPU blur can leave a flat strip along a blurred
    // box's right and bottom edges (a seam over a busy picture, 2026-11-09).
    // The blur layers reach past those edges and a clip-path trims them back,
    // so the strip is never on screen.
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    const layers = [
      /\.glass-panel::after,\s*\.glass-sheet::after\s*\{[^{}]*\}/.exec(code),
      /\.glass\.glass-layer:not\(\.overflow-hidden\)::after\s*\{[^{}]*\}/.exec(code)
    ]
    for (const layer of layers) {
      expect(layer).not.toBeNull()
      expect(spans.some(([start, end]) => layer!.index > start && layer!.index < end)).toBe(true)
      const emitted = optimize(layer![0], { minify: true }).code
      expect(emitted).toMatch(/(?<!-webkit-)backdrop-filter:var\(--glass-blur(?:-frosted)?\)/)
      expect(emitted).toMatch(/z-index:-2/)
      expect(emitted).toMatch(
        /inset:-1px calc\(-1px - var\(--glass-reach\)\) calc\(-1px - var\(--glass-reach\)\) -1px/
      )
      expect(emitted).toMatch(
        /clip-path:inset\(0 var\(--glass-reach\) var\(--glass-reach\) 0 round/
      )
    }
    // The card itself paints nothing under its blur layer; the ::before pane
    // carries the fill, face, sheen, border and lift above it.
    const card = /\.glass\.glass-layer:not\(\.overflow-hidden\)\s*\{([^{}]*)\}/.exec(code)
    expect(card).not.toBeNull()
    expect(card![1]).toMatch(/(?<!-webkit-)backdrop-filter:\s*none\s*;/)
    expect(card![1]).toMatch(/border-color:\s*transparent !important\s*;/)
    const pane = /\.glass\.glass-layer:not\(\.overflow-hidden\)::before\s*\{([^{}]*)\}/.exec(code)
    expect(pane).not.toBeNull()
    expect(pane![1]).toMatch(/background-color:\s*var\(--glass-layer\)\s*;/)
    expect(pane![1]).toMatch(/box-shadow:\s*var\(--glass-layer-depth\)\s*;/)
  })

  it('brightens reach cards on hover without a filter on the card itself', () => {
    // A filter on a reach card makes it a backdrop root and empties its blur
    // layer, and a card that clips its content blurs itself again with the
    // edge strip (the Hot instance card's bottom shifted on hover elsewhere,
    // 2026-11-09). Hover goes through .glass-hover instead.
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const spans = componentsLayerSpans(code)
    const hover = /\.glass\.glass-layer\.glass-hover:hover::after\s*\{[^{}]*\}/.exec(code)
    expect(hover).not.toBeNull()
    expect(spans.some(([start, end]) => hover!.index > start && hover!.index < end)).toBe(true)
    expect(optimize(hover![0], { minify: true }).code).toMatch(
      /(?<!-webkit-)backdrop-filter:var\(--glass-blur\) brightness\(1\.05\)/
    )
    const offenders = sourceFiles(join(rendererSource, 'components'))
      .filter((file) => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
      .flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(/className=\{?[`'"][^`'"]*[`'"]/g)]
          .map((match) => match[0])
          .filter((value) => /\bglass-layer\b/.test(value) && /\bhover:brightness-/.test(value))
          .map((value) => `${relative(rendererSource, file)}: ${value.slice(0, 80)}`)
      )
    expect(offenders).toEqual([])
  })

  it('backs canvas text and controls over a picture in both themes', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).toContain('[data-app-background] .canvas-text:not(:empty)')
    expect(code).toContain('[data-app-background] .canvas-control')
    expect(code).not.toContain("[data-theme='light'][data-app-background] .canvas-text")
    expect(code).not.toContain("[data-theme='light'][data-app-background] .canvas-control")
    const text = /\[data-app-background\] \.canvas-text:not\(:empty\)\s*\{([^{}]*)\}/.exec(
      code
    )?.[1]
    const control = /\[data-app-background\] \.canvas-control\s*\{([^{}]*)\}/.exec(code)?.[1]
    expect(text).toMatch(/background-color:\s*color-mix\(in srgb, var\(--glass-information\) 78%/)
    expect(control).toMatch(/--control-fill:\s*color-mix\(in srgb, var\(--glass-information\) 78%/)
    expect(control).toMatch(/border:\s*1px solid var\(--glass-border\)/)
    expect(control).toMatch(/(?<!-webkit-)backdrop-filter:\s*var\(--glass-blur\)/)
  })

  it('gives dark Layer 1 glass a card underlay over a picture', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule =
      /html\[data-app-background\]:not\(\[data-theme='light'\]\)\s*\.glass:not\([^)]+\)\s*\{([^{}]*)\}/.exec(
        code
      )
    expect(rule?.[1]).toMatch(/background-color:\s*var\(--glass-layer\)/)
  })

  it('keeps every glass-layer field on its own fill, never bg-transparent', () => {
    const offenders = sourceFiles(join(rendererSource, 'components'))
      .filter((file) => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
      .flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(/className=\{?[`'"][^`'"]*[`'"]/g)]
          .map((match) => match[0])
          .filter((value) => /\bglass-layer\b/.test(value) && /\bbg-transparent\b/.test(value))
          .map((value) => `${relative(rendererSource, file)}: ${value.slice(0, 120)}`)
      )
    expect(offenders).toEqual([])
  })

  it('keeps canvas-control hover on the control fill, never surface-hover', () => {
    const hoverConflict = /hover:bg-\[var\(--surface-hover\)\]/
    const offenders = sourceFiles(join(rendererSource, 'components'))
      .filter((file) => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8')
        const constants = new Map<string, string>()
        for (const match of source.matchAll(
          /const ([A-Z][A-Z0-9_]*) =\s*(?:\[([\s\S]*?)\]\.join\(' '\)|'([^']*)'|"([^"]*)")/g
        )) {
          const body = match[2]
            ? [...match[2].matchAll(/'([^']*)'|"([^"]*)"/g)]
                .map((part) => part[1] ?? part[2])
                .join(' ')
            : (match[3] ?? match[4] ?? '')
          constants.set(match[1]!, body)
        }
        const quoted = [...source.matchAll(/className=\{?[`'"][^`'"]*[`'"]/g)].map((match) =>
          match[0].replace(
            /\$\{([A-Z][A-Z0-9_]*)\}/g,
            (_, name: string) => constants.get(name) ?? ''
          )
        )
        const named = [...source.matchAll(/className=\{([A-Z][A-Z0-9_]*)\}/g)].map(
          (match) => constants.get(match[1]!) ?? ''
        )
        return [...quoted, ...named].flatMap((resolved) => {
          if (!/\bcanvas-control\b/.test(resolved) || !hoverConflict.test(resolved)) return []
          return [`${relative(rendererSource, file)}: ${resolved.slice(0, 140)}`]
        })
      })
    expect(offenders).toEqual([])
  })

  it('lifts default placeholder and hairline tokens so they stay readable on the canvas', () => {
    const root = themeBlock(':root')
    const light = themeBlock("[data-theme='light']")
    expect(root).toContain(`--text-faint: ${['rgba', '(216, 208, 242, 0.62)'].join('')};`)
    expect(root).toContain(`--border: ${['rgba', '(255, 255, 255, 0.18)'].join('')};`)
    expect(light).toContain(`--text-faint: ${['rgba', '(44, 41, 62, 0.68)'].join('')};`)
    expect(light).toContain(`--border: ${['rgba', '(36, 44, 64, 0.22)'].join('')};`)
  })

  it('skips the hidden backdrop blur under the opaque information backing', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rules = [...code.matchAll(/\.glass-information\s*\{[^{}]*\}/g)]
    expect(rules).toHaveLength(1)
    const emitted = optimize(rules[0]![0], { minify: true }).code
    expect(emitted).toMatch(/background-color:var\(--glass-information\)/)
    expect(emitted).toMatch(/(?<!-webkit-)backdrop-filter:none/)
    // Same specificity as the frost modifiers, so it must follow them to win.
    const lastFrost = Math.max(
      ...[...code.matchAll(/\.glass-frosted(?:-heavy)?\s*\{/g)].map((match) => match.index)
    )
    expect(rules[0]!.index).toBeGreaterThan(lastFrost)
  })
})
