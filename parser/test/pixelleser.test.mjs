// Prüft Zeichenmuster, Übernahme genauer Lesungen und die Prüfliste (ohne Schulbilder).
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { ladeSaetze, liesSeite, liesZelle } from '../src/pixelleser.mjs';
import { Vocab, normalizeRow, parseHeader, pruefFelder, setzeGelernt, wissenAus } from '../src/normalize.mjs';

const teil = (t, s = false, g = true) => ({ t, s, c: g ? 100 : 60, ...(g ? { g } : {}) });
const zeile = (z) => ({
  klasse: [teil('7a (F/T)')], stunde: [teil('3')], fach: [], raum: [], art: [teil('Vertretung')], lehrer: [], text: [],
  unsicher: [], y: [0, 10], ...z,
});

test('Mustersätze sind vollständig', () => {
  const saetze = ladeSaetze();
  assert.deepEqual([...saetze.keys()].sort((a, b) => a - b), [9.333, 10.667, 12, 13.333, 22.222, 28.218]);
  for (const [s, satz] of saetze) {
    for (const ch of 'ABCDEFGHIKLMNOPRSTUVWYabcdefghiklmnoprstuvwyzßü0123456789-.→')
      assert.ok(satz.n.get(ch)?.ph?.some((p) => p), `${s}: Zeichen ${ch} fehlt`);
    for (const ch of 'KWSTFabcde0123456789()/,') assert.ok(satz.f.get(ch), `${s}: fettes Zeichen ${ch} fehlt`);
  }
});

test('Bild ohne Tabelle: null statt Absturz (dann liest Tesseract)', async () => {
  const leer = await sharp({ create: { width: 700, height: 300, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.equal(await liesSeite(leer), null);
});

test('pixelgenau gelesene Kürzel werden nicht auf ähnliche umgebogen', () => {
  const v = Vocab.from({ lehrer: { Doh: 30, Mlr: 30 }, fach: { De: 50 } });
  assert.equal(normalizeRow(zeile({ lehrer: [teil('Dsh')] }), v).lehrer, 'Dsh');
  assert.equal(normalizeRow(zeile({ lehrer: [teil('Mlr', true), teil('Mll')] }), v).lehrer, 'Mll');
});

test('Gelerntes aus der App gilt auch für pixelgenaue Werte', () => {
  setzeGelernt({ fach: { D: 'sp' } });
  assert.equal(normalizeRow(zeile({ fach: [teil('D')] }), new Vocab()).fach, 'sp');
});

test('Prüfliste: unsichere Felder ja, genaue mit neuem Kürzel nein', () => {
  const v = new Vocab();
  const genau = zeile({ lehrer: [teil('Neu')], fach: [teil('Xy')] });
  assert.deepEqual(pruefFelder(normalizeRow(genau, v), v, genau), []);
  const unsicher = zeile({ lehrer: [teil('Neu', false, false)], unsicher: ['lehrer'] });
  assert.deepEqual(pruefFelder(normalizeRow(unsicher, v), v, unsicher), ['lehrer']);
  const kaputt = zeile({ raum: [teil('A 3')] });
  assert.deepEqual(pruefFelder(normalizeRow(kaputt, v), v, kaputt), ['raum']);
});

test('Wissen enthält Gelerntes, aber keine einmaligen Lesungen', () => {
  const w = wissenAus(Vocab.from({ lehrer: { Kre: 5, Krc: 1 }, fach: {} }));
  assert.ok(w.lehrer.has('Kre') && !w.lehrer.has('Krc') && w.art.has('Entfall'));
});

test('Kopf: "Sa" und "3b" sind 8a und 8b', () => {
  const h = parseHeader(['9.12.2026 7:13', 'Vertretungen 9.12. / Mittwoch', 'Betroffene Klassen: 7a, Sa, 3b, 11'], 2026);
  assert.deepEqual(h.betroffen, ['7a', '8a', '8b', '11']);
  assert.equal(h.stand, '2026-12-09T07:13');
});

// Zeichnet eine Zelle aus den Mustern: Zeichen mit ihrer Lage in Pixeln, die Streichlinie bis zum Pfeil.
function zeichne(satz, zeichen, W = 90, H = 20, basis = 14) {
  const frei = new Float64Array(W * 3 * H).fill(1);
  for (const [ch, x] of zeichen) {
    const q = Math.round(x * 4), p = satz.n.get(ch).ph[q & 3], k0 = (q >> 2) * 3 + p.c0;
    for (let k = 0; k < p.n; k++) for (let j = 0; j < p.h; j++) frei[(basis + p.r0 + j) * W * 3 + k0 + k] *= 1 - p.d[k * p.h + j];
  }
  const pfeil = zeichen.find(([ch]) => ch === '→')[1];
  for (let k = 3; k < Math.floor(pfeil * 3); k++) frei[(basis - 4) * W * 3 + k] *= 0.18;
  return { data: Uint8Array.from(frei, (v) => Math.round(v * 255)), W, H };
}

test('Kro und Kre bleiben auch durchgestrichen verschieden', () => {
  const satz = ladeSaetze().get(13.333);
  const wissen = { lehrer: new Set(['Kro', 'Kre', 'Elm']) };
  for (const v of ['o', 'e']) {
    const bild = zeichne(satz, [['K', 1.5], ['r', 10.25], [v, 14.75], ['→', 21.25], ['E', 34.75], ['l', 43.5], ['m', 46.5]]);
    const m = { bild, satz, s: satz.s, linie: new Uint8Array(bild.H), merker: new Map(), wissen };
    const z = liesZelle(m, 'lehrer', 1.24, 88, 14);
    assert.deepEqual([z.alt, z.neu], [`Kr${v}`, 'Elm']);
    assert.ok(z.rest < 0.01, `Kr${v}: Abweichung ${z.rest}`);
  }
});
