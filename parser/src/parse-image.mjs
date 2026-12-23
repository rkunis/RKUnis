// Liest ein Untis-Vertretungsplan-Bild (PNG/JPG) aus und gibt strukturierte Zeilen zurück.
//
// Die Tabelle liest pixelleser.mjs: Er vergleicht jedes Zeichen mit gelernten Bildmustern und weiß
// dadurch auch, wie sicher er ist. Tesseract liest dann nur noch den Kopf (Datum, Stand, Klassen).
//
// Kennt der Pixelleser die Schriftgröße nicht, liest Tesseract wie früher alles:
//  1. Bild in Graustufen laden, Struktur pixelgenau finden (graue Kopfzeile, Textzeilen der Tabelle).
//  2. Durchstreichungen finden: lange dunkle Linien in der Mitte einer Textzeile.
//     Diese Linien werden aus dem Bild entfernt, damit die Texterkennung die Wörter sauber liest,
//     und gemerkt, damit wir wissen, welche Wörter "alt" (durchgestrichen) sind.
//  3. Ganzes Bild hochskaliert mit Tesseract erkennen, Wörter mit Position.
//  4. Wörter den Zeilen und Spalten zuordnen.
//  5. Zweitlesung: Zeilen mit offensichtlich falscher Klasse oder Stunde werden
//     Zelle für Zelle mit passender Zeichenauswahl neu erkannt.

import sharp from 'sharp';
import { liesSeite } from './pixelleser.mjs';

const DARK = 140;          // Grauwert unter dem ein Pixel als "Tinte" zählt
const OCR_WIDTH = 2400;    // Zielbreite für die Texterkennung

// Erlaubte Zeichen für Tesseract. '>' fängt die Pfeile auf, damit sie nicht zu Buchstaben werden.
const WHITELIST =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß0123456789()/,.:-*> ';

// Zeichenauswahl für die Zweitlesung einzelner Zellen
const CELL_WHITELIST = {
  klasse: '0123456789abcdeFSTWK()/,. ',
  stunde: '0123456789- ',
  fach: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöü0123456789',
};
const KLASSE_OK = /^WK\d$|^\d{1,2}[a-e]?\s?(\([FST/]{1,5}\))?(,\s*\d{1,2}[a-e]?\s?(\([FST/]{1,5}\))?)*[,.]?$/;
const STUNDE_OK = /^(\d{1,2}(\s*-\s*\d{1,2})?)?$/;
const cellText = (parts) => parts.map((p) => p.t).join(' ').replace(/\s+/g, ' ').trim();
const mittel = (parts) => (parts.length ? parts.reduce((a, p) => a + p.c, 0) / parts.length : 0);

/**
 * @param {Buffer} input  Bilddaten
 * @param {import('tesseract.js').Worker} worker  Tesseract-Worker (deu)
 * @param wissen  bekannte Wörter je Spalte (wissenAus in normalize.mjs)
 */
export async function parseImage(input, worker, wissen) {
  const seite = await liesSeite(input, wissen);
  if (!seite || !brauchbar(seite.rows)) return { ...(await parseMitTesseract(input, worker)), leser: 'tesseract' };
  const { rows, srcWidth, tabelleAb } = seite;
  return { topText: await liesKopf(input, worker, tabelleAb), rows, srcWidth, leser: 'pixel' };
}

// Andere Schrift oder anderer Aufbau: Dann passt fast nichts genau, und Tesseract ist die bessere Wahl.
const brauchbar = (rows) => {
  const gut = rows.filter((r) => !r.unsicher.includes('klasse') && !r.unsicher.includes('stunde')).length;
  return gut >= Math.max(1, rows.length * 0.6);
};

/** Textzeilen über der Tabelle. */
async function liesKopf(input, worker, tabelleAb) {
  const { width } = await sharp(input).metadata();
  const png = await sharp(await sharp(input).flatten({ background: '#ffffff' }).greyscale()
    .extract({ left: 0, top: 0, width, height: Math.max(1, tabelleAb) }).png().toBuffer())
    .resize({ width: OCR_WIDTH, kernel: 'lanczos3' }).png().toBuffer();
  return lines(await erkenne(png, worker));
}

