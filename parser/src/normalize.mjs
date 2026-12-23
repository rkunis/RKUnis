// Wandelt die rohen OCR-Zellen in saubere Einträge um und korrigiert typische
// Erkennungsfehler mit einem Wörterbuch aus Lehrer- und Fachkürzeln.
//
// Das Wörterbuch wird aus sauberen Quellen gelernt: großen Bildern (>= 1100 px)
// und nicht durchgestrichenen Wörtern mit hoher Sicherheit. Kleine Bilder und
// durchgestrichene Wörter werden dann auf das nächste bekannte Kürzel korrigiert.

// Zeichen, die Tesseract bei dieser Schrift oft verwechselt.
const CONFUSE = [
  'eoc', 'esc', 'ilI1!', 'nm', 'ao', 'ae', 'uv', 'ft', 'tl', 'hb', 'Ss5', 'Oo0', 'Zz2', 'Ll', 'Ff',
  'Ww', 'Kk', 'Cc', 'Ee', 'Pp', 'pD', 'wW', 'os', 'CEe', 'BD', 'as', 'ij', 'CG', 'gq', 'ßRB', 'kl', 'vy',
];
const confusable = (a, b) => a === b || CONFUSE.some((g) => g.includes(a) && g.includes(b));

// Gewichtete Levenshtein-Distanz: verwechselbare Zeichen kosten 0.4, sonst 1.
function dist(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) {
      const sub = a[i - 1] === b[j - 1] ? 0 : confusable(a[i - 1], b[j - 1]) ? 0.4 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + sub);
    }
  return d[m][n];
}

export const ARTEN = [
  'Vertretung', 'Entfall', 'Betreuung', 'Klausur', 'Verlegung', 'Statt-Vertretung', 'Statt-',
  'Raum-Vtr.', 'Vtr. ohne Lehrer', 'Vtr. ohne', 'Unterricht', 'Tausch', 'Sondereins.',
  'Pausenaufsicht', 'Freisetzung', 'Lehrertausch', 'Veranst.', 'Raumänderung', 'Trotz Absenz',
  'Unterricht geändert', 'Zusatzunterricht', 'Mitbetreuung', 'Vormerkung',
];

// Wörter, die in der Textspalte öfter vorkommen. Sie entscheiden nur, wenn zwei Lesungen fast gleich gut passen.
const TEXTWOERTER = `Abgabe Analyse Anwesenheit Arbeit Aufgabe Aufgaben BBVO BO Berlin Bettermarks Blockbildung
  Demokratie Einführung Eisbahn Eislaufen Eisstadion Englisch Ethik Examen Exkursion Exkursionen Französisch
  Französische Funktionen GK GRIPS HA Hause Individueller Interpretation KA KK Kino Klasse Klassenarbeit
  Klassenfahrt Klausur Kombinatorik LAL LEK Lebenswelten Lernraum Leseverstehen Lineare LK Lyrik Mail
  Materialgestütztes Mathe Merkmale Museum Musik Nawi Planetarium Praxissem Projekt Proben Prävention
  Präventionsworkshop Prüflinge Raum Republik Schreiben Schule Schüler Sekretariat Spanisch Sport Test Texte
  Theorietest Trigonometrie UB Untis Verlegung Vokabeltest Vorbereitung Vorlesung WPU Wandertag Weimarer Workshop
  Workshops Zahlen Zuordnungen am an auf aus bei bis das der des die dramatischer durch eine einer eines engl
  entfällt erteilt findet für ganze im in individueller ist lesen lyrischer mdl min mit mündliche nach nicht
  online per siehe statt und von vor zu zum zur`.split(/\s+/);

const TEACHER_RE = /^[A-ZÄÖÜ][a-zäöüß]{2}$/;

