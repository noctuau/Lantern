// Verify the backtick-code rebuild from coloured segments and rgb->hex parsing.
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

await build({ entryPoints: ['src/lib/selcolours.ts'], bundle: true, platform: 'browser', format: 'esm', outfile: 'dist-electron/selcolours-test.mjs', logLevel: 'silent' });
const { buildColourCodes, buildXtermCodes, rgbToHex } = await import(pathToFileURL('dist-electron/selcolours-test.mjs').href);
await build({ entryPoints: ['src/lib/gradient.ts'], bundle: true, platform: 'browser', format: 'esm', outfile: 'dist-electron/gradient-test.mjs', logLevel: 'silent' });
const { hexToXterm, xtermHex } = await import(pathToFileURL('dist-electron/gradient-test.mjs').href);

assert.equal(rgbToHex('rgb(100, 255, 51)'), '#64ff33');
assert.equal(rgbToHex('rgba(255, 51, 109, 0.5)'), '#ff336d');
assert.equal(rgbToHex('not a colour'), null);

// A two-colour run + default tail, ending with a reset.
assert.equal(
  buildColourCodes([
    { text: 'Cl', hex: '#64ff33' },
    { text: 'ick ', hex: '#6af735' },
    { text: 'plain', hex: null },
  ]),
  '`#64ff33Cl`#6af735ick `wplain', // ends on the default run, which already reset with `w
);

// A run that is already default needs only a single reset, no trailing dup.
assert.equal(buildColourCodes([{ text: 'hi', hex: null }]), '`whi');
// Same colour across segments collapses to one code.
assert.equal(buildColourCodes([{ text: 'ab', hex: '#ff0000' }, { text: 'cd', hex: '#ff0000' }]), '`#ff0000abcd`w');
// Empty segments are skipped; empty input is empty.
assert.equal(buildColourCodes([]), '');
assert.equal(buildColourCodes([{ text: '', hex: '#fff' }]), '');

/* ---------- hexToXterm: nearest-index mapping ---------- */
// An exact xterm cube colour maps back to its own index.
assert.equal(hexToXterm('#5fafd7'), 74);          // cube 74
assert.equal(hexToXterm(xtermHex(196)), 9);       // #ff0000 — first exact match wins (bright red 9)
assert.equal(hexToXterm(xtermHex(240)), 240);     // a greyscale ramp colour
assert.equal(hexToXterm('#000000'), 0);           // pure black
// Near-but-not-exact truecolour maps to the closest xterm colour, not garbage.
assert.ok(typeof hexToXterm('#5eafd6') === 'number' && hexToXterm('#5eafd6') >= 0 && hexToXterm('#5eafd6') <= 255);

/* ---------- buildXtermCodes: `NNN codes, 3-digit padded, default = `w ---------- */
// Padded to 3 digits so a following text digit can't be eaten into the code.
assert.equal(
  buildXtermCodes([{ text: '7up', hex: '#ff0000' }]),
  '`0097up`w',                                     // `009 + "7up", unambiguous
);
// Two colours + default tail, ending reset. Same colour across segments collapses.
assert.equal(
  buildXtermCodes([{ text: 'ab', hex: '#ff0000' }, { text: 'cd', hex: '#ff0000' }, { text: 'ef', hex: null }]),
  '`009abcd`wef',
);
// No colour anywhere → empty (nothing worth copying as codes).
assert.equal(buildXtermCodes([{ text: 'plain', hex: null }]), '');
assert.equal(buildXtermCodes([]), '');

/* ---------- selectionColourSeed mode choice (pure part: via exported helpers) ---------- */
// The rule: xterm when every colour round-trips exactly (xtermHex(hexToXterm(h)) === h), else HTML.
// Exact cube colours → xterm feasible.
const exactXterm = ['#5fafd7', xtermHex(240)];
assert.ok(exactXterm.every((h) => xtermHex(hexToXterm(h)).toLowerCase() === h.toLowerCase()), 'exact xterm colours round-trip');
// An off-palette truecolour does NOT round-trip, so the seed must fall back to HTML.
assert.ok(xtermHex(hexToXterm('#5eafd6')).toLowerCase() !== '#5eafd6', 'near-miss truecolour is not exact → HTML');

console.log('test-colourcodes: all assertions passed');
