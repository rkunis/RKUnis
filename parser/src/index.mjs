// Holt die neuesten Vertretungsplan-Posts der RKG-Website, liest die Bilder aus
// und schreibt plan.json (für App, Widget und später APK/Website).
//
// Aufruf: node src/index.mjs <ausgabe-ordner>
// Im Ausgabe-Ordner liegen danach:
//   plan.json   – die Daten für die Apps
//   cache.json  – rohe OCR-Ergebnisse je Post (damit Bilder nur einmal gelesen werden)
//   vocab.json  – gelerntes Wörterbuch der Kürzel
//   pruefung.json – für die Admin-Ansicht der App: unsichere Felder und Zeilenpositionen im Bild
// Gelesen werden außerdem (von der App geschrieben):
//   korrekturen.json – Korrekturen einzelner Einträge und gelernte Kürzel
//   status.json      – Wartung, Hinweis, Automatik pausiert

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWorker } from 'tesseract.js';
import { parseImage } from './parse-image.mjs';
import { Vocab, normalizeRow, parseHeader, pruefFelder, setzeGelernt } from './normalize.mjs';

const SITE = 'https://www.robert-koch-gymnasium.berlin';
const CATEGORY = 3486; // Kategorie "Vertretungen"
const POSTS = 30;
const PARSER_VERSION = 8; // erhöhen, wenn sich parse-image ändert -> alles neu lesen

const outDir = path.resolve(process.argv[2] ?? 'out');
await fs.mkdir(outDir, { recursive: true });

const readJson = async (f, fb) => {
  try { return JSON.parse(await fs.readFile(path.join(outDir, f), 'utf8')); } catch { return fb; }
};
const writeJson = (f, v) => fs.writeFile(path.join(outDir, f), JSON.stringify(v, null, 1) + '\n');

// Korrektur aus der App anwenden. Gesucht wird nach der Kennung; passt Klasse und Stunde nicht
// mehr (Bild anders gelesen), nach Klasse und Stunde im selben Post.
const KORR_FELDER = ['stunde', 'fach', 'fachAlt', 'raum', 'raumAlt', 'art', 'lehrer', 'lehrerAlt', 'text'];
function korrigieren(e, postId) {
  const alle = korrekturen.eintraege ?? {};
  const passt = (k) => k && k.vorher?.klasse === e.klasseRaw && k.vorher?.stunde === e.stunde;
  let k = alle[e.id];
  if (!passt(k)) {
    const kandidaten = Object.entries(alle).filter(([id, kk]) => id.startsWith(`${postId}-`) && passt(kk));
    k = kandidaten.length === 1 ? kandidaten[0][1] : null;
  }
  if (!k) return e;
  for (const f of KORR_FELDER) if (f in (k.werte ?? {})) e[f] = k.werte[f] || null;
  if (k.werte && 'stunde' in k.werte) {
    const m = (e.stunde ?? '').match(/(\d{1,2})(?:\s*-\s*(\d{1,2}))?/);
    e.von = m ? +m[1] : null;
    e.bis = m ? +(m[2] ?? m[1]) : null;
    e.stunde = e.stunde ?? '';
  }
  e.art = e.art ?? '';
  e.entfall = /entfall/i.test(e.art);
  e.korrigiert = true;
  return e;
}

