// Liest Zellen des Vertretungsplans durch Nachzeichnen statt durch Texterkennung.
//
// Die Bilder sind Bildschirmabzüge: Ein Zeichen besteht bei gleicher Größe immer aus genau
// denselben Pixeln, in vier Varianten je nach Lage (Viertelpixel). zeichen.json enthält diese
// Muster für jede bisher vorgekommene Größe (aus 100 Plänen gelernt).
// Der Leser sucht die Zeichenfolge, deren nachgezeichnetes Bild am wenigsten vom echten abweicht.
// Diese Abweichung ("rest") ist ein ehrlicher Maßstab: richtig gelesene Zellen liegen unter 2 %.
//
// Raster: eine Spalte ist ein Drittel Pixel (rot, grün, blau einzeln: die Kantenglättung nutzt sie
// getrennt). Alle Bilddaten liegen spaltenweise.

import fs from 'node:fs';
import sharp from 'sharp';

export const SPALTEN = ['klasse', 'stunde', 'fach', 'raum', 'art', 'lehrer', 'text'];
const PFEIL = '→';
const ALLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß0123456789()/,.:;!?+&"\'-→ ';
const ERLAUBT = {
  klasse: '0123456789abcdefghWK(FST/),- ',
  stunde: '0123456789- ',
  fach: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß0123456789-→ ',
  lehrer: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß,.-→ ',
  raum: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß0123456789,-→ ',
};
// Hinter Pfeil und Leerzeichen beginnt ein neues Textstück. Sein Anfang ist gerundet und liegt
// bis zu einen Dreiviertelpixel neben der ausgerechneten Stelle.
const SPIEL = [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75];
// Bei Gleichstand (Punkte des Ü von einer Linie verdeckt) gewinnt das gewöhnliche Zeichen.
const SELTEN = new Set('ÄÖÜäöü.,:;!?+&"\'IJQqj');
const KLASSE_FORMAT = /^(WK\d|\d{1,2}[a-h]?)( \([FST/]+\))?(, ?(WK\d|\d{1,2}[a-h]?)( \([FST/]+\))?)*,?$/;
const STREICHBAR = new Set(['klasse', 'fach', 'raum', 'lehrer']);
const EM_JE_BREITE = 0.018395; // Schriftgröße im Verhältnis zur Tabellenbreite

// --- Zeichenmuster ------------------------------------------------------

let saetze = null;
/** Alle Mustersätze: Map Größe -> {s, up, h, dx, x0, n: Map, f: Map}. */
export function ladeSaetze(json = JSON.parse(fs.readFileSync(new URL('./zeichen.json', import.meta.url), 'utf8'))) {
  const m = new Map();
  for (const j of json.groessen) {
    const satz = { ...j };
    for (const f of ['n', 'f']) {
      satz[f] = new Map();
      for (const [ch, z] of Object.entries(j[f])) {
        const roh = z.ph.map((b) => b && Float32Array.from(Buffer.from(b, 'base64'), (x) => x / 255));
        satz[f].set(ch, { ch, adv: z.adv, ph: roh.map((d, p) => stutzen(d ?? verschoben(roh, p, j.h), j)) });
      }
      satz[f].set(' ', { ch: ' ', adv: j.leer?.[f] ?? 0.278 * j.s, ph: null });
    }
    m.set(j.s, satz);
  }
  return m;
}

// Fehlt eine Lage, wird sie aus der nächsten vorhandenen durch Verschieben angenähert.
function verschoben(roh, p, h) {
  const von = [0, 1, 2, 3].filter((q) => roh[q]).sort((a, b) => Math.abs(a - p) - Math.abs(b - p))[0];
  const d = roh[von], weg = (p - von) * 0.75, out = new Float32Array(d.length), n = d.length / h;
  for (let k = 0; k < n; k++) {
    const q = k - weg, a = Math.floor(q), t = q - a;
    for (let r = 0; r < h; r++) {
      const v0 = a >= 0 && a < n ? d[a * h + r] : 0, v1 = a + 1 >= 0 && a + 1 < n ? d[(a + 1) * h + r] : 0;
      out[k * h + r] = v0 * (1 - t) + v1 * t;
    }
  }
  return out;
}

// Leere Ränder weg. c0: erste Spalte ab dem ganzen Pixel, r0: erste Zeile ab der Grundlinie.
function stutzen(d, { h, up }) {
  const n = d.length / h;
  let k0 = n, k1 = 0, r0 = h, r1 = 0;
  for (let k = 0; k < n; k++) for (let r = 0; r < h; r++) if (d[k * h + r] > 0.015) {
    k0 = Math.min(k0, k); k1 = Math.max(k1, k + 1); r0 = Math.min(r0, r); r1 = Math.max(r1, r + 1);
  }
  if (k1 <= k0) return { c0: 0, n: 0, h: 0, r0: 0, d: new Float32Array(0) };
  const hh = r1 - r0, o = new Float32Array((k1 - k0) * hh);
  for (let k = k0; k < k1; k++) for (let r = r0; r < r1; r++) o[(k - k0) * hh + r - r0] = d[k * h + r];
  return { c0: k0 - 6, n: k1 - k0, h: hh, r0: r0 - up, d: o };
}

