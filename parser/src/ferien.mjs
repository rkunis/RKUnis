// Entscheidet, ob ein automatischer Lauf nötig ist. In den Ferien reicht einer am Tag (15 Uhr),
// ein paar Tage vor Schulbeginn läuft wieder alles normal.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Berliner Schulferien; "schule" ist der erste Schultag danach. Einzelne freie Tage fehlen
// absichtlich. Fehlt ein Eintrag, läuft einfach der normale Zeitplan: hier jährlich ergänzen.
export const FERIEN = [
  { name: 'Weihnachten', von: '2026-12-23', schule: '2027-01-04' },
  { name: 'Winter', von: '2027-02-01', schule: '2027-02-08' },
  { name: 'Ostern', von: '2027-03-22', schule: '2027-04-05' },
  { name: 'Sommer', von: '2027-07-01', schule: '2027-08-16' },
];
const VORLAUF_TAGE = 3;

function berlin(jetzt) {
  const teile = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(jetzt);
  const t = Object.fromEntries(teile.map((p) => [p.type, p.value]));
  return { tag: `${t.year}-${t.month}-${t.day}`, stunde: +t.hour, minute: +t.minute };
}

function minusTage(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** Ferien, in denen nur einmal am Tag gesucht wird, sonst undefined. */
export function ruhigeFerien(jetzt = new Date()) {
  const { tag } = berlin(jetzt);
  return FERIEN.find((f) => tag >= f.von && tag < minusTage(f.schule, VORLAUF_TAGE));
}

/**
 * ausloeser: "wecker" (cron-job.org), "schedule" (GitHub-Zeitplan, unpünktliche Reserve),
 * alles andere (App, von Hand, Push) läuft immer.
 */
export function sollLaufen(ausloeser, jetzt = new Date()) {
  if (ausloeser !== 'wecker' && ausloeser !== 'schedule') return true;
  if (!ruhigeFerien(jetzt)) return true;
  // Der Wecker klingelt alle 15 Minuten; nur der Lauf um 15:00 Uhr zählt.
  const { stunde, minute } = berlin(jetzt);
  return ausloeser === 'wecker' && stunde === 15 && minute < 15;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ausloeser = process.argv[2] ?? 'hand';
  const laufen = sollLaufen(ausloeser);
  console.log(`${ausloeser}: ${laufen ? 'läuft' : `Ferien (${ruhigeFerien().name}), nichts zu tun`}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `laufen=${laufen}\n`);
}