/** Wörter mit Position (Tesseract, ganzer Block). */
async function erkenne(png, worker) {
  await worker.setParameters({
    tessedit_pageseg_mode: '6',
    preserve_interword_spaces: '1',
    tessedit_char_whitelist: WHITELIST,
  });
  const res = await worker.recognize(png, {}, { blocks: true, text: true });
  const words = [];
  for (const bl of res.data.blocks ?? [])
    for (const p of bl.paragraphs)
      for (const l of p.lines)
        for (const w of l.words)
          words.push({
            text: w.text,
            conf: Math.round(w.confidence),
            x0: w.bbox.x0, x1: w.bbox.x1,
            y0: w.bbox.y0, y1: w.bbox.y1,
          });
  return words;
}

async function parseMitTesseract(input, worker) {
  const srcWidth = (await sharp(input).metadata()).width;
  // Erst hochskalieren: Die Morgen-Updates sind kleine Bilder (~680 px breit).
  // Alle weiteren Schritte arbeiten auf dem großen Bild.
  const { data, info } = await sharp(input)
    .flatten({ background: '#ffffff' })
    .greyscale()
    .resize({ width: OCR_WIDTH, kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const px = (x, y) => data[y * W + x];

  // --- 1. Struktur -------------------------------------------------------
  const rowDark = new Array(H).fill(0);
  const rowGrey = new Array(H).fill(0);
  for (let y = 0; y < H; y++) {
    let d = 0, g = 0;
    for (let x = 0; x < W; x++) {
      const v = px(x, y);
      if (v < DARK) d++;
      else if (v < 246) g++;
    }
    rowDark[y] = d;
    rowGrey[y] = g;
  }
  const isDarkRule = (y) => rowDark[y] > W * 0.6;
  const isRule = (y) => isDarkRule(y) || (rowGrey[y] > W * 0.6 && rowDark[y] < W * 0.05);

  // Textbänder: zusammenhängende Pixelzeilen mit Tinte, getrennt durch Leerzeilen oder Linien.
  const bands = [];
  let start = -1;
  for (let y = 0; y <= H; y++) {
    const ink = y < H && rowDark[y] > 0 && !isRule(y);
    if (ink && start < 0) start = y;
    if (!ink && start >= 0) {
      if (y - start >= 10) bands.push({ y0: start, y1: y - 1 });
      start = -1;
    }
  }

  // Graue Kopfzeile der Tabelle: Band, dessen Hintergrund grau ist.
  const headerIdx = bands.findIndex((b) => {
    const mid = Math.floor((b.y0 + b.y1) / 2);
    return rowGrey[mid] > W * 0.5;
  });
  if (headerIdx < 0) throw new Error('Tabellenkopf (graue Zeile) nicht gefunden');
  const header = bands[headerIdx];

  // Ende der Tabelle: letzte lange schwarze Linie.
  let tableEnd = H - 1;
  for (let y = H - 1; y > header.y1; y--) {
    if (rowDark[y] > W * 0.6) { tableEnd = y; break; }
  }
  const body = bands.filter((b) => b.y0 > header.y1 && b.y1 < tableEnd);
  if (body.length === 0) return { header: null, rows: [], raw: '' };
  const heights = body.map((b) => b.y1 - b.y0 + 1).sort((a, b) => a - b);
  const lineH = heights[Math.floor(heights.length / 2)];

  // --- 2. Durchstreichungen ----------------------------------------------
  const minRun = Math.max(8, Math.round(lineH * 0.9));
  const strikes = []; // {y0,y1,x0,x1}
  const clean = Buffer.from(data);
  for (const b of body) {
    const h = b.y1 - b.y0 + 1;
    const lo = b.y0 + Math.floor(h * 0.3);
    const hi = b.y0 + Math.ceil(h * 0.7);
    for (let y = lo; y <= hi; y++) {
      let run = 0;
      for (let x = 0; x <= W; x++) {
        if (x < W && px(x, y) < DARK) { run++; continue; }
        if (run >= minRun) strikes.push({ y, y0: b.y0, y1: b.y1, x0: x - run, x1: x - 1 });
        run = 0;
      }
    }
  }
  // Linien wegwischen, aber senkrechte Buchstabenstriche erhalten:
  // Ein Pixel der Linie bleibt, wenn direkt über oder unter der Linie Tinte ist.
  const cover = (y, x0, x1, lim) => {
    let n = 0;
    for (let x = x0; x <= x1; x++) if (px(x, y) < lim) n++;
    return n / (x1 - x0 + 1);
  };
  const wische = (s) => {
    let ly0 = s.y, ly1 = s.y;
    while (ly0 > s.y0 && cover(ly0 - 1, s.x0, s.x1, 230) >= 0.8) ly0--;
    while (ly1 < s.y1 && cover(ly1 + 1, s.x0, s.x1, 230) >= 0.8) ly1++;
    const gap = 2;
    for (let x = s.x0; x <= s.x1; x++) {
      const above = ly0 - gap >= 0 && px(x, ly0 - gap) < DARK;
      const below = ly1 + gap < H && px(x, ly1 + gap) < DARK;
      if (above || below) continue;
      for (let y = ly0; y <= ly1; y++) clean[y * W + x] = 255;
    }
  };
  for (const s of strikes) wische(s);

  // --- 3. Texterkennung --------------------------------------------------
  const ocrPng = await sharp(clean, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
  if (process.env.DEBUG_CLEAN) await sharp(ocrPng).toFile(process.env.DEBUG_CLEAN);
  const words = await erkenne(ocrPng, worker);

  // --- 4. Kopfdaten ------------------------------------------------------
  const top = words.filter((w) => w.y1 < header.y0);
  const topText = lines(top);

  // Spaltenanfänge aus der Kopfzeile: Sie besteht aus genau 7 Wörtern
  // (Klasse(n), Stunde, Fach, Raum, Art, (Lehrer), Text). Die 6 größten
  // waagerechten Lücken zwischen Tinte trennen sie.
  const colOrder = ['klasse', 'stunde', 'fach', 'raum', 'art', 'lehrer', 'text'];
  let hy0 = header.y0, hy1 = header.y1;
  while (hy0 > 0 && rowGrey[hy0 - 1] > W * 0.4 && !isDarkRule(hy0 - 1)) hy0--;
  while (hy1 < H - 1 && rowGrey[hy1 + 1] > W * 0.4 && !isDarkRule(hy1 + 1)) hy1++;
  const ink = new Array(W).fill(false);
  for (let y = hy0; y <= hy1; y++) {
    if (isDarkRule(y)) continue;
    for (let x = 0; x < W; x++) if (px(x, y) < DARK) ink[x] = true;
  }
  let segs = [];
  for (let x = 0, s = -1; x <= W; x++) {
    const on = x < W && ink[x];
    if (on && s < 0) s = x;
    if (!on && s >= 0) { segs.push({ x0: s, x1: x - 1 }); s = -1; }
  }
  // Winzige Tintenreste (Rand, Störpixel) sind keine Spaltenwörter. Sonst werden unten
  // echte Spalten zusammengelegt ("Stunde Fach" als eine Spalte, alles rutscht nach links).
  segs = segs.filter((g) => g.x1 - g.x0 + 1 >= Math.max(4, lineH * 0.12));
  // kleinste Lücken schließen, bis 7 Wörter übrig sind
  while (segs.length > colOrder.length) {
    let best = 1;
    for (let i = 1; i < segs.length; i++)
      if (segs[i].x0 - segs[i - 1].x1 < segs[best].x0 - segs[best - 1].x1) best = i;
    segs[best - 1] = { x0: segs[best - 1].x0, x1: segs[best].x1 };
    segs.splice(best, 1);
  }
  if (segs.length !== colOrder.length)
    throw new Error(`Tabellenkopf: ${segs.length} statt ${colOrder.length} Spalten`);
  const colStart = Object.fromEntries(colOrder.map((k, i) => [k, segs[i].x0]));
  const tol = lineH * 0.4;
  const colOf = (w) => {
    let c = colOrder[0];
    for (const k of colOrder) if (w.x0 + tol >= colStart[k]) c = k;
    return c;
  };

  // --- 5. Zeilen ---------------------------------------------------------
  // Jede Zelle ist eine Liste von Teilen {t: Text, s: durchgestrichen, c: Sicherheit 0-100}.
  // In Fach/Raum/Lehrer werden Wörter an Pfeil-Resten geteilt ("De>E" -> "De", "E"),
  // und jeder Teil bekommt seine eigene Streich-Prüfung.
  const SPLIT_COLS = new Set(['fach', 'raum', 'lehrer']);
  const toParts = (b, col, ws) => {
    const rowStrikes = strikes.filter((s) => s.y0 === b.y0);
    const isStruck = (x0, x1) =>
      rowStrikes.some((s) => overlap(x0, x1, s.x0, s.x1) >= 0.6 * Math.max(1, x1 - x0));
    const out = [];
    for (const w of ws) {
      const parts = SPLIT_COLS.has(col) ? splitWord(w, col) : [{ t: w.text, x0: w.x0, x1: w.x1 }];
      for (const p of parts) if (p.t) out.push({ t: p.t, s: isStruck(p.x0, p.x1), c: w.conf, x0: p.x0, x1: p.x1, f: w.form });
    }
    return out;
  };
  // Ein einzelner durchgestrichener Buchstabe im Fach (Entfall "T", "F", "E") hat einen Strich,
  // der kürzer ist als minRun. Wegwischen hilft hier nicht: Bei F und E fällt der Mittelbalken
  // genau auf den Strich, und Tesseract liest dann T statt F. Darum die Form direkt bestimmen:
  // Lage des senkrechten Strichs und ob oben/unten ein Querbalken ist.
  const kurzMin = Math.max(8, Math.round(lineH * 0.6));
  for (const w of words) {
    if (colOf(w) !== 'fach' || w.text.replace(/[^A-Za-zÄÖÜäöü]/g, '').length !== 1) continue;
    const b = body.find((bb) => cy(w) >= bb.y0 - 2 && cy(w) <= bb.y1 + 2);
    if (!b) continue;
    const h = b.y1 - b.y0 + 1;
    const lo = b.y0 + Math.floor(h * 0.3), hi = b.y0 + Math.ceil(h * 0.7);
    let st = null;
    for (let y = lo; y <= hi && !st; y++) {
      let run = 0;
      for (let x = Math.max(0, w.x0 - 6); x <= Math.min(W, w.x1 + 6); x++) {
        if (x < W && px(x, y) < DARK) { run++; continue; }
        if (run >= kurzMin && run < minRun) st = { y, y0: b.y0, y1: b.y1, x0: x - run, x1: x - 1 };
        run = 0;
      }
    }
    if (!st || strikes.some((o) => o.y0 === st.y0 && overlap(o.x0, o.x1, st.x0, st.x1) > 0)) continue;
    // Strichzeilen (Linie ± 2 px) bei der Formprüfung auslassen.
    // Dicke am Linienende messen, wo kein Buchstabe ist (in der Mitte steht beim T der Stamm).
    const xe = st.x0 + 1;
    let ly0 = st.y, ly1 = st.y;
    while (ly0 > b.y0 && px(xe, ly0 - 1) < DARK) ly0--;
    while (ly1 < b.y1 && px(xe, ly1 + 1) < DARK) ly1++;
    const ausser = (y) => y < ly0 - 2 || y > ly1 + 2;
    let gx0 = Infinity, gx1 = -1, gy0 = Infinity, gy1 = -1;
    for (let y = b.y0; y <= b.y1; y++) if (ausser(y))
      for (let x = st.x0; x <= st.x1; x++) if (px(x, y) < DARK) {
        gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); gy0 = Math.min(gy0, y); gy1 = Math.max(gy1, y);
      }
    if (gx1 - gx0 < 4 || gy1 - gy0 < lineH * 0.4) continue;
    const spalte = (x) => { let n = 0; for (let y = gy0; y <= gy1; y++) if (ausser(y) && px(x, y) < DARK) n++; return n; };
    const zeile = (y) => { let n = 0; for (let x = gx0; x <= gx1; x++) if (px(x, y) < DARK) n++; return n / (gx1 - gx0 + 1); };
    let stem = gx0, best = -1;
    for (let x = gx0; x <= gx1; x++) { const n = spalte(x); if (n > best) { best = n; stem = x; } }
    const lage = (stem - gx0) / Math.max(1, gx1 - gx0);
    // Ein echter Stamm geht fast durch die ganze Höhe (S oder C haben keinen).
    let hoehe = 0;
    for (let y = gy0; y <= gy1; y++) if (ausser(y)) hoehe++;
    if (best < hoehe * 0.85) continue;
    const balken = (y0, y1) => { for (let y = y0; y <= y1; y++) if (zeile(y) >= 0.6) return true; return false; };
    const oben = balken(gy0, gy0 + 3), unten = balken(gy1 - 3, gy1);
    const form = lage > 0.3 && lage < 0.7 ? (oben && !unten ? 'T' : null)
      : lage <= 0.3 ? (oben && unten ? 'E' : oben ? 'F' : unten ? 'L' : null) : null;
    if (!form) continue;
    strikes.push(st);
    w.text = form;
    w.conf = 90;
    w.form = true;
  }

  // Ein Wort, das deutlich über den Anfang der nächsten Spalte reicht, enthält zwei Zellen:
  // Der Pfeil-Rest zwischen "E" und "A 202" fehlt, und Tesseract liest "EA" als ein Wort.
  const teileAnGrenze = (w) => {
    const i = colOrder.indexOf(colOf(w));
    // Raum an die Art geklebt: "A211Verbetung" -> "A211", "Verbetung"
    const rm = colOrder[i] === 'raum' && w.text.match(/^([A-Z]?\d{3}[a-z]?)([A-Z][a-zäöü]{3,}.*)$/);
    if (rm) {
      const xm = Math.round(w.x0 + rm[1].length * (w.x1 - w.x0) / w.text.length);
      return [{ ...w, text: rm[1], x1: xm - 1 }, { ...w, text: rm[2], x0: Math.max(xm, colStart.art - tol + 1) }];
    }
    if (colOrder[i] !== 'fach' || w.text.length < 2) return [w];
    const grenze = colStart[colOrder[i + 1]] - tol;
    if (w.x1 < grenze + lineH * 0.5) return [w];
    const cw = (w.x1 - w.x0) / w.text.length;
    const k = Math.round((grenze - w.x0) / cw);
    if (k < 1 || k >= w.text.length) return [w];
    const xm = Math.round(w.x0 + k * cw);
    return [
      { ...w, text: w.text.slice(0, k), x1: xm - 1 },
      { ...w, text: w.text.slice(k), x0: grenze + tol },
    ];
  };
  const rows = [];
  const rowBands = [];
  for (const b of body) {
    const ws = words
      .filter((w) => cy(w) >= b.y0 - 2 && cy(w) <= b.y1 + 2)
      .flatMap((w) => teileAnGrenze(w))
      .sort((a, b2) => a.x0 - b2.x0);
    if (ws.length === 0) continue;
    const cells = Object.fromEntries(colOrder.map((k) => [k, toParts(b, k, ws.filter((w) => colOf(w) === k))]));
    rows.push(cells);
    rowBands.push(b);
  }

  // Ist die letzte Ziffer vor x eine 4? Über der Streichlinie hat die 4 zwei getrennte Striche
  // (Schräge und Stamm), die 1 nur einen. Der Querbalken der 4 liegt auf der Linie und hilft nicht.
  const istVier = (st, b, xEnde) => {
    let ly0 = st.y, ly1 = st.y;
    while (ly0 > b.y0 && px(st.x0 + 1, ly0 - 1) < DARK) ly0--;
    while (ly1 < b.y1 && px(st.x0 + 1, ly1 + 1) < DARK) ly1++;
    const tinte = (x, y) => px(x, y) < 200;
    const spalte = (x) => { for (let y = b.y0; y < ly0 - 1; y++) if (tinte(x, y)) return true; return false; };
    let x = Math.min(W - 1, Math.round(xEnde) + 2);
    while (x > st.x0 && !spalte(x)) x--;
    const rechts = x;
    while (x > st.x0 && spalte(x)) x--;
    const links = x + 1;
    // Nur die untere Hälfte über der Linie: Dort liegt die Lücke der 4. Oben kann das
    // Fähnchen der 1 auf scharfen Bildern abgesetzt sein.
    let oben = b.y0;
    while (oben < ly0 - 1 && ![...Array(rechts - links + 1)].some((_, i) => tinte(links + i, oben))) oben++;
    let zwei = 0;
    for (let y = Math.round((oben + ly0) / 2); y < ly0 - 1; y++) {
      let runs = 0, an = false;
      for (let xx = links; xx <= rechts; xx++) { const t = tinte(xx, y); if (t && !an) runs++; an = t; }
      if (runs >= 2) zwei++;
    }
    return zwei >= 4; // gemessen: 4en 4-8 Zeilen, 1en 0-3 (3 nur auf unscharfen Bildern)
  };

  // --- 6. Zweitlesung ----------------------------------------------------
  // Eine Zelle wird aus dem bereinigten Bild ausgeschnitten und als einzelne Zeile gelesen.
  // So können Wörter nicht in die Nachbarspalte rutschen.
  const cleanImg = sharp(clean, { raw: { width: W, height: H, channels: 1 } });
  const origImg = sharp(data, { raw: { width: W, height: H, channels: 1 } });
  const PAD = 16;
  const readCell = async (b, col, img = cleanImg) => {
    const i = colOrder.indexOf(col);
    const x0 = Math.max(0, Math.round(colStart[col] - tol));
    const x1 = i + 1 < colOrder.length ? Math.round(colStart[colOrder[i + 1]] - tol) - 1 : W - 1;
    const y0 = Math.max(0, b.y0 - 4), y1 = Math.min(H - 1, b.y1 + 4);
    const png = await img.clone()
      .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
      .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 255, g: 255, b: 255 } })
      .png().toBuffer();
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: CELL_WHITELIST[col] ?? WHITELIST });
    const r = await worker.recognize(png, {}, { blocks: true });
    const ws = [];
    for (const bl of r.data.blocks ?? [])
      for (const p of bl.paragraphs)
        for (const l of p.lines)
          for (const w of l.words)
            ws.push({ text: w.text, conf: Math.round(w.confidence), x0: x0 - PAD + w.bbox.x0, x1: x0 - PAD + w.bbox.x1 });
    return toParts(b, col, ws);
  };
  let reread = 0;
  for (let n = 0; n < rows.length; n++) {
    const cells = rows[n], b = rowBands[n];
    // Klasse oder Stunde kaputt: ganze Zeile Zelle für Zelle neu lesen.
    if (!KLASSE_OK.test(cellText(cells.klasse)) || !STUNDE_OK.test(cellText(cells.stunde))) {
      const neu = {};
      for (const k of colOrder) neu[k] = await readCell(b, k);
      reread++;
      if (KLASSE_OK.test(cellText(neu.klasse))) cells.klasse = neu.klasse;
      if (STUNDE_OK.test(cellText(neu.stunde))) cells.stunde = neu.stunde;
      // Übrige Zellen nur, wenn die Zweitlesung sicherer ist (z. B. wenn Wörter in die
      // falsche Spalte gerutscht waren). Unsichere Reste fallen weg.
      for (const k of colOrder.slice(2)) {
        const sicher = neu[k].filter((p) => p.c >= 50);
        if (mittel(sicher) > mittel(cells[k]) + 5)
          cells[k] = k === 'fach' ? sicher : mitAltenTeilen(sicher, cells[k], GUELTIG[k]); // im Fach sind Einzelbuchstaben oft Reste
      }
    }
    // Gestrichene Raumnummer mit 1 am Ende: Beim Wegwischen der Linie verschwindet der Querbalken
    // der 4 (sie liegt genau auf der Linie), und aus "A 104" wird "A 101".
    if (cells.raum.some((p) => p.s && /\d\d1$/.test(p.t))) {
      for (const p of cells.raum.filter((q) => q.s && /\d\d1$/.test(q.t))) {
        const st = strikes.find((o) => o.y0 === b.y0 && overlap(o.x0, o.x1, p.x0, p.x1) > 0);
        if (st && istVier(st, b, p.x1)) p.t = p.t.slice(0, -1) + '4';
      }
    }
    // Ganz durchgestrichenes Fach (z. B. Kurs bei Entfall): Das Wegwischen der Linie beschädigt
    // kleine Buchstaben. Darum mit und ohne Linie neu lesen und das sicherere Ergebnis nehmen.
    // Ein sicher gelesenes "DaF" bleibt, die Zweitlesung schneidet es zu "Da" ab.
    if (cells.fach.length && cells.fach.every((p) => p.s) &&
        !cells.fach.some((p) => p.f || (GANZE_FAECHER.has(p.t) && p.c >= 80))) {
      const ohne = await readCell(b, 'fach');
      const kandidaten = [...ohne, ...await readCell(b, 'fach', origImg)]
        .filter((p) => p.c >= 50 && /^[A-Za-zÄÖÜäöü]{1,6}\d?$/.test(p.t));
      reread += 2;
      const best = kandidaten.sort((x, y) => y.c - x.c)[0];
      if (best) {
        // Groß/klein (LK/GK) aus einer Lesung ohne Linie übernehmen, wenn die Buchstaben gleich sind:
        // Mit Linie wird ein kleiner Anfangsbuchstabe gern groß gelesen ("sp" -> "Sp").
        const nurBuchst = (t) => t.replace(/[^A-Za-zÄÖÜäöü0-9]/g, '');
        const gleich = [...cells.fach, ...ohne].find((p) => nurBuchst(p.t).toLowerCase() === best.t.toLowerCase());
        cells.fach = [{ t: gleich ? nurBuchst(gleich.t) : best.t, s: true, c: best.c }];
      }
    }
  }

  // Zeilenposition im Originalbild (für den Bildausschnitt in der Admin-Ansicht der App).
  const sk = srcWidth / W;
  const ohnePos = rows.map((cells, n) => ({
    ...Object.fromEntries(Object.entries(cells).map(([k, ps]) => [k, ps.map(({ t, s, c }) => ({ t, s, c }))])),
    y: [Math.max(0, Math.floor((rowBands[n].y0 - 4) * sk)), Math.ceil((rowBands[n].y1 + 4) * sk)],
  }));
  return { topText, rows: ohnePos, srcWidth, lineH, strikeCount: strikes.length, reread, ...(process.env.DEBUG_GEOM ? { debug: { colStart, tol, bands: rowBands, words } } : {}) };
}