// --- Seite --------------------------------------------------------------

/** Bild laden: Deckung 0..1 je Subpixel. */
export async function ladeBild(input) {
  const { data, info } = await sharp(input).flatten({ background: '#ffffff' }).toColourspace('srgb')
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, W: info.width, H: info.height };
}

/**
 * Größe, Spaltenanfänge und Linien bestimmen. null, wenn es für diese Größe keine Muster gibt
 * (dann bleibt es bei der Texterkennung).
 */
export function vermesse(bild, alle = (saetze ??= ladeSaetze()), wissen = {}) {
  const { data, W, H } = bild;
  const dunkel = (x, y) => data[(y * W + x) * 3 + 1];
  // Tabellenbreite: erste durchgehende dunkle Linie
  let links = -1, rechts = -1;
  for (let y = 0; y < H && links < 0; y++) {
    let a = -1, z = -1, n = 0;
    for (let x = 0; x < W; x++) if (dunkel(x, y) < 150) { if (a < 0) a = x; z = x; n++; }
    if (n > W * 0.7 && n < W * 0.995 && z - a + 1 - n < 3) { links = a; rechts = z; }
  }
  if (links < 0) return null;
  const breite = rechts - links + 1;
  const satz = [...alle.values()].find((s) => Math.abs((breite * EM_JE_BREITE) / s.s - 1) < 0.012);
  if (!satz) return null;
  const s = satz.s;

  // Kopfzeile: grauer Hintergrund. Ihre 7 Wörter geben die Spaltenanfänge.
  const koepfe = graueBaender(bild, links, rechts, s);
  if (!koepfe.length || koepfe[0].y0 > H / 2) return null; // Kopfzeile fehlt (zweite Seite, abgeschnitten)
  const { y0: h0, y1: h1, grau } = koepfe[0];
  const start = [];
  for (let x = links, z = -1e9; x <= rechts; x++) {
    let an = false;
    for (let y = h0; y <= h1 && !an; y++) for (let c = 0; c < 3; c++) if (data[(y * W + x) * 3 + c] < grau * 0.65) an = true;
    if (an) { if (x - z > s * 0.2) start.push(x - links); z = x; }
  }
  if (start.length !== SPALTEN.length) return null;
  // Gleiches Layout wie beim Lernen: gemerkte Bruchteile übernehmen. Sonst um ganze Pixel verschieben.
  const x0 = start.map((x, i) => links + satz.x0[i] + (Math.abs(x - satz.kopf[i]) <= 1 ? 0 : x - satz.kopf[i]));
  const linie = new Uint8Array(H);
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = links + 2; x < rechts - 1; x++) if (dunkel(x, y) < 250) n++;
    if (n > breite * 0.9) linie[y] = 1;
  }
  const m = { bild, satz, s, links, rechts, x0, kopf: start, linie, koepfe, kopfOben: h0, kopfUnten: h1, wissen, merker: new Map() };
  if (satz.n) justiere(m);
  return m;
}

// Kopfzeilen der Tabelle: Bänder mit grauem Hintergrund (bei zwei Seiten in einem Bild sind es zwei).
function graueBaender({ data, W, H }, links, rechts, s) {
  const mitte = (y) => {
    const a = [];
    for (let x = links + 2; x < rechts - 1; x += 3) a.push(data[(y * W + x) * 3 + 1]);
    return a.sort((p, q) => p - q)[a.length >> 1];
  };
  const out = [];
  for (let y = 0, y0 = -1; y <= H; y++) {
    const m = y < H ? mitte(y) : 0;
    if (m > 200 && m < 250) { if (y0 < 0) y0 = y; continue; }
    if (y0 >= 0 && y - 1 - y0 > s * 0.7) out.push({ y0, y1: y - 1, grau: mitte(y0 + 3) });
    y0 = -1;
  }
  return out;
}

// Die Tabelle liegt je nach Ausschnitt um Bruchteile eines Pixels anders. An ein paar Zellen der
// Spalte Art (immer da, nie durchgestrichen) wird ausprobiert, welche Verschiebung passt.
function justiere(m) {
  const { x0, s, rechts } = m;
  const alle = zeilen(m);
  const probe = alle.filter((_, i) => i % Math.max(1, Math.floor(alle.length / 5)) === 0).slice(0, 6);
  let best = 0, wert = Infinity;
  const versuche = (liste, genug) => {
    for (const d of liste) {
      let r = 0;
      for (const band of probe) {
        const mitte = (band[0] + band[1]) / 2;
        r += Math.min(...grundlinie(m, x0[4] - 2, x0[5] - 2, Math.round(mitte + 0.1 * s), mitte + 0.6 * s)
          .map((b) => liesZelle(m, 'art', x0[4] + d, x0[5] - 0.02 * s, b, true).rest));
      }
      if (r < wert) { wert = r; best = d; }
      if (wert < genug * probe.length) return;
    }
  };
  versuche([0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1, -1.25, 1.25], 0.005);
  // Zwischen zwei Lagen: genauer eingrenzen
  if (wert >= 0.003 * probe.length) versuche([best - 0.12, best + 0.12], 0);
  m.versatz = best;
  m.x0 = x0.map((x) => x + best);
}

