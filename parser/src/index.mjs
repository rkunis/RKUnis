// Holt die neuesten Vertretungsplan-Posts der RKG-Website, liest die Bilder aus
// und schreibt plan.json (für App, Widget und später APK/Website).
//
// Aufruf: node src/index.mjs <ausgabe-ordner>
// Im Ausgabe-Ordner liegen danach:
//   plan.json   – die Daten für die Apps
//   cache.json  – rohe OCR-Ergebnisse je Post (damit Bilder nur einmal gelesen werden)
//   vocab.json  – gelerntes Wörterbuch der Kürzel

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWorker } from 'tesseract.js';
import { parseImage } from './parse-image.mjs';
import { Vocab, normalizeRow, parseHeader } from './normalize.mjs';

const SITE = 'https://www.robert-koch-gymnasium.berlin';
const CATEGORY = 3486; // Kategorie "Vertretungen"
const POSTS = 30;
const PARSER_VERSION = 7; // erhöhen, wenn sich parse-image ändert -> alles neu lesen

const outDir = path.resolve(process.argv[2] ?? 'out');
await fs.mkdir(outDir, { recursive: true });

const readJson = async (f, fb) => {
  try { return JSON.parse(await fs.readFile(path.join(outDir, f), 'utf8')); } catch { return fb; }
};
const writeJson = (f, v) => fs.writeFile(path.join(outDir, f), JSON.stringify(v, null, 1) + '\n');

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'RKUnis-Parser/1.0' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

// --- Posts und Bilder holen ---------------------------------------------
const posts = await getJson(
  `${SITE}/wp-json/wp/v2/posts?categories=${CATEGORY}&per_page=${POSTS}` +
    `&_fields=id,date,modified,title,link,featured_media`,
);
const mediaIds = posts.map((p) => p.featured_media).filter(Boolean);
const media = mediaIds.length
  ? await getJson(`${SITE}/wp-json/wp/v2/media?include=${mediaIds.join(',')}&per_page=100&_fields=id,source_url`)
  : [];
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
const keep = new Set(posts.map((p) => String(p.id)));
for (const k of Object.keys(cache)) if (!keep.has(k)) delete cache[k];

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
    eintraege: c.rows.map((r) => normalizeRow(r, vocab)).filter((e) => e.klassen.length || e.klasseRaw),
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

const plan = { version: 1, quelle: `${SITE}/11238-2/`, tage };

// nur schreiben, wenn sich der Inhalt geändert hat (sonst gäbe es bei jedem Lauf einen Commit)
const old = await readJson('plan.json', null);
const strip = (p) => JSON.stringify({ ...p, aktualisiert: undefined });
if (!old || strip(old) !== strip(plan)) {
  plan.aktualisiert = new Date().toISOString();
  await writeJson('plan.json', plan);
  console.log(`plan.json geschrieben: ${tage.map((t) => `${t.datum} (${t.eintraege.length})`).join(', ')}`);
} else {
  console.log('plan.json unverändert');
}
await writeJson('cache.json', cache);
await writeJson('vocab.json', vocab.toJSON());
if (errors.length) console.error('Fehler:', JSON.stringify(errors));
console.log(`neu gelesen: ${parsedNew}`);