// Teilt ein Wort an Pfeil-/Strich-Resten. Die x-Position jedes Teils wird über den
// Zeichenindex geschätzt (Schrift ist annähernd gleich breit genug für diesen Zweck).
const SEP_RE = /[>;:+_|\-]+/g;
// Zwei Kürzel ohne erkannten Pfeil dazwischen: "KrkUzu" -> "Krk", "Uzu"; "PhS" -> "Ph", "S".
// Nur bei Groß-klein-Groß, damit Kurse wie "RKG", "EN" oder "TÜ" ganz bleiben. Bei Lehrern
// muss der zweite Teil ein ganzes Kürzel sein, sonst wird "WiRß" (Wiß) zerlegt.
const GLUED_RE = {
  fach: /^([A-ZÄÖÜ][a-zäöüß]{1,3})([A-ZÄÖÜ][a-zäöüß]{0,3})$/,
  lehrer: /^([A-ZÄÖÜ][a-zäöüß]{2,3})([A-ZÄÖÜ][a-zäöüß]{2,3})$/,
};
// Fächer, die wie zwei zusammengeklebte aussehen: DaF = Deutsch als Fremdsprache (Klasse WK1).
const GANZE_FAECHER = new Set(['DaF']);
function splitWord(w, col) {
  const text = w.text.trim().replace(/^[^>;:+_|\-]+$/, (t) => {
    if (GANZE_FAECHER.has(t)) return t;
    const m = GLUED_RE[col] && t.match(GLUED_RE[col]);
    return m ? `${m[1]}>${m[2]}` : t;
  });
  const n = Math.max(1, text.length);
  const cw = (w.x1 - w.x0) / n;
  const out = [];
  let last = 0;
  for (const m of [...text.matchAll(SEP_RE), { index: text.length, 0: '' }]) {
    const piece = text.slice(last, m.index);
    if (piece) out.push({ t: piece, x0: w.x0 + last * cw, x1: w.x0 + m.index * cw });
    last = m.index + m[0].length;
  }
  return out;
}