/** Textzeilen der Tabelle als [y0, y1]: Bänder mit Tinte zwischen Kopfzeile und letzter schwarzer Linie. */
export function zeilen(m) {
  const { bild: { data, W, H }, s, links, rechts, linie } = m;
  const dunkel = (y, grenze) => {
    let n = 0;
    for (let x = links + 1; x < rechts; x++) if (data[(y * W + x) * 3 + 1] < grenze) n++;
    return n;
  };
  // Tabellenende: letzte Linie. Ein mit abfotografierter Fensterrand ragt über die Tabelle hinaus und zählt nicht.
  const frei = (x, y) => x < 0 || x >= W || data[(y * W + x) * 3 + 1] > 235;
  let ende = H;
  for (let y = H - 1; y > m.kopfUnten; y--) if (linie[y] && frei(links - 4, y) && frei(rechts + 4, y)) { ende = y; break; }
  const out = [];
  for (let y = m.kopfUnten + 1, a = -1; y <= ende; y++) {
    const an = y < ende && !linie[y] && dunkel(y, 140) > 0;
    if (an && a < 0) a = y;
    if (!an && a >= 0) { if (y - a >= s * 0.45) out.push([a, y]); a = -1; }
  }
  return out;
}

// Kandidaten für die Grundlinie: Zeilen, unter denen die Tinte am stärksten abfällt.
function grundlinie(m, x0, x1, von, bis) {
  const { bild: { data, W, H }, linie } = m;
  const tinte = (y) => {
    let n = 0;
    for (let x = Math.max(0, Math.floor(x0)); x < x1; x++) n += 255 - data[(y * W + x) * 3 + 1];
    return n;
  };
  const stufen = [];
  for (let y = von; y <= bis && y < H; y++) {
    if (linie[y - 1]) continue;
    const d = tinte(y - 1) - (linie[y] ? 0 : tinte(y));
    if (d > 0) stufen.push([d, y]);
  }
  stufen.sort((p, q) => q[0] - p[0]);
  return stufen.length ? stufen.slice(0, 3).map((q) => q[1]) : [von];
}

/**
 * Liest eine Tabellenzeile.
 * @param band [y0, y1] der Zeile im Originalbild
 * @returns je Spalte {alt, neu, rest, abstand, zweit} – alt/neu sind Texte (alt = durchgestrichen),
 *   rest = unerklärter Anteil des Bildes (0..1), abstand = wie viel schlechter die zweitbeste Lesung ist
 */
export function liesZeile(m, band, nur = SPALTEN) {
  const mitte = (band[0] + band[1]) / 2;
  const { x0, s } = m;
  const basen = grundlinie(m, x0[2] - 1, m.rechts, Math.round(mitte + 0.1 * s), mitte + 0.6 * s);
  // Streichlinien täuschen eine Grundlinie vor. Die Art ist nie durchgestrichen: Sie entscheidet.
  let basis = basen[0], art = null;
  for (const b of basen) {
    const z = liesZelle(m, 'art', x0[4], x0[5] - 0.02 * s, b);
    if (z.neu && (!art || z.rest < art.rest)) { art = z; basis = b; }
    if (art && art.rest < 0.03) break;
  }
  const out = {};
  for (const sp of nur) {
    if (sp === 'art' && art) { out.art = art; continue; }
    const i = SPALTEN.indexOf(sp);
    // Klasse und Stunde stehen bis zu zwei Pixel tiefer als der Rest
    const b = i < 2 ? grundlinie(m, x0[i] - 1, x0[i + 1] - 2, basis - 1, basis + Math.ceil(0.12 * s))[0] : basis;
    out[sp] = liesZelle(m, sp, x0[i], i < 6 ? x0[i + 1] - 0.02 * s : m.rechts, b);
  }
  return out;
}