// Kürzel, die die Texterkennung dauerhaft falsch liest und die es an der Schule nicht gibt
// (vom Nutzer am Lehrerverzeichnis geprüft). Sie werden nie gelernt und immer ersetzt.
// Das ß in "Wiß" wird fast immer als R oder B gelesen, darum lernt der Parser es nie selbst.
const LEHRER_KORREKTUR = {
  Wig: 'Wtg', Gin: 'Gln', Min: 'Mtn', Sln: 'Sin', Anl: 'Ank', Yül: 'Yük', Fir: 'Eic', Hil: 'Hst',
  WiR: 'Wiß', WIR: 'Wiß', WiB: 'Wiß', WIB: 'Wiß', WiRß: 'Wiß', Wis: 'Wiß',
  // durchgestrichen völlig unlesbar, vom Nutzer am Bild bestimmt
  DLE: 'Bht', ILT: 'Msf', Yire: 'Kre',
};
// Kurse, die falsch gelesen werden (vom Nutzer am Bild geprüft). pw = Politikwissenschaft.
const FACH_KORREKTUR = {
  TU: 'TÜ', tu: 'tü', vb: 'yb', DW: 'pw', MW: 'PW', mw: 'pw', bw: 'pw', Deo: 'De',
};
const fachKorrigiert = (t) => FACH_KORREKTUR[t] ?? t;
// Fächer aus einem Buchstaben. "TE" in Klasse 7-10 ist "T → E" ohne erkannten Pfeil.
const EINZEL_FACH = 'EFTSL';
// Buchstaben, die in einer Raumnummer für eine Ziffer stehen (meist durchgestrichen).
const ZIFFER = { D: '2', Z: '2', O: '0', S: '5', I: '1', l: '1', B: '8' };
// Räume mit Namen statt Nummer.
const RAUM_KORREKTUR = { Lobock: 'Lobeck' };
// Was der Admin gelernt hat. Gilt auch für pixelgenau gelesene Wörter, die Listen oben nicht.
const GELERNT = { lehrer: {}, fach: {} };
const korrigiert = (t) => LEHRER_KORREKTUR[t] ?? t;
// Vom Admin bestätigte Kürzel, die selten vorkommen (z. B. "Dog").
const BEKANNT = { lehrer: new Set(), fach: new Set(['DaF']) };

/**
 * Was der Admin in der App gelernt hat (korrekturen.json): feste Ersetzungen und bestätigte Kürzel.
 * Muss vor Vocab.from aufgerufen werden.
 */
export function setzeGelernt(k) {
  Object.assign(LEHRER_KORREKTUR, k?.lehrer ?? {});
  Object.assign(FACH_KORREKTUR, k?.fach ?? {});
  Object.assign(GELERNT.lehrer, k?.lehrer ?? {});
  Object.assign(GELERNT.fach, k?.fach ?? {});
  for (const t of k?.bekannt?.lehrer ?? []) BEKANNT.lehrer.add(t);
  for (const t of k?.bekannt?.fach ?? []) BEKANNT.fach.add(t);
}

/** Bekannte Wörter je Spalte für den Pixelleser (entscheiden nur bei fast gleich guten Lesungen). */
export function wissenAus(vocab) {
  const oft = (m) => [...m].filter(([, n]) => n >= 3).map(([k]) => k);
  const lehrer = new Set([...oft(vocab.lehrer), ...BEKANNT.lehrer, ...Object.values(LEHRER_KORREKTUR)]);
  return {
    lehrer,
    fach: new Set([...oft(vocab.fach), ...BEKANNT.fach, 'TÜ', 'tü', 'yb', 'pw', 'PW']),
    art: new Set(ARTEN),
    text: new Set([...TEXTWOERTER, ...lehrer]),
  };
}

const FACH_RE = /^[A-Za-zÄÖÜäöü]{1,6}\d?$/;