// Was in einer Zelle ein vollständiger Wert sein kann.
const GUELTIG = {
  fach: /^[A-Za-zÄÖÜäöü]{1,6}\d?$/,
  raum: /^([A-Z]{1,2}\s?\d{2,3}[a-z]?|\d{3}[a-z]?|TH\d)$/,
  lehrer: /^[A-ZÄÖÜ][a-zäöüß]{2}$/,
};
// Zweitlesung übernehmen, aber gültige Teile der ersten Lesung behalten, die sie verloren hat:
// ein Kürzel, das nur unsicher gelesen wurde ("Kro"), oder ein abgeschnittener Anfang ("204" statt "A204").
function mitAltenTeilen(neu, alt, gueltig) {
  if (!gueltig) return neu;
  const out = neu.map((p) => ({ ...p }));
  for (const o of alt) {
    if (!gueltig.test(o.t)) continue;
    const ueber = out.find((p) => overlap(p.x0, p.x1, o.x0, o.x1) > 0);
    if (!ueber) out.push(o);
    else if (o.t.length > ueber.t.length && o.t.endsWith(ueber.t)) ueber.t = o.t;
  }
  return out.sort((a, b) => a.x0 - b.x0);
}

const cy = (w) => (w.y0 + w.y1) / 2;
const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function lines(words) {
  const sorted = [...words].sort((a, b) => cy(a) - cy(b));
  const out = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(cy(w) - last.cy) < (w.y1 - w.y0) * 0.6) last.words.push(w);
    else out.push({ cy: cy(w), words: [w] });
  }
  return out.map((l) => l.words.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(' '));
}