export function liesZelle(m, sp, xs, xe, basis, schnell = false) {
  const { bild: { data, W, H }, satz, s, linie } = m;
  const X0 = Math.max(0, Math.floor(xs) - 1), X1 = Math.min(W, Math.floor(xe));
  // Nur die Höhe der Schrift: Zeilen ohne Trennlinie liegen dicht beieinander
  const y0 = Math.max(0, basis - Math.ceil(0.93 * s)), y1 = Math.min(H, basis + Math.ceil(0.24 * s));
  const h = y1 - y0, w3 = (X1 - X0) * 3;
  const I = new Float32Array(w3 * h), gew = new Uint8Array(h);
  let energie = 0;
  for (let r = 0; r < h; r++) {
    gew[r] = linie[r + y0] ? 0 : 1;
    for (let k = 0; k < w3; k++) {
      const v = 1 - data[((r + y0) * W + X0) * 3 + k] / 255;
      I[k * h + r] = v;
      if (gew[r]) energie += v * v;
    }
  }
  // Dieselbe Zelle kommt auf einer Seite oft vor ("Entfall", "---"): nur einmal lesen
  const key = `${sp} ${xs} ${schnell} ${gew.join('')} ${Buffer.from(Uint8Array.from(I, (v) => v * 255)).toString('latin1')}`;
  if (m.merker.has(key)) return m.merker.get(key);
  const fertig = (z) => { m.merker.set(key, z); return z; };
  if (energie < s * 0.12) return { alt: '', neu: '', rest: 0, fehl: 0, abstand: 99 };
  const strich = STREICHBAR.has(sp) ? streichlinie(I, w3, h, gew, basis - y0, s, (xs - X0) * 3) : null;
  const starts = [];
  for (const b of [basis, basis - 1, basis + 1]) for (const st of strich ? [0, 1] : [0])
    starts.push({ x: xs - X0, base: b - y0, st });
  const zeichen = satz[sp === 'klasse' ? 'f' : 'n'];
  const los = (weit) => suche({ I, w3, h, s, gew, strich }, zeichen, ERLAUBT[sp] ?? ALLE, starts, X1 - X0, weit);
  // Probiert ganz bestimmte Texte (z. B. die wenigen festen Wörter der Art) und gibt den besten zurück.
  let anfang = starts;
  const gezielt = (woerter) => {
    let best = null;
    for (const w of woerter) {
      const e = suche({ I, w3, h, s, gew, strich }, zeichen, [...new Set(w)].join(''), anfang, X1 - X0, true)
        .find((q) => q.text.trim() === w);
      if (e && (!best || e.kosten < best.kosten)) best = e;
    }
    return best;
  };
  // Vor einem Pfeil steht immer der alte Wert, auch wenn die Streichlinie nicht zu sehen ist
  const teile = ({ text, ende }) => {
    const e = ende >= 0 ? ende : text.indexOf(PFEIL);
    return e < 0 ? { alt: '', neu: text.trim() } : { alt: text.slice(0, e).trim(), neu: text.slice(e).replace(PFEIL, '').trim() };
  };
  const ergebnis = (f, z) => ({
    ...teile(f), pfeil: f.text.includes(PFEIL),
    rest: f.kosten / energie, fehl: f.kosten, abstand: z ? Math.max(0, z.kosten - f.kosten) : 99, zweit: z ? teile(z) : null,
  });
  let liste = los(false);
  // Bleibt viel unerklärt (z. B. ein nie gesehenes Zeichen), großzügiger suchen
  if (!schnell && (!liste.length || liste[0].kosten > energie * 0.05)) {
    const l2 = los(true);
    if (l2.length && (!liste.length || l2[0].kosten < liste[0].kosten)) liste = l2;
  }
  // Richtig gelesene Zellen passen fast genau. Sonst ist die Lösung vielleicht unterwegs verworfen worden:
  // mit viel mehr Möglichkeiten gleichzeitig suchen (langsam, darum nur dann).
  if (!schnell && liste.length && liste[0].kosten > energie * (strich ? 0.02 : 0.008) && liste[0].kosten > s * 0.15) {
    const l2 = suche({ I, w3, h, s, gew, strich }, zeichen, ERLAUBT[sp] ?? ALLE, starts, X1 - X0, 2);
    if (l2.length && l2[0].kosten < liste[0].kosten) liste = l2;
  }
  // Passt der Anfang nicht (Text steht nicht genau am Spaltenrand), an der ersten Tinte ansetzen
  if (!schnell && (!liste.length || liste[0].kosten > energie * 0.02)) {
    let k = 0;
    while (k < w3 && !I.subarray(k * h, (k + 1) * h).some((v, r) => gew[r] && v > 0.3)) k++;
    const stellen = [];
    for (let d = 0.02; d <= 0.1; d += 0.25 / s) for (const st of strich ? [0, 1] : [0])
      stellen.push({ x: Math.max(0, k / 3 - d * s), base: basis - y0, st });
    const l3 = suche({ I, w3, h, s, gew, strich }, zeichen, ERLAUBT[sp] ?? ALLE, stellen, X1 - X0, true);
    if (l3.length && (!liste.length || l3[0].kosten < liste[0].kosten * 0.7)) { liste = l3; anfang = stellen; }
  }
  if (sp === 'art' && !schnell && m.wissen.art && !m.wissen.art.has(liste[0]?.text.trim())) {
    const g = gezielt(m.wissen.art);
    if (g && g.kosten <= (liste[0]?.kosten ?? Infinity) + energie * 0.05) liste.unshift(g);
  }
  // Unbekanntes Wort, aber ein ähnlich aussehendes ist bekannt ("Krc"/"Kre"): Passt das fast genauso gut?
  if (sp !== 'art' && !schnell && m.wissen[sp] && liste.length) {
    const g = gezielt(verwandte(liste[0].text.trim(), m.wissen[sp], sp !== 'text' && liste[0].kosten > energie * 0.02));
    // Gemessen an allen Plänen: Verwechslungen liegen unter 0.45 s auseinander, echte andere Kürzel über 0.85 s.
    const nah = (sp === 'text' ? 1 : 0.5) * s;
    if (g && g.kosten <= liste[0].kosten + nah && g.kosten <= liste[0].kosten + energie * 0.05) return fertig(ergebnis(g, null));
  }
  const { f, z } = auswahl(liste, sp, m.wissen[sp], Math.max(energie * 0.02, s * 0.06));
  // Zwei bekannte Wörter, die sich ähneln ("Kre"/"Kro", "E"/"F"): den Abstand genau bestimmen
  if (f && !schnell && ['fach', 'lehrer'].includes(sp) && m.wissen[sp] && f.kosten > s * 0.1) {
    const g = gezielt(verwandte(f.text.trim(), m.wissen[sp], false, true));
    if (g && (!z || g.kosten < z.kosten)) return fertig(ergebnis(f, g));
  }
  return fertig(f ? ergebnis(f, z) : { alt: '', neu: '', rest: 1, fehl: energie, abstand: 0 });
}

