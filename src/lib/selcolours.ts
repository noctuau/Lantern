/**
 * Rebuild the game's backtick colour codes from a selection of coloured output, so you can copy the
 * codes behind text the game coloured (e.g. a gradient someone posted), copy them as xterm codes, or
 * load the selection straight into the colour composer. Each colour run becomes `#rrggbb (truecolour,
 * the form Haven's codes use) or `NNN (the nearest xterm-256 colour); the default colour becomes `w,
 * and the whole thing ends with `w so a paste doesn't bleed. Colours are read as displayed, so an
 * xterm or palette colour comes out as its resolved hex (and, for xterm copy, maps back to an index).
 */
import { hexToXterm, xtermHex, type ColourMode } from './gradient';

export interface ColourSeg { text: string; hex: string | null } // hex null = the pane's default colour

/** Build a backtick-code string from coloured segments (truecolour `#rrggbb). Pure, unit-testable. */
export function buildColourCodes(segs: ColourSeg[]): string {
  let out = '', last = '';
  for (const s of segs) {
    if (!s.text) continue;
    const code = s.hex ? '`' + s.hex : '`w';
    if (code !== last) { out += code; last = code; }
    out += s.text;
  }
  if (!out) return '';
  if (last !== '`w') out += '`w';
  return out;
}

/**
 * Build a backtick-code string using xterm-256 codes (`NNN) instead of truecolour. Each colour run's
 * hex maps to the nearest xterm index; the index is zero-padded to 3 digits so a following text digit
 * can't be swallowed into the code. Returns '' if nothing is coloured.
 */
export function buildXtermCodes(segs: ColourSeg[]): string {
  let out = '', last = '', coloured = false;
  for (const s of segs) {
    if (!s.text) continue;
    const code = s.hex ? '`' + String(hexToXterm(s.hex)).padStart(3, '0') : '`w';
    if (s.hex) coloured = true;
    if (code !== last) { out += code; last = code; }
    out += s.text;
  }
  if (!out || !coloured) return '';
  if (last !== '`w') out += '`w';
  return out;
}

/** "rgb(100, 255, 51)" → "#64ff33"; null if it can't be parsed. */
export function rgbToHex(c: string | null | undefined): string | null {
  if (!c) return null;
  const m = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return null;
  const h = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return '#' + h(m[1]) + h(m[2]) + h(m[3]);
}

/**
 * The current selection as coloured segments, if it is inside an output pane; otherwise null. Reads
 * the displayed colour of each selected span (CSS vars resolved), with the pane's default colour as
 * null. Line breaks in the selection are kept as "\n" on the segment they end.
 */
export function selectionSegments(): ColourSeg[] | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const anchor = range.commonAncestorContainer;
  const anchorEl = (anchor.nodeType === 1 ? anchor : anchor.parentElement) as Element | null;
  const root = anchorEl?.closest('.output');
  if (!root) return null;
  const defaultHex = rgbToHex(getComputedStyle(root).color);

  const segs: ColourSeg[] = [];
  let curLine: Element | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) continue;
    const full = n.textContent ?? '';
    const start = n === range.startContainer ? range.startOffset : 0;
    const end = n === range.endContainer ? range.endOffset : full.length;
    const text = full.slice(start, end);
    if (!text) continue;
    const lineEl = n.parentElement?.closest('.line') ?? null;
    if (segs.length && lineEl !== curLine) segs[segs.length - 1].text += '\n'; // keep line breaks
    curLine = lineEl;
    let hex = n.parentElement ? rgbToHex(getComputedStyle(n.parentElement).color) : null;
    if (hex && defaultHex && hex.toLowerCase() === defaultHex.toLowerCase()) hex = null;
    segs.push({ text, hex });
  }
  return segs.length ? segs : null;
}

/**
 * The selection's colours as backtick truecolour codes (`#rrggbb), or null if it holds no colour or
 * isn't in an output pane.
 */
export function selectionColourCodes(): string | null {
  const segs = selectionSegments();
  if (!segs) return null;
  const codes = buildColourCodes(segs);
  return codes && codes.includes('`#') ? codes : null;
}

/** The selection's colours as backtick xterm codes (`NNN), or null if it holds no colour. */
export function selectionXtermCodes(): string | null {
  const segs = selectionSegments();
  if (!segs) return null;
  const codes = buildXtermCodes(segs);
  return codes || null;
}

/**
 * The selection as a seed for the colour composer: its plain text, plus the distinct colours it uses
 * (consecutive duplicates merged) to load as gradient stops, and which colour system to open in. Null
 * if the selection holds no colour.
 *
 * Mode: prefer xterm when EVERY colour is an exact xterm-256 palette colour (so it round-trips with no
 * loss — e.g. text the game coloured with `NNN codes); otherwise HTML truecolour, which keeps the
 * colours exactly as displayed (truecolour gradients, or theme-tinted base colours xterm can't match).
 */
export function selectionColourSeed(): { text: string; codes: string; mode: ColourMode } | null {
  const segs = selectionSegments();
  if (!segs) return null;
  const text = segs.map((s) => s.text).join('');
  const hexes: string[] = [];
  for (const s of segs) if (s.hex && s.hex !== hexes[hexes.length - 1]) hexes.push(s.hex);
  if (!hexes.length) return null;
  const xterm = hexes.map((h) => hexToXterm(h));
  const allExact = hexes.every((h, i) => xtermHex(xterm[i]).toLowerCase() === h.toLowerCase());
  return allExact
    ? { text, codes: xterm.map((n) => String(n).padStart(3, '0')).join(' '), mode: 'xterm' }
    : { text, codes: hexes.join(' '), mode: 'html' };
}