export class Vocab {
  constructor() {
    this.lehrer = new Map();
    this.fach = new Map();
  }
  static from(json) {
    const v = new Vocab();
    for (const [k, n] of Object.entries(json?.lehrer ?? {})) inc(v.lehrer, korrigiert(k), n);
    for (const [k, n] of Object.entries(json?.fach ?? {})) v.fach.set(k, n);
    return v;
  }
  toJSON() {
    const sort = (m) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]));
    return { lehrer: sort(this.lehrer), fach: sort(this.fach) };
  }
  /** Lernt aus einem geparsten Bild. Nur sichere Teile zählen. */
  learn(parsed) {
    // Pixelgenau gelesen: jedes genaue Wort zählt gleich, egal wie groß das Bild ist.
    if (parsed.leser === 'pixel') {
      for (const row of parsed.rows) {
        for (const p of row.lehrer) if (p.g && TEACHER_RE.test(p.t)) inc(this.lehrer, GELERNT.lehrer[p.t] ?? p.t, 1);
        for (const p of row.fach) if (p.g && FACH_RE.test(p.t)) inc(this.fach, GELERNT.fach[p.t] ?? p.t, 1);
      }
      return;
    }
    const hiRes = parsed.srcWidth >= 1100;
    for (const row of parsed.rows) {
      for (const p of row.lehrer ?? []) {
        const t = cleanToken(p.t);
        if (!TEACHER_RE.test(t)) continue;
        if ((hiRes && p.c >= 80) || (!p.s && p.c >= 90)) inc(this.lehrer, korrigiert(t), hiRes && !p.s ? 2 : 1);
      }
      for (const p of row.fach ?? []) {
        const t = cleanToken(p.t);
        if (!FACH_RE.test(t)) continue;
        if ((hiRes && p.c >= 80) || (!p.s && p.c >= 92)) inc(this.fach, t, hiRes && !p.s ? 2 : 1);
      }
    }
  }
  fixLehrer(t) {
    // Nur der erste Buchstabe klein gelesen ("sin"): groß schreiben, wenn das ein bekanntes Kürzel ergibt.
    if (/^[a-zäöü][a-zäöüß]{2}$/.test(t)) {
      const gross = korrigiert(snap(t[0].toUpperCase() + t.slice(1), this.lehrer, 3));
      if ((this.lehrer.get(gross) ?? 0) >= 3) return gross;
    }
    t = korrigiert(t);
    // Kein gültiges Kürzel (Großbuchstabe + 2 kleine): sicher falsch gelesen, meist durchgestrichen.
    // Dann darf die Korrektur weiter greifen, aber nur wenn ein Kandidat klar vorne liegt.
    if (!TEACHER_RE.test(t)) return korrigiert(snap(t, this.lehrer, 3, 1.4, 0.35));
    return korrigiert(snap(t, this.lehrer, 3));
  }
  fixFach(t) {
    // Groß/klein ist bei Kursen wichtig (CH = Leistungskurs, ch = Grundkurs):
    // Ist das Wort in anderer Schreibweise bekannt, bleibt es unverändert.
    const low = t.toLowerCase();
    for (const [k, n] of this.fach) if (n >= 2 && k.toLowerCase() === low) return t;
    return snap(t, this.fach, 2);
  }
}

const inc = (m, k, n) => m.set(k, (m.get(k) ?? 0) + n);

// Ersetzt t durch das nächste bekannte Wort, wenn es nah genug ist.
function snap(t, map, minCount, limit = t.length >= 5 ? 1.2 : 0.8, abstand = 0) {
  if (!t) return t;
  if ((map.get(t) ?? 0) >= minCount) return t;
  let best = null, bestD = Infinity, bestN = 0, zweitD = Infinity;
  for (const [k, n] of map) {
    if (n < minCount) continue;
    if (Math.abs(k.length - t.length) > 1) continue;
    const d = dist(t, k);
    if (d < bestD || (d === bestD && n > bestN)) {
      if (best !== null) zweitD = Math.min(zweitD, bestD);
      best = k; bestD = d; bestN = n;
    } else zweitD = Math.min(zweitD, d);
  }
  // Nur bei Verwechslungen korrigieren (viele echte Kürzel unterscheiden sich in einem Buchstaben,
  // z.B. Sin/Hin). Lange Wörter dürfen einen echten Fehler haben.
  return best && bestD <= limit && zweitD - bestD >= abstand ? best : t;
}

const cleanToken = (t) => t.replace(/^[^A-Za-zÄÖÜäöüß0-9]+|[^A-Za-zÄÖÜäöüß0-9.]+$/g, '').replace(/\.$/, '');

function joinParts(parts) {
  return parts.map((p) => p.t).join(' ').replace(/\s+/g, ' ').trim();
}