// Manche Zeichen unterscheiden sich nur in einem Pixel (l/1/I, 5/6 unter einer Linie). Liegen mehrere
// Lesungen gleichauf, gewinnt die, die in der Spalte überhaupt vorkommen kann.
const RAUM = '([A-Z] \\d{3}[a-z]?|TH\\d)';
const FORMAT = {
  klasse: KLASSE_FORMAT,
  stunde: /^\d{1,2}( ?- ?\d{1,2})?$/,
  fach: /^([A-ZÄÖÜ][a-zäöüß]*|[a-zäöüß]+|[A-ZÄÖÜ]{2,4}|DaF|---)$/,
  raum: new RegExp(`^(${RAUM}(, ${RAUM})*|---)$`),
  lehrer: /^([A-ZÄÖÜ][a-zäöüß]{2}|V-H)(, ?([A-ZÄÖÜ][a-zäöüß]{2}|V-H))*$/,
};
// Zeichen, die sich in dieser Schrift nur in wenigen Bildpunkten unterscheiden
const AEHNLICH = ['iljI1!tfr', 'ecoö', 'EF', 'uüUÜ', 'aä', 'AÄ', 'OÖ', 'sS', 'gq', 'hb', '.,', ';:'];
const aehnlich = (a, b) => a === b || AEHNLICH.some((g) => g.includes(a) && g.includes(b));

/**
 * Alle Texte, bei denen ein unbekanntes Wort durch ein ähnlich aussehendes bekanntes ersetzt ist.
 * Mit jedes = true durch jedes bekannte (schlecht lesbare Zelle), mit auchBekannte werden auch bekannte Wörter ersetzt.
 */
function verwandte(text, bekannt, jedes = false, auchBekannte = false) {
  let texte = [''];
  for (const w of text.split(/([\s,.;:?()/→]+)/)) {
    const ersatz = !/[A-Za-zÄÖÜäöüß]/.test(w) || (bekannt.has(w) && !auchBekannte) ? [] : [...bekannt].filter((k) => jedes || k.length === w.length
      && [...k].every((c, i) => aehnlich(c, w[i])) && [...k].filter((c, i) => c !== w[i]).length <= 2);
    texte = texte.flatMap((t) => [w, ...ersatz].map((x) => t + x)).slice(0, jedes ? 80 : 12);
  }
  return texte.filter((t) => t !== text);
}

/**
 * Beste Lesung f und ernsthafteste Gegenlesung z. Innerhalb der Spanne zählt zuerst, ob der Text ins
 * Format der Spalte passt und ob seine Wörter bekannt sind (wissen), erst dann die Abweichung.
 */
function auswahl(liste, sp, bekannt, spanne) {
  if (!liste.length) return {};
  const format = FORMAT[sp];
  const note = (e) => {
    const stuecke = (e.ende >= 0 ? [e.text.slice(0, e.ende), e.text.slice(e.ende)] : [e.text])
      .map((t) => t.replace(PFEIL, '').trim()).filter(Boolean);
    if (sp === 'art') return bekannt?.has(e.text.trim()) ? 2 : 0;
    if (sp === 'text') {
      // Anteil der Buchstaben, die zu bekannten Wörtern gehören
      const w = e.text.split(/[\s,.;:!?()/]+/).filter(Boolean);
      const n = (l) => l.reduce((x, y) => x + y.length, 0);
      // Punkt oder Komma ohne Leerzeichen dahinter ("De.Einführung") ist meist ein verrutschtes Leerzeichen
      const klebt = (e.text.match(/[A-Za-zÄÖÜäöüß][.,:;](?=[A-Za-zÄÖÜäöü0-9])/g) ?? []).length * 0.01;
      return (bekannt ? n(w.filter((x) => bekannt.has(x))) / Math.max(1, n(w)) : 0) - klebt;
    }
    if (format && !stuecke.every((t) => format.test(t))) return 0;
    return bekannt && stuecke.every((t) => t.split(/[,\s]+/).every((x) => x === '---' || bekannt.has(x))) ? 2 : 1;
  };
  let beste = -Infinity, f = null;
  const nah = liste.filter((e) => e.kosten <= liste[0].kosten + spanne).map((e) => ({ e, n: note(e) }));
  for (const { e, n } of nah) if (n > beste || (n === beste && e.kosten < f.kosten)) { beste = n; f = e; }
  const gegen = (e) => e.text.trim() !== f.text.trim();
  const z = nah.find(({ e, n }) => gegen(e) && n >= beste)?.e ?? liste.find((e) => gegen(e) && e.kosten > liste[0].kosten + spanne);
  return { f, z };
}