async function mitWiederholung(f, versuche = 3) {
  for (let i = 1; ; i++) {
    try { return await f(); } catch (e) {
      if (i >= versuche) throw e;
      await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
}

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'RKUnis-Parser/1.0' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

const status = await readJson('status.json', {});
const korrekturen = await readJson('korrekturen.json', {});
setzeGelernt(korrekturen);

// --- Posts und Bilder holen ---------------------------------------------
// Automatik pausiert (Admin): keine neuen Bilder holen, nur Korrekturen einspielen.
// Ist die Schulwebsite nicht erreichbar, trotzdem weitermachen: Korrekturen und Status
// sollen auch dann ankommen (der Zwischenspeicher bleibt dabei erhalten).
let posts = [];
let media = [];
let offline = false;
if (status.pause) {
  console.log('Automatik pausiert: keine neuen Posts');
} else {
  try {
    posts = await mitWiederholung(() => getJson(
      `${SITE}/wp-json/wp/v2/posts?categories=${CATEGORY}&per_page=${POSTS}` +
        `&_fields=id,date,modified,title,link,featured_media`,
    ));
    const mediaIds = posts.map((p) => p.featured_media).filter(Boolean);
    if (mediaIds.length) {
      media = await mitWiederholung(() => getJson(
        `${SITE}/wp-json/wp/v2/media?include=${mediaIds.join(',')}&per_page=100&_fields=id,source_url`));
    }
  } catch (e) {
    offline = true;
    posts = [];
    console.error(`Schulwebsite nicht erreichbar, nur Korrekturen einspielen: ${e.cause?.code ?? e.message}`);
  }
}
const mediaUrl = new Map(media.map((m) => [m.id, m.source_url]));

const cache = await readJson('cache.json', {});
let worker = null;
let parsedNew = 0;
const errors = [];

for (const p of posts) {
  const img = mediaUrl.get(p.featured_media);
  if (!img) continue;
  const key = String(p.id);
  const c = cache[key];
  if (c && c.modified === p.modified && c.image === img && c.version === PARSER_VERSION) continue;
  try {
    worker ??= await createWorker('deu', 1, {
      cachePath: process.env.TESS_CACHE ?? path.join(os.tmpdir(), 'rkunis-tessdata'),
    });
    const buf = Buffer.from(await (await fetch(img)).arrayBuffer());
    const parsed = await parseImage(buf, worker);
    cache[key] = {
      version: PARSER_VERSION,
      postId: p.id,
      title: p.title.rendered,
      link: p.link,
      date: p.date,
      modified: p.modified,
      image: img,
      ...parsed,
    };
    parsedNew++;
    console.log(`gelesen: ${p.id} "${p.title.rendered}" (${parsed.rows.length} Zeilen, ${parsed.srcWidth}px)`);
  } catch (e) {
    errors.push({ postId: p.id, error: String(e.message ?? e) });
    console.error(`Fehler bei ${p.id}: ${e.message}`);
  }
}
if (worker) await worker.terminate();

// alte Posts aus dem Zwischenspeicher werfen
if (!status.pause && !offline) {
  const keep = new Set(posts.map((p) => String(p.id)));
  for (const k of Object.keys(cache)) if (!keep.has(k)) delete cache[k];
}

// --- Wörterbuch lernen ----------------------------------------------------
const vocab = Vocab.from(await readJson('vocab.json', {}));
const fresh = new Vocab();
for (const c of Object.values(cache)) fresh.learn(c);
// gelernte Zählungen addieren (altes Wörterbuch bleibt erhalten, damit Kürzel nicht verloren gehen)
for (const [k, n] of fresh.lehrer) vocab.lehrer.set(k, Math.max(vocab.lehrer.get(k) ?? 0, n));
for (const [k, n] of fresh.fach) vocab.fach.set(k, Math.max(vocab.fach.get(k) ?? 0, n));

// --- Tage bauen -----------------------------------------------------------
const year = new Date().getFullYear();
const byDate = new Map();
for (const c of Object.values(cache)) {
  const h = parseHeader(c.topText, year);
  if (!h.datum) continue;
  const day = {
    datum: h.datum,
    wochentag: h.wochentag,
    stand: h.stand,
    betroffen: h.betroffen,
    postId: c.postId,
    postTitel: c.title,
    postUrl: c.link,
    bildUrl: c.image,
    veroeffentlicht: c.date,
    // Die Kennung "Post-Zeile" bleibt gleich, solange das Bild gleich gelesen wird.
    eintraege: c.rows
      .map((r, i) => korrigieren({ id: `${c.postId}-${i}`, ...normalizeRow(r, vocab), y: r.y }, c.postId))
      .filter((e) => e.klassen.length || e.klasseRaw),
    bildBreite: c.srcWidth,
  };
  const prev = byDate.get(h.datum);
  // neuester Stand gewinnt (bei gleichem Stand der spätere Post)
  const newer = !prev || (day.stand ?? '') > (prev.stand ?? '') ||
    ((day.stand ?? '') === (prev.stand ?? '') && day.veroeffentlicht > prev.veroeffentlicht);
  if (newer) byDate.set(h.datum, day);
}

// heute (Berlin) und später; dazu der letzte vergangene Tag als Rückblick
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const all = [...byDate.values()].sort((a, b) => a.datum.localeCompare(b.datum));
const tage = all.filter((d) => d.datum >= today);
const vergangen = all.filter((d) => d.datum < today);
if (vergangen.length) tage.unshift(vergangen[vergangen.length - 1]);

// Prüfliste für die Admin-Ansicht; plan.json selbst bleibt ohne Bildpositionen.
const pruefung = {
  tage: tage.map((t) => ({
    datum: t.datum,
    postId: t.postId,
    bildUrl: t.bildUrl,
    bildBreite: t.bildBreite,
    zeilen: Object.fromEntries(t.eintraege.map((e) => [e.id, e.y])),
    offen: Object.fromEntries(t.eintraege
      .map((e) => [e.id, e.korrigiert ? [] : pruefFelder(e, vocab)])
      .filter(([, f]) => f.length)),
  })),
};
for (const t of tage) {
  delete t.bildBreite;
  for (const e of t.eintraege) delete e.y;
}
// 2. Fremdsprache je Klasse (7–10), aus der Klammer hinter der Klasse: "7a (F/T)" -> ["F", "T"].
// Aus allen gelesenen Posts gesammelt und mit dem alten Stand zusammengeführt, damit eine Klasse
// auch bekannt ist, wenn sie gerade nicht im Plan steht.
const old = await readJson('plan.json', null);
const zaehler = new Map();
for (const c of Object.values(cache)) {
  for (const r of c.rows) {
    const e = normalizeRow(r, vocab);
    if (!e.gruppe || e.klassen.length !== 1 || !/^([7-9]|10)[a-e]$/.test(e.klassen[0])) continue;
    const g = e.gruppe.split('/').filter((x) => /^[FST]$/.test(x)).sort();
    if (!g.length) continue;
    const k = e.klassen[0];
    const m = zaehler.get(k) ?? new Map();
    m.set(g.join('/'), (m.get(g.join('/')) ?? 0) + 1);
    zaehler.set(k, m);
  }
}
const sprachen = { ...(old?.sprachen ?? {}) };
for (const [k, m] of zaehler) {
  const [g] = [...m].sort((a, b) => b[1] - a[1])[0];
  sprachen[k] = g.split('/');
}
const plan = {
  version: 1,
  quelle: `${SITE}/11238-2/`,
  sprachen: Object.fromEntries(Object.entries(sprachen).sort(([a], [b]) => parseInt(a) - parseInt(b) || a.localeCompare(b))),
  tage,
};

// nur schreiben, wenn sich der Inhalt geändert hat (sonst gäbe es bei jedem Lauf einen Commit)
const strip = (p) => JSON.stringify({ ...p, aktualisiert: undefined });
const geaendert = !old || strip(old) !== strip(plan);
if (geaendert) {
  plan.aktualisiert = new Date().toISOString();
  await writeJson('plan.json', plan);
  console.log(`plan.json geschrieben: ${tage.map((t) => `${t.datum} (${t.eintraege.length})`).join(', ')}`);
} else {
  console.log('plan.json unverändert');
}
await writeJson('pruefung.json', pruefung);
const offen = pruefung.tage.filter((t) => t.datum >= today)
  .reduce((n, t) => n + Object.keys(t.offen).length, 0);
console.log(`offen zu prüfen: ${offen}`);
// Für den Workflow (Benachrichtigung): Gab es einen neuen Plan, und wie viel ist zu prüfen?
if (process.env.GITHUB_OUTPUT) {
  await fs.appendFile(process.env.GITHUB_OUTPUT, `neuerPlan=${geaendert && parsedNew > 0}\noffen=${offen}\n`);
}
await writeJson('cache.json', cache);
await writeJson('vocab.json', vocab.toJSON());
if (errors.length) console.error('Fehler:', JSON.stringify(errors));
console.log(`neu gelesen: ${parsedNew}`);