// "A101" -> "A 101", "4101" -> "A 101", "0208" -> "O 208", "Q 2083 0201" -> "O 208, O 201",
// "1A 205" -> "A 205", "DD 209" -> "D 209". "TH2" und Namen ("Lobeck") bleiben.
export function normRaum(s) {
  if (!s) return null;
  let t = s.replace(/[^A-Za-zÄÖÜäöü0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/[0-9]/.test(t) && t.length < 3) return null; // "---" oder Reste davon
  const toks = t.split(' ').map((tok) => tok
    .replace(/^\d(?=[A-Z])/, '') // "1A205"
    // Durchgestrichene Ziffern als Buchstaben gelesen: "AD0S" -> "A205"
    .replace(/^([A-Z])([0-9DOSZIlB]{3})$/, (m, bu, zi) =>
      /\d/.test(zi) && /\D/.test(zi) ? bu + zi.replace(/[DOSZIlB]/g, (c) => ZIFFER[c]) : m)
    .replace(/^[Oo0Q]{1,2}$/, 'O') // "0", "O0", "oO" vor der Nummer
    .replace(/^[Oo0Q]{1,2}(\d{3}[a-z]?)$/, 'O$1') // "0208", "O0308"
    .replace(/^0(\d{3})\d$/, 'O$1')); // "03083"
  const raeume = [];
  for (let i = 0; i < toks.length; i++) {
    let tok = toks[i];
    // Buchstabe und Nummer getrennt gelesen: "A" "202"
    if (/^[A-ZQ]{1,2}$/.test(tok) && /^\d{3,4}[a-z]?$/.test(toks[i + 1] ?? '')) tok += toks[++i];
    const m = tok.match(/^([A-ZQ]{1,2})?(\d{3,4})([a-z]?)$/);
    if (!m) { raeume.push(RAUM_KORREKTUR[tok] ?? tok); continue; }
    let [, bu = '', zi, x] = m;
    if (/^(.)\1$/.test(bu)) bu = bu[0]; // "DD"
    if (bu === 'Q') bu = 'O';
    if (!bu && zi.length === 4 && /^[04]/.test(zi)) { bu = zi[0] === '4' ? 'A' : 'O'; zi = zi.slice(1); }
    else if (!bu && zi.length === 3 && zi[0] !== '0') { raeume.push(zi + x); continue; }
    if (zi.length === 4) zi = zi.slice(0, 3); // angehängtes Komma oder Punkt als Ziffer
    raeume.push(bu ? `${bu} ${zi}${x}` : zi + x);
  }
  // Räume mit Komma trennen, Namen und Reste mit Leerzeichen anhängen.
  const out = raeume.reduce((acc, r) => {
    if (!acc) return r;
    return /^([A-Z] )?\d{3}[a-z]?$|^TH\d$/.test(r) ? `${acc}, ${r}` : `${acc} ${r}`;
  }, '');
  return out || null;
}

const RAUM_FORMAT = /^([A-Z] \d{3}[a-z]?|TH\d|\d{3}|Lobeck)(,? ([A-Z] \d{3}[a-z]?|TH\d|\d{3}))*$/;
const STUNDE_FORMAT = /^\d{1,2}(-\d{1,2})?$/;

/**
 * Felder eines Eintrags, bei denen sich der Parser nicht sicher ist (für die Prüfliste der App).
 * @param row  rohe Zeile; beim Pixelleser zählt vor allem, wie genau der Text zum Bild passt
 */
export function pruefFelder(e, vocab, row) {
  if (row?.unsicher) return pruefPixel(e, vocab, row);
  const zielL = new Set(Object.values(LEHRER_KORREKTUR));
  const zielF = new Set(Object.values(FACH_KORREKTUR));
  const lehrerOk = (t) => (vocab.lehrer.get(t) ?? 0) >= 3 || zielL.has(t) || BEKANNT.lehrer.has(t);
  const fachOk = (t) => zielF.has(t) || BEKANNT.fach.has(t) ||
    [...vocab.fach].filter(([k]) => k.toLowerCase() === t.toLowerCase()).reduce((n, [, c]) => n + c, 0) >= 3;
  const f = [];
  if (!e.klassen.length) f.push('klasse');
  if (!STUNDE_FORMAT.test(e.stunde ?? '')) f.push('stunde');
  for (const k of ['fachAlt', 'fach']) if (e[k] && !e[k].split(' ').every(fachOk)) f.push(k);
  for (const k of ['raumAlt', 'raum']) if (e[k] && !RAUM_FORMAT.test(e[k])) f.push(k);
  if (!ARTEN.includes(e.art)) f.push('art');
  for (const k of ['lehrerAlt', 'lehrer']) if (e[k] && !e[k].split(' ').every(lehrerOk)) f.push(k);
  return f;
}

// Pixelgenau gelesene Felder nur melden, wenn das Format nicht stimmt. Ungenaue immer.
function pruefPixel(e, vocab, row) {
  const kuerzel = (re, gelernt) => (t) => re.test(t) || gelernt.has(t);
  const ok = {
    klasse: () => e.klassen.length > 0,
    stunde: (t) => STUNDE_FORMAT.test(t),
    fach: (t) => t.split(' ').every(kuerzel(FACH_RE, BEKANNT.fach)),
    raum: (t) => RAUM_FORMAT.test(t),
    art: (t) => ARTEN.includes(t),
    lehrer: (t) => t.split(' ').every(kuerzel(/^([A-ZÄÖÜ][a-zäöüß]{2}|[A-Z]-[A-Z])$/, BEKANNT.lehrer)),
    text: () => true,
  };
  const f = [];
  for (const [k, gut] of Object.entries(ok)) {
    const unsicher = row.unsicher.includes(k);
    for (const feld of [`${k}Alt`, k]) {
      if (feld === 'klasse' || feld === 'stunde' || feld === 'art' ? unsicher || !gut(e[feld] ?? '') : e[feld] && (unsicher || !gut(e[feld]))) f.push(feld);
    }
  }
  return f;
}

function normArt(s) {
  if (!s) return '';
  let best = s, bestD = Infinity;
  for (const a of ARTEN) {
    const d = dist(s, a);
    if (d < bestD) { best = a; bestD = d; }
  }
  return bestD <= Math.max(1, s.length * 0.25) ? best : s;
}

function normFach({ t, g }, vocab, oberstufe = false) {
  t = cleanToken(t);
  if (!t) return null;
  if (g) return GELERNT.fach[t] ?? t;
  t = t.replace(/^\d+(?=[A-Za-zÄÖÜäöü])/, ''); // Pfeil als Ziffer gelesen: "5S" -> "S"
  t = fachKorrigiert(t);
  if (!oberstufe && /^(.)\1$/i.test(t)) t = t[0].toUpperCase() === t[0] ? t[0] : t[1]; // "Ss" -> "S", "FF" -> "F" (Einzelbuchstaben-Fächer)
  t = vocab.fixFach(t);
  // Kurse in 11/12: ganz klein = Grundkurs, ganz groß = Leistungskurs. "Sp" gibt es dort nicht,
  // das ist ein falsch gelesener Grundkurs.
  if (oberstufe && /^[A-ZÄÖÜ][a-zäöü]+\d?$/.test(t)) t = t.toLowerCase();
  return fachKorrigiert(t);
}

function normLehrer({ t, g }, vocab) {
  t = cleanToken(t);
  if (!t || !/[A-Za-z]/.test(t)) return null;
  if (g) return GELERNT.lehrer[t] ?? t;
  return vocab.fixLehrer(t);
}

// Teilt eine Zelle in alt (durchgestrichen) und neu.
function oldNew(parts) {
  const alt = parts.filter((p) => p.s);
  const neu = parts.filter((p) => !p.s);
  return [alt, neu];
}

// Nur echte Klassen der Schule (WK1 = Willkommensklasse); "1" oder "05" sind Lesefehler und landen in der Prüfliste.
const KLASSE_GUELTIG = /^(([7-9]|10)[a-e]|11|12|WK\d)$/;

/** Klassen und Gruppe aus dem Klassenfeld: "10a (F/T)" -> ["10a"], "F/T". */
export function klassenAus(klasseRaw) {
  const klassen = [...klasseRaw.matchAll(/(?:^|[\s,])(\d{1,2}[a-z]?|WK\d)(?=[\s(,]|$)/g)].map((m) => m[1])
    .filter((k) => KLASSE_GUELTIG.test(k));
  const gm = klasseRaw.match(/\(([^)]*)\)/);
  let gruppe = gm ? gm[1].replace(/[^A-Z/]/g, '') : '';
  if (/^[A-Z]{2}$/.test(gruppe)) gruppe = gruppe[0] + '/' + gruppe[1];
  return { klassen, gruppe: gruppe || null };
}

/** Ein roher Tabellen-Zeile -> sauberer Eintrag. */
export function normalizeRow(row, vocab) {
  let klasseRaw = joinParts(row.klasse);
  let stundeRaw = joinParts(row.stunde);
  // Stunde manchmal an die Klasse geklebt: "10a (F/T)7"
  const glued = klasseRaw.match(/^(.*\))\s*(\d{1,2}(?:\s*-\s*\d{1,2})?)$/);
  if (glued && !stundeRaw) { klasseRaw = glued[1]; stundeRaw = glued[2]; }

  const { klassen, gruppe } = klassenAus(klasseRaw);
  const weitere = /,\s*$/.test(klasseRaw) || /\)\s*[.,]$/.test(klasseRaw);

  const sm = stundeRaw.match(/(\d{1,2})(?:\s*-\s*(\d{1,2}))?/);
  const von = sm ? +sm[1] : null;
  const bis = sm && sm[2] ? +sm[2] : von;

  const art = normArt(joinParts(row.art));
  const ober = klassen.length > 0 && klassen.every((k) => parseInt(k, 10) >= 11);
  // "TE" (Klasse 7-10): zwei Einzelbuchstaben-Fächer ohne Pfeil -> alt T, neu E.
  let geteilt = false;
  const fachTeile = ober ? row.fach : row.fach.flatMap((p) => {
    const t = cleanToken(p.t);
    if (p.g || !/^[A-ZÄÖÜ]{2}$/.test(t) || t[0] === t[1] || !EINZEL_FACH.includes(t[0]) || !EINZEL_FACH.includes(t[1])) return [p];
    if ((vocab.fach.get(t) ?? 0) >= 3) return [p];
    geteilt = true;
    return [{ ...p, t: t[0], s: true }, { ...p, t: t[1], s: false }];
  });
  let [fAlt, fNeu] = oldNew(fachTeile);
  const [rAlt, rNeu] = oldNew(row.raum);
  let [lAlt, lNeu] = oldNew(row.lehrer);
  // Bei Entfall stehen Fach und Lehrer immer durchgestrichen da. Kurze Wörter wie "F" sind
  // kürzer als die Mindestlänge der Streichlinie und werden sonst nicht als alt erkannt.
  if (/entfall/i.test(art)) {
    if (!fAlt.length) [fAlt, fNeu] = [fNeu, []];
    if (geteilt) fNeu = []; // bei Entfall gibt es kein neues Fach: "FE" ist F plus Strichrest
    if (!lAlt.length) [lAlt, lNeu] = [lNeu, []];
  }

  const fach = fNeu.map((p) => normFach(p, vocab, ober)).filter(Boolean).join(' ') || null;
  const fachAlt = fAlt.map((p) => normFach(p, vocab, ober)).filter(Boolean).join(' ') || null;
  const lehrer = lNeu.map((p) => normLehrer(p, vocab)).filter(Boolean).join(' ') || null;
  const lehrerAlt = lAlt.map((p) => normLehrer(p, vocab)).filter(Boolean).join(' ') || null;

  return {
    klassen,
    gruppe,
    weitereKlassen: weitere,
    klasseRaw: klasseRaw.replace(/[,.]\s*$/, ''),
    stunde: von == null ? stundeRaw : von === bis ? String(von) : `${von}-${bis}`,
    von,
    bis,
    fach,
    fachAlt,
    raum: normRaum(joinParts(rNeu)),
    raumAlt: normRaum(joinParts(rAlt)),
    art,
    lehrer,
    lehrerAlt,
    text: joinParts(row.text) || null,
    entfall: /entfall/i.test(art),
  };
}