// Streichlinie: lange dunkle Zeile in der Mitte. Liefert ihre Deckung je Zeile.
function streichlinie(I, w3, h, gew, basis, s, xs) {
  let best = null;
  for (let r = Math.max(0, basis - Math.round(s * 0.6)); r <= Math.min(h - 1, basis - Math.round(s * 0.1)); r++) {
    if (!gew[r]) continue;
    for (let k = 0, a = -1; k <= w3; k++) {
      const an = k < w3 && I[k * h + r] > 0.28;
      if (an && a < 0) a = k;
      if (!an && a >= 0) {
        if (k - a >= s * 1.5 && a < xs + s && (!best || k - a > best.n + 3)) best = { r, a, z: k, n: k - a };
        a = -1;
      }
    }
  }
  if (!best) return null;
  const L = new Float32Array(h);
  for (let r = Math.max(0, best.r - 2); r <= Math.min(h - 1, best.r + 2); r++) {
    const v = [];
    for (let k = best.a + 3; k < Math.min(best.z - 3, best.a + 3 + s * 15); k++) v.push(I[k * h + r]);
    v.sort((p, q) => p - q);
    const x = v[Math.floor(v.length * 0.2)];
    if (x > 0.06) L[r] = x;
  }
  return L;
}

// --- Strahlsuche --------------------------------------------------------
// Von links nach rechts werden Zeichen angehängt. Spalten, die kein weiteres Zeichen mehr
// erreichen kann, werden abgerechnet; der Rest liegt im "Schwanz" (Lichtdurchlass 0..1).
// Zustände, die an derselben Stelle deutlich teurer sind als der beste, fallen weg.
function suche(c, satz, zeichen, starts, xEnde, weit) {
  const { I, w3, h, s: S, gew, strich: L } = c;
  const kE = Math.min(w3, Math.round(xEnde * 3));
  const SCHWANZ = Math.ceil(S * 0.09) * 3 + 2, BREITE = weit > 1 ? 16 : 6;
  const VORNE = weit > 1 ? 16 : 6, GENAUE = weit > 1 ? 16 : 5;
  const rest = new Float64Array(kE + 2);
  for (let k = kE - 1; k >= 0; k--) {
    let e = 0;
    for (let r = 0; r < h; r++) if (gew[r]) e += I[k * h + r] ** 2;
    rest[k] = rest[k + 1] + e;
  }
  const grenze = weit ? 0.25 * S + rest[0] * 0.04 : 0.1 * S + Math.min(rest[0] * 0.02, 0.15 * S);
  const best = new Float64Array(kE + 2).fill(1e18);
  const zs = [...zeichen].map((ch) => satz.get(ch)).filter(Boolean);
  const front = (x) => Math.max(0, Math.min(kE, Math.floor(x * 3) - SCHWANZ));
  const nE = Math.ceil((xEnde + 3) * 4), eimer = new Array(nE);
  const rein = (z) => {
    const b = Math.max(0, Math.round(z.x * 4));
    if (b >= nE) return;
    const a = eimer[b] ??= [];
    const i = a.findIndex((o) => o.text === z.text && o.st === z.st && o.base === z.base);
    // Gleicher Text an fast gleicher Stelle: Der Rand des letzten Zeichens ist noch nicht abgerechnet und muss
    // mitzählen, sonst gewinnt die falsche Lage ("Kre→Elm" verlor so gegen "Kro→Elm").
    if (i >= 0) { if ((a[i].ganz ??= schluss(a[i])) <= (z.ganz ??= schluss(z))) return; a.splice(i, 1); }
    a.push(z);
    a.sort((p, q) => p.kosten - q.kosten);
    if (z.text && a.length > BREITE) a.pop();
  };
  // Abweichung einer Spalte ohne neues Zeichen (je Zustand nur einmal gerechnet)
  const grund = (z, k, mitStrich) => {
    if (!mitStrich && k - z.f >= z.n) return k < kE ? rest[k] - rest[k + 1] : 0;
    const m = mitStrich ? (z.gs ??= new Map()) : (z.g0 ??= new Map());
    let v = m.get(k);
    if (v === undefined) {
      v = 0;
      const alt = k - z.f < z.n ? (k - z.f) * h : -1;
      for (let r = 0; r < h; r++) if (gew[r]) {
        let o = alt >= 0 ? z.schwanz[alt + r] : 1;
        if (mitStrich) o *= 1 - L[r];
        const d = 1 - o - I[k * h + r];
        v += d * d;
      }
      m.set(k, v);
    }
    return v;
  };
  const probe = (z, g, x, limit, behalten = true, d = 0) => {
    const q = Math.round((x + d) * 4), px = q >> 2, p = g.ph && g.ph[q & 3];
    const xn = x + g.adv, a = p ? px * 3 + p.c0 : 0, e = p ? a + p.n : 0;
    const f0 = z.f, f1 = front(xn), n0 = z.n, T = z.schwanz;
    const st = z.st && g.ch !== PFEIL, sa = st ? Math.floor(x * 3) : 1e9, se = Math.floor(xn * 3);
    const off = p ? z.base + p.r0 : 0;
    // Spalten bis f1 abrechnen: Grundwert ohne das neue Zeichen, dazu die Änderung in dessen Zeilen
    let kosten = z.kosten;
    const ph = p ? p.h : 0, rA = Math.max(0, -off), rE = Math.min(ph, h - off);
    for (let k = f0; k < f1; k++) {
      const alt = k - f0 < n0 ? (k - f0) * h : -1, strichAn = k >= sa && k < se, sp = k * h;
      kosten += grund(z, k, strichAn);
      if (k >= a && k < e) {
        const o0 = (k - a) * ph;
        for (let j = rA; j < rE; j++) {
          const v = p.d[o0 + j], r = j + off;
          if (v === 0 || !gew[r]) continue;
          let o = alt >= 0 ? T[alt + r] : 1;
          if (strichAn) o *= 1 - L[r];
          const i = 1 - I[sp + r], d0 = i - o, d1 = d0 + o * v;
          kosten += d1 * d1 - d0 * d0;
        }
      }
      if (kosten > limit) return null;
    }
    if (!behalten) return { kosten, f: f1, x: xn };
    const n = Math.max(0, Math.max(e, f0 + n0, st ? se : 0) - f1), schwanz = new Float32Array(n * h).fill(1);
    for (let k = f1; k < f1 + n; k++) {
      const zu = (k - f1) * h;
      if (k - f0 < n0) for (let r = 0, alt = (k - f0) * h; r < h; r++) schwanz[zu + r] = T[alt + r];
      if (k >= a && k < e) for (let j = rA, o0 = (k - a) * ph; j < rE; j++) schwanz[zu + j + off] *= 1 - p.d[o0 + j];
      if (k >= sa && k < se) for (let r = 0; r < h; r++) if (L[r]) schwanz[zu + r] *= 1 - L[r];
    }
    return { x: xn, kosten, f: f1, schwanz, n, st: g.ch === PFEIL ? 0 : z.st, base: z.base };
  };
  // Lagen, die für ein Zeichen in Frage kommen. Am Anfang eines Textstücks gilt die gefundene
  // Lage auch für die Zeichen danach, sonst nur für dieses eine.
  const lagen = (g, neuerTeil) => (g.ch === ' ' ? [0] : neuerTeil || g.ch === PFEIL ? SPIEL : [0, -0.25, 0.25]);
  const lege = (z, g, d, neuerTeil, limit, behalten = true) => (neuerTeil || g.ch === PFEIL
    ? probe(z, g, z.x + d, limit, behalten) : probe(z, g, z.x + d / 2, limit, behalten, d / 2));
  const schluss = (z) => {
    let e = z.kosten;
    for (let k = z.f; k < z.f + z.n; k++) for (let r = 0; r < h; r++) {
      if (!gew[r]) continue;
      const d = 1 - z.schwanz[(k - z.f) * h + r] - (k < kE ? I[k * h + r] : 0);
      e += d * d;
    }
    return e + rest[Math.min(kE, z.f + z.n)];
  };
  const weiter = (x, z) => z.kosten + rest[Math.min(kE, Math.max(z.f, Math.floor(x * 3)))];

  for (const q of starts) {
    const f = front(q.x);
    rein({ x: q.x, text: '', kosten: rest[0] - rest[f], f, schwanz: null, n: 0, base: q.base, st: q.st, ende: q.st ? 0 : -1 });
  }
  const enden = [];
  for (let b = 0; b < nE; b++) {
    let a = eimer[b];
    if (!a) continue;
    eimer[b] = undefined;
    if (a[0].text === '') {
      // Grundlinie festlegen: Mit welcher passt das erste Zeichen am besten?
      for (const z of a) {
        z.w = Infinity;
        for (const g of zs) if (g.ph && g.ch !== PFEIL) z.w = Math.min(z.w, schluss(probe(z, g, z.x, Infinity)));
      }
      a.sort((p, q) => p.w - q.w);
      a = a.filter((z, i) => a.slice(0, i).filter((o) => o.st === z.st).length < 2);
    }
    for (const z of a) {
      let min = Infinity;
      for (let k = z.f; k <= kE; k++) if (best[k] < min) min = best[k];
      if (z.kosten > min + grenze) continue;
      if (z.text && !z.text.endsWith(' ')) enden.push({ text: z.text, kosten: schluss(z), ende: z.ende });
      if (z.x >= xEnde - 0.05 * S || z.text.length > 90) continue;
      const limit = min + grenze, neu = [];
      const neuerTeil = [PFEIL, ' ', 'W'].includes(z.text.at(-1));
      for (const g of zs) {
        if (g.ch === ' ' && (z.text === '' || z.text.endsWith('  ') || z.text.endsWith(PFEIL))) continue;
        if (g.ch === PFEIL && (z.text === '' || z.text.includes(PFEIL))) continue;
        if (z.x + g.adv > xEnde + 0.6) continue;
        let w = Infinity, kosten = Infinity;
        for (const d of lagen(g, neuerTeil)) {
          const n = lege(z, g, d, neuerTeil, limit, false);
          if (!n) continue;
          w = Math.min(w, weiter(n.x, n) + Math.abs(d) * 0.24);
          kosten = Math.min(kosten, n.kosten);
        }
        if (w < Infinity) neu.push({ g, w, kosten });
      }
      // Nur mit den Zeichen weitermachen, die am meisten erklären oder am genauesten passen.
      // (Schmale Zeichen erklären immer wenig: "i" neben einem durchgestrichenen "H".) Leerzeichen bleiben immer.
      neu.sort((p, q) => p.w - q.w);
      const genau = neu.slice(VORNE).sort((p, q) => p.kosten - q.kosten).filter((n, i) => i < GENAUE || n.g.ch === ' ');
      for (const n of [...neu.slice(0, VORNE), ...genau]) {
        for (const d of lagen(n.g, neuerTeil)) {
          const v = lege(z, n.g, d, neuerTeil, limit);
          if (!v) continue;
          v.kosten += Math.abs(d) * 0.24 + (SELTEN.has(n.g.ch) ? 0.05 * S : 0);
          v.text = z.text + n.g.ch;
          v.ende = n.g.ch === PFEIL ? (z.st ? z.text.length : z.ende) : z.st ? v.text.length : z.ende;
          if (v.kosten < best[v.f]) best[v.f] = v.kosten;
          rein(v);
        }
      }
    }
  }
  return enden.sort((p, q) => p.kosten - q.kosten).slice(0, 40);
}