const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** Kopfzeilen -> Datum, Stand, betroffene Klassen. */
export function parseHeader(topText, fallbackYear) {
  const all = topText.join('\n');
  const st = all.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})/);
  const stand = st
    ? `${st[3]}-${pad(st[2])}-${pad(st[1])}T${pad(st[4])}:${st[5]}`
    : null;
  const vm = all.match(/Vertretungen\s+(\d{1,2})\.\s*(\d{1,2})\.?\s*\/?\s*([A-Za-zä]+)?/);
  let datum = null, wochentag = null;
  if (vm) {
    const tag = +vm[1], monat = +vm[2];
    let jahr = st ? +st[3] : fallbackYear;
    if (st && monat < +st[2] - 6) jahr += 1; // Plan im Januar, Stand im Dezember
    datum = `${jahr}-${pad(monat)}-${pad(tag)}`;
    wochentag = WOCHENTAGE.find((w) => vm[3] && dist(vm[3], w) <= 2) ?? null;
  }
  const bm = all.match(/Betroffene Klassen:?\s*(.*)/);
  const betroffen = bm
    ? bm[1].split(/[,\s]+/).map((s) => s.replace(/^[3SB]([a-z])$/, '8$1')).filter((s) => /^(\d{1,2}[a-z]?|WK\d)$/.test(s))
    : [];
  return { datum, wochentag, stand, betroffen };
}

const pad = (n) => String(n).padStart(2, '0');