// --- Ganze Seite --------------------------------------------------------

/**
 * Liest die ganze Tabelle. null, wenn es für die Größe des Bildes keine Muster gibt.
 * Zellen bestehen wie bei der Texterkennung aus Teilen {t: Text, s: durchgestrichen, c: Sicherheit 0-100},
 * dazu g: true, wenn der Text pixelgenau zum Bild passt. unsicher nennt die Spalten, bei denen das nicht so ist.
 * @param wissen  bekannte Wörter je Spalte (Set), entscheidet nur bei Gleichstand
 */
export async function liesSeite(input, wissen = {}) {
  const bild = await ladeBild(input);
  const m = vermesse(bild, undefined, wissen);
  if (!m) return null;
  let baender = zeilen(m);
  // Zwei Seiten in einem Bild: Fußzeile und Kopf der zweiten Seite stehen mitten in der Tabelle.
  for (const { y0, y1 } of m.koepfe.slice(1)) {
    const kopf = (b) => b[0] < y1 && b[1] > y0;
    let i = baender.findIndex((b) => b[1] > y0);
    if (i < 0) continue;
    let bis = i;
    while (bis < baender.length && kopf(baender[bis])) bis++;
    while (i > 0 && !istZeile(m, baender[i - 1])) i--;
    baender = [...baender.slice(0, i), ...baender.slice(bis)];
  }
  const rows = baender.map((band) => {
    const z = liesZeile(m, band);
    return {
      ...Object.fromEntries(SPALTEN.map((sp) => [sp, teile(z[sp], sp, m.s)])),
      unsicher: SPALTEN.filter((sp) => sicherheit(z[sp], m.s, sp) < GENAU),
      y: [Math.max(0, band[0] - 2), Math.min(bild.H, band[1] + 2)],
    };
  });
  return { rows, srcWidth: bild.W, tabelleAb: m.kopfOben };
}

const istZeile = (m, band) => {
  const k = liesZeile(m, band, ['klasse']).klasse;
  return k.rest < 0.1 && KLASSE_FORMAT.test(k.alt || k.neu);
};

const GENAU = 90;
// Liegt die nächste Lesung so dicht dahinter (mal Schriftgröße), gilt die Zelle als unsicher.
const KNAPP = { fach: 0.25, raum: 0.05 };
/** Sicherheit 0-100 einer gelesenen Zelle. Ab GENAU gilt der Text als pixelgenau gelesen. */
export function sicherheit(z, s, sp) {
  // Wenig Tinte ("1", "---"): Dort ist der Anteil allein kein gutes Maß.
  const rest = Math.min(z.rest, z.fehl / (s * 2));
  const c = 100 - rest * 200;
  return Math.max(0, Math.round(z.abstand < s * (KNAPP[sp] ?? 0.1) ? Math.min(c, 80) : c));
}

function teile(z, sp, s) {
  const c = sicherheit(z, s, sp), g = c >= GENAU;
  const eine = (t, alt) => {
    if (!t) return [];
    // I und l sehen am Wortende gleich aus: "BI-1", nicht "Bl-1"; in einem Wort steht nie ein großes I
    if (sp === 'text') t = t.replace(/(?<![A-Za-zÄÖÜäöüß])([A-ZÄÖÜ])l(?![A-Za-zÄÖÜäöüß])/g, '$1I').replace(/(?<=[a-zäöüß])I/g, 'l');
    if (sp === 'text' && !/[A-Za-zÄÖÜäöüß0-9]/.test(t)) return []; // einzelner Bildpunkt
    // Kürzel: nach dem ersten Buchstaben steht nie ein großes I ("SdI" ist "Sdl", "CIh" ist "Clh")
    if (sp === 'lehrer') t = t.replace(/(?<=[A-Za-zÄÖÜäöüß])I/g, 'l');
    if (sp === 'fach') t = t.replace(/(?<=[a-zäöüß])I/g, 'l');
    const woerter = sp === 'lehrer' ? t.split(/[,\s]+/) : sp === 'fach' ? t.split(/\s+/) : [t];
    return woerter.filter(Boolean).map((w) => ({ t: w, s: alt, c, ...(g ? { g } : {}) }));
  };
  return [...eine(z.alt, true), ...eine(z.neu, false)];
}
