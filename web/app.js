// RK Unis – Web. Gleiche Logik wie die iOS-App (Shared/*.swift), liest dieselbe plan.json.
'use strict';

// Der Plan wird mit der Website zusammen veröffentlicht (siehe .github/workflows/web.yml).
const PLAN_URL = 'plan.json';
// Vom Admin in der App gesetzt: { wartung, wartungText, hinweis, geaendert }.
// Jede Quelle kann einige Minuten alt sein (Zwischenspeicher), deshalb alle fragen und den neuesten nehmen.
// Die GitHub-API ist sofort aktuell, erlaubt aber nur 60 Abrufe pro Stunde und Netz.
const STATUS_QUELLEN = [
  ['status.json', {}],
  ['https://raw.githubusercontent.com/rkunis/RKUnis/data/status.json', {}],
  ['https://api.github.com/repos/rkunis/RKUnis/contents/status.json?ref=data', { Accept: 'application/vnd.github.raw+json' }],
];
const WEBSITE = 'https://www.robert-koch-gymnasium.berlin/11238-2/';
const SPEICHER = { auswahl: 'rkunis.auswahl.v1', plan: 'rkunis.plan.v1', anleitungAus: 'rkunis.anleitung.aus', status: 'rkunis.status.v1' };

// ---------- Zustand ----------
const zustand = {
  plan: lese(SPEICHER.plan),
  status: lese(SPEICHER.status) ?? {},
  auswahl: lese(SPEICHER.auswahl) ?? { klasse: null, kurse: [] },
  tagID: null,
  tagPhase: null, // Tageshälfte, in der der Tag von Hand gewählt wurde
  suche: '',
  laedt: false,
  fehler: null,
  letzterAbruf: 0,
};

function lese(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function schreibe(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privat-Modus */ } }

// ---------- Datum (Europe/Berlin) ----------
const berlinTag = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d);
// formatToParts: Auf Deutsch formatiert ergibt die Stunde allein "18 Uhr", nicht "18".
const berlinStunde = (d = new Date()) =>
  +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).find((p) => p.type === 'hour').value;
const plusTage = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const WOCHENTAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function relativName(tag) {
  const heute = berlinTag();
  if (tag.datum === heute) return 'Heute';
  if (tag.datum === plusTage(heute, 1)) return 'Morgen';
  if (tag.datum === plusTage(heute, -1)) return 'Gestern';
  return tag.wochentag ?? WOCHENTAGE[new Date(tag.datum + 'T12:00:00Z').getUTCDay()];
}
function kurzDatum(tag) {
  const d = new Date(tag.datum + 'T12:00:00Z');
  return `${KURZ[d.getUTCDay()]}, ${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.`;
}
function standText(tag) {
  const m = tag.stand?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `Stand ${m[3]}.${m[2]}., ${m[4]}:${m[5]}` : null;
}

// "2026-12-21v" vor 15 Uhr, "…n" danach: Eine Tag-Wahl von Hand gilt nur in derselben Tageshälfte.
const phase = () => berlinTag() + (berlinStunde() >= 15 ? 'n' : 'v');

// Heute bis 15 Uhr, danach der nächste Schultag.
function standardTag(plan) {
  if (!plan) return null;
  const heute = berlinTag();
  const kommend = plan.tage.filter((t) => t.datum >= heute);
  if (kommend[0]?.datum === heute && berlinStunde() >= 15 && kommend.length > 1) return kommend[1];
  return kommend[0] ?? plan.tage.at(-1) ?? null;
}

// ---------- Klassen und Filter ----------
// Willkommensklassen (WK1) haben keinen Jahrgang und stehen hinter der Oberstufe.
const WK_STUFE = 99;
const stufe = (k) => (/^WK\d$/.test(k) ? WK_STUFE : parseInt(k, 10) || 0);
const istOberstufe = (k) => stufe(k) === 11 || stufe(k) === 12;
const sortiereKlassen = (l) => [...l].sort((a, b) => stufe(a) - stufe(b) || a.localeCompare(b));
const BEKANNT = [7, 8, 9, 10].flatMap((s) => ['a', 'b', 'c', 'd', 'e'].map((b) => `${s}${b}`)).concat(['11', '12', 'WK1']);

function klassenImPlan(plan) {
  const s = new Set();
  for (const t of plan?.tage ?? []) {
    t.betroffen.forEach((k) => s.add(k));
    t.eintraege.forEach((e) => e.klassen.forEach((k) => s.add(k)));
  }
  // nur echte Klassen; "1" oder "05" sind Lesefehler
  return [...s].filter((k) => /^(([7-9]|10)[a-e]|11|12|WK\d)$/.test(k));
}

function kurseImPlan(plan, jahrgang) {
  const s = new Set();
  for (const t of plan?.tage ?? [])
    for (const e of t.eintraege)
      if (e.klassen.includes(jahrgang))
        for (const f of [e.fach, e.fachAlt]) f?.split(' ').forEach((k) => s.add(k));
  return [...s];
}

const nachStunde = (l) => l.map((e, i) => [e, i]).sort((a, b) => (a[0].von ?? 99) - (b[0].von ?? 99) || a[1] - b[1]).map((x) => x[0]);

function meine(tag, a) {
  if (!a.klasse) return [];
  let l = tag.eintraege.filter((e) => e.klassen.includes(a.klasse));
  if (istOberstufe(a.klasse) && a.kurse.length) {
    l = l.filter((e) => [e.fach, e.fachAlt].filter(Boolean).flatMap((f) => f.split(' ')).some((k) => a.kurse.includes(k)));
  }
  return nachStunde(l);
}

// Klassenübergreifende Einträge derselben Stufe ("9a (F/T), …"), bei denen nicht alle Klassen im Bild stehen.
function vielleicht(tag, a) {
  if (!a.klasse || istOberstufe(a.klasse)) return [];
  const s = stufe(a.klasse);
  return nachStunde(tag.eintraege.filter((e) =>
    e.weitereKlassen && !e.klassen.includes(a.klasse) && e.klassen.some((k) => stufe(k) === s)));
}

// ---------- Darstellung ----------
const ICON = {
  entfall: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  raum: '<path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M15 12h.01"/>',
  klausur: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4"/>',
  betreuung: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 11l2 2 4-4"/>',
  verlegt: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  vertretung: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  tuer: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16M14 12h.01"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  ok: '<path d="M12 2.5 14.6 5l3.5-.3.6 3.5 3 1.9-1.5 3.2 1.5 3.2-3 1.9-.6 3.5-3.5-.3L12 24l-2.6-2.4-3.5.3-.6-3.5-3-1.9 1.5-3.2L2.3 10l3-1.9.6-3.5 3.5.3z"/><path d="m8 12.5 3 3 5-6"/>',
  wlan: '<path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2-1.5M2 8.8a15 15 0 0 1 4.2-2.7M22 8.8A15 15 0 0 0 10.7 5M12 20h.01"/>',
};
Object.assign(ICON, {
  menue: '<path d="M5 7h14M5 12h14M5 17h9"/>',
  teilen: '<path d="M12 3v11M8.5 6.5 12 3l3.5 3.5"/><path d="M8.5 10H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1.5"/>',
  mehr: '<path d="m7.5 10 4.5 4.5 4.5-4.5"/>',
  homeBildschirm: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8.5v7M8.5 12h7"/>',
  punkte: '<circle cx="12" cy="5.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="18.5" r="1.3"/>',
  installieren: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M12 7.5v7M9 11.5l3 3 3-3"/>',
  fertig: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
});
const icon = (n, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true">${ICON[n]}</svg>`;

function artStil(art) {
  const a = (art ?? '').toLowerCase();
  if (a.includes('entfall')) return { c: 'entfall', i: 'entfall', kurz: 'Entfall' };
  if (a.includes('raum')) return { c: 'raum', i: 'raum', kurz: 'Raum' };
  if (a.includes('klausur')) return { c: 'klausur', i: 'klausur', kurz: 'Klausur' };
  if (a.includes('betreuung')) return { c: 'betreuung', i: 'betreuung', kurz: 'Betreuung' };
  if (a.includes('verlegung') || a.includes('tausch')) return { c: 'verlegt', i: 'verlegt', kurz: 'Verlegt' };
  if (a.includes('vertretung') || a.includes('statt') || a.includes('vtr')) return { c: 'vertretung', i: 'vertretung', kurz: 'Vertretung' };
  return { c: 'info', i: 'info', kurz: art || 'Info' };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function stundeText(e) {
  if (e.von != null && e.bis != null && e.bis !== e.von) return `${e.von}–${e.bis}`;
  return e.von != null ? String(e.von) : esc(e.stunde);
}

// Alter Wert durchgestrichen → neuer Wert, wie auf dem Papierplan.
function aenderung(alt, neu, leer = '—') {
  if (alt && neu) return `<del aria-label="statt ${esc(alt)}">${esc(alt)}</del><span class="pfeil" aria-hidden="true">→</span><span class="neu">${esc(neu)}</span>`;
  if (alt) return `<del>${esc(alt)}</del><span class="sr-only"> entfällt</span>`;
  if (neu) return `<span class="neu">${esc(neu)}</span>`;
  return leer ? `<span class="meta">${leer}</span>` : '';
}

function karte(e, zeigeKlasse) {
  const st = artStil(e.art);
  const raum = e.raum || e.raumAlt ? `<span>${icon('tuer')}${aenderung(e.raumAlt, e.raum)}</span>` : '';
  const lehrer = e.lehrer || e.lehrerAlt ? `<span>${icon('person')}${aenderung(e.lehrerAlt, e.lehrer)}</span>` : '';
  return `<article class="card" style="--c: var(--c-${st.c})">
    <div class="stunde" aria-label="${stundeText(e)}. Stunde">${stundeText(e)}<small>Std.</small></div>
    <div class="card-body">
      <div class="card-top">
        <span class="fach">${aenderung(e.fachAlt, e.fach, '')}</span>
        <span class="art">${icon(st.i)}${esc(e.art || st.kurz)}</span>
      </div>
      ${zeigeKlasse ? `<div class="klasse-raw">${esc(e.klasseRaw)}</div>` : ''}
      ${raum || lehrer ? `<div class="details">${raum}${lehrer}</div>` : ''}
      ${e.text ? `<div class="note">${esc(e.text)}</div>` : ''}
    </div>
  </article>`;
}

function zeile(e) {
  const st = artStil(e.art);
  const teile = [];
  if (e.raum || e.raumAlt) teile.push(`<span>${aenderung(e.raumAlt, e.raum)}</span>`);
  if (e.lehrer || e.lehrerAlt) teile.push(`<span>${aenderung(e.lehrerAlt, e.lehrer)}</span>`);
  if (e.text) teile.push(`<span><i>${esc(e.text)}</i></span>`);
  return `<div class="row" style="--c: var(--c-${st.c})">
    <span class="nr">${stundeText(e)}</span>
    <div class="main">
      <div class="line1"><span>${aenderung(e.fachAlt, e.fach, '')}</span><span class="art">${esc(e.art)}</span></div>
      ${teile.length ? `<div class="line2">${teile.join('')}</div>` : ''}
    </div>
  </div>`;
}

const istIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const istAndroid = () => /Android/i.test(navigator.userAgent);
const istInstalliert = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// Android (Chrome): Das Installations-Fenster kann die Seite selbst öffnen, sobald der Browser es anbietet.
let installAngebot = null;
window.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); installAngebot = ev; render(); });
window.addEventListener('appinstalled', () => { installAngebot = null; schreibe(SPEICHER.anleitungAus, true); render(); });

// Anleitung "Als App speichern", passend zum Handy: iPhone (Safari) oder Android (Chrome).
function anleitung() {
  if (istInstalliert() || lese(SPEICHER.anleitungAus) || !(istIOS() || istAndroid())) return '';
  const schritt = (sym, text, rund = false) => `<li><span class="sym${rund ? ' rund' : ''}">${icon(sym)}</span><span>${text}</span></li>`;
  const schritte = istIOS()
    ? [
      schritt('menue', 'Tippe unten in der Adressleiste auf das Menü'),
      schritt('teilen', 'Tippe auf <b>Teilen</b>'),
      schritt('mehr', 'Tippe auf <b>Mehr anzeigen</b>', true),
      schritt('homeBildschirm', 'Tippe auf <b>Zum Home-Bildschirm</b>, dann auf <b>Hinzufügen</b>'),
    ]
    : [
      schritt('punkte', 'Tippe oben rechts auf das Menü (drei Punkte)', true),
      schritt('installieren', 'Tippe auf <b>App installieren</b> oder <b>Zum Startbildschirm hinzufügen</b>'),
      schritt('fertig', 'Tippe auf <b>Installieren</b>', true),
    ];
  const knopf = !istIOS() && installAngebot
    ? `<button class="install-knopf" type="button" data-aktion="installieren">${icon('installieren')}Jetzt als App installieren</button>`
    : '';
  return `<section class="anleitung" aria-labelledby="anleitungTitel">
    <div class="anleitung-kopf">
      <h2 id="anleitungTitel">RK Unis als App</h2>
      <button class="text-button" type="button" data-aktion="anleitung-aus">Ausblenden</button>
    </div>
    <p class="unter">Leg die Seite auf deinen ${istIOS() ? 'Home-Bildschirm' : 'Startbildschirm'}. Dann öffnet sie sich wie eine echte App.</p>
    ${knopf}
    ${knopf ? '<p class="unter">Oder von Hand:</p>' : ''}
    <ol>${schritte.join('')}</ol>
  </section>`;
}

// ---------- Seiten ----------
const $ = (s) => document.querySelector(s);
const inhalt = $('#inhalt');
const tagLeiste = $('#tagLeiste');

function aktuellerTab() {
  const h = location.hash.slice(1);
  return ['meine', 'alle', 'einstellungen'].includes(h) ? h : 'meine';
}

function sichtbareTage(tab) {
  const tage = zustand.plan?.tage ?? [];
  if (tab === 'alle') return tage;
  const kommend = tage.filter((t) => t.datum >= berlinTag());
  return kommend.length ? kommend : tage;
}

function gewaehlterTag(tab) {
  const tage = sichtbareTage(tab);
  const vonHand = zustand.tagPhase === phase() ? tage.find((t) => t.datum === zustand.tagID) : null;
  return vonHand ?? standardTag(zustand.plan);
}

// ---------- Bewegung ----------
// Was gerade zu sehen ist. Nur wenn sich das ändert, wird der Inhalt animiert; ein Neuladen im
// Hintergrund mit gleicher Ansicht soll nicht flackern.
function ansichtJetzt() {
  if (zustand.status.wartung) return { key: 'wartung' };
  if (!zustand.auswahl.klasse) return { key: 'willkommen' };
  const tab = aktuellerTab();
  if (tab === 'einstellungen') return { key: tab, tab };
  const tag = gewaehlterTag(tab);
  return { key: `${tab}|${tag?.datum ?? (zustand.laedt ? 'laedt' : 'leer')}`, tab, datum: tag?.datum };
}

const STAFFEL = '.day-head, .search, .card, .group, .empty, .section-title, .section-note, .anleitung, .stufe, .form-label, .form-group, .form-foot, .wartung';
let bewegungsUhr = 0;

function bewege(art) {
  inhalt.querySelectorAll(STAFFEL).forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
  inhalt.dataset.anim = art;
  clearTimeout(bewegungsUhr);
  bewegungsUhr = setTimeout(() => inhalt.removeAttribute('data-anim'), 1200);
}

function render() {
  const alt = zustand.ansicht;
  const neu = ansichtJetzt();
  zustand.ansicht = neu;
  const titelVorher = $('#titel').textContent;
  zeichne();
  if (alt && $('#titel').textContent !== titelVorher) {
    const t = $('#titel');
    t.classList.remove('titel-neu');
    void t.offsetWidth; // Animation neu starten
    t.classList.add('titel-neu');
  }
  if (alt?.key === neu.key) { inhalt.removeAttribute('data-anim'); return; }
  if (neu.key === 'willkommen') { inhalt.removeAttribute('data-anim'); return; } // hat eine eigene Animation
  // anderer Tag im selben Bereich: seitlich, wie Blättern; sonst von unten herein
  const seitlich = alt && alt.tab === neu.tab && alt.datum && neu.datum;
  bewege(seitlich ? (neu.datum > alt.datum ? 'vor' : 'zurueck') : 'auf');
}

function zeichne() {
  const tab = aktuellerTab();
  document.querySelectorAll('.tabs a[data-tab]').forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });

  if (zustand.status.wartung) return renderWartung();
  const h = $('#hinweis');
  h.hidden = !zustand.status.hinweis;
  h.innerHTML = zustand.status.hinweis ? `${icon('info')}<span>${esc(zustand.status.hinweis)}</span>` : '';

  const a = zustand.auswahl;
  if (!a.klasse) return renderWillkommen();
  $('.tabs').hidden = false;
  $('.topbar').hidden = false;

  if (tab === 'einstellungen') return renderEinstellungen();

  const tag = gewaehlterTag(tab);
  renderTagLeiste(tab, tag);
  $('#bildKnopf').hidden = !tag?.bildUrl;

  if (tab === 'alle') {
    $('#titel').textContent = 'Vertretungsplan';
    document.title = 'Alle – RK Unis';
    return renderAlle(tag);
  }
  $('#titel').textContent = istOberstufe(a.klasse) ? `Jahrgang ${a.klasse}` : `Klasse ${a.klasse}`;
  document.title = `${a.klasse} – RK Unis`;
  renderMeine(tag);
}

function renderTagLeiste(tab, tag) {
  const tage = sichtbareTage(tab);
  tagLeiste.hidden = tage.length < 2;
  if (tage.length < 2) return;
  const zahlen = tage.map((t) => (tab === 'alle' ? t.eintraege.length : meine(t, zustand.auswahl).length));
  const signatur = tage.map((t, i) => `${t.datum}:${relativName(t)}:${zahlen[i]}`).join('|');
  if (tagLeiste.dataset.signatur === signatur) {
    // gleiche Knöpfe: nur die Auswahl umschalten, dann wechselt die Farbe weich
    tagLeiste.querySelectorAll('.chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tag === tag?.datum)));
    return;
  }
  tagLeiste.dataset.signatur = signatur;
  tagLeiste.innerHTML = tage.map((t, i) => {
    const n = zahlen[i];
    const aktiv = t.datum === tag?.datum;
    return `<button class="chip" type="button" data-tag="${esc(t.datum)}" aria-pressed="${aktiv}"
      aria-label="${esc(relativName(t))}, ${esc(kurzDatum(t))}, ${n} Änderungen">${esc(relativName(t))}<span class="count">${n}</span></button>`;
  }).join('');
}

function kopf(tag) {
  const s = standText(tag);
  return `<div class="day-head">
    <h2>${esc(relativName(tag))}, ${esc(kurzDatum(tag))}</h2>
    <div class="meta">${s ? esc(s) : ''}${zustand.fehler ? ` · <span class="warn">${esc(zustand.fehler)}</span>` : ''}</div>
  </div>`;
}

function leer() {
  if (zustand.laedt) {
    const karte = '<div class="card skelett" aria-hidden="true"><div class="stunde"></div><div class="card-body"><i></i><i></i></div></div>';
    return `<p class="sr-only" role="status">Lade Vertretungsplan …</p><div class="cards">${karte.repeat(3)}</div>`;
  }
  return `<div class="empty">${icon('wlan', 'big')}
    <h3>Kein Plan</h3><p>${esc(zustand.fehler ?? 'Es ist noch kein Vertretungsplan online.')}</p>
    <p style="margin-top:14px"><button class="button-prominent" type="button" data-aktion="laden">Erneut versuchen</button></p></div>`;
}

function renderMeine(tag) {
  if (!tag) { inhalt.innerHTML = leer(); return; }
  const a = zustand.auswahl;
  const m = meine(tag, a);
  const v = vielleicht(tag, a);
  let html = kopf(tag);
  if (!m.length) {
    html += `<div class="empty">${icon('ok', 'big')}<h3>Keine Änderungen</h3>
      <p>${istOberstufe(a.klasse) && a.kurse.length ? 'Für deine Kurse steht nichts im Plan.' : `Für ${esc(a.klasse)} steht nichts im Plan. Normaler Unterricht.`}</p></div>`;
  } else {
    html += `<div class="cards">${m.map((e) => karte(e, !istOberstufe(a.klasse) && e.klassen.length > 1)).join('')}</div>`;
  }
  if (v.length) {
    html += `<div class="vielleicht"><h2 class="section-title">Vielleicht auch für dich</h2>
      <p class="section-note">Klassenübergreifende Kurse deiner Stufe. Im Plan sind nicht alle Klassen zu sehen.</p>
      <div class="cards">${v.map((e) => karte(e, true)).join('')}</div></div>`;
  }
  html += anleitung();
  inhalt.innerHTML = html;
}

function renderAlle(tag) {
  if (!tag) { inhalt.innerHTML = leer(); return; }
  const q = zustand.suche.trim().toLowerCase();
  const liste = tag.eintraege.filter((e) => !q || [e.klasseRaw, e.fach, e.fachAlt, e.lehrer, e.lehrerAlt, e.raum, e.raumAlt, e.art, e.text]
    .some((x) => x && x.toLowerCase().includes(q)));
  const gruppen = new Map();
  for (const e of liste) {
    const k = e.klassen[0] ?? e.klasseRaw;
    if (!gruppen.has(k)) gruppen.set(k, []);
    gruppen.get(k).push(e);
  }
  let html = kopf(tag);
  html += `<input class="search" type="search" id="suche" placeholder="Klasse, Lehrer, Fach, Raum" aria-label="Plan durchsuchen" value="${esc(zustand.suche)}">`;
  if (!liste.length) html += `<p class="meta" style="padding:0 4px">${q ? `Nichts gefunden für „${esc(zustand.suche)}“.` : 'Keine Einträge an diesem Tag.'}</p>`;
  for (const k of sortiereKlassen([...gruppen.keys()])) {
    const mine = k === zustand.auswahl.klasse ? ' <span class="mine">· deine Klasse</span>' : '';
    html += `<section class="group"><h3>${istOberstufe(k) ? 'Jahrgang' : 'Klasse'} ${esc(k)}${mine}</h3>
      <div class="rows">${gruppen.get(k).map(zeile).join('')}</div></section>`;
  }
  // Fokus und Cursor im Suchfeld beim Neuzeichnen behalten
  const fokus = document.activeElement?.id === 'suche' ? document.activeElement.selectionStart : null;
  inhalt.innerHTML = html;
  if (fokus != null) { const s = $('#suche'); s.focus(); s.setSelectionRange(fokus, fokus); }
}

function klassenGitter(gewaehlt) {
  const alle = sortiereKlassen([...new Set([...BEKANNT, ...klassenImPlan(zustand.plan)])]);
  const stufen = new Map();
  for (const k of alle) { const s = istOberstufe(k) ? 11 : stufe(k); if (s) { if (!stufen.has(s)) stufen.set(s, []); stufen.get(s).push(k); } }
  let html = '<div class="stufen">';
  for (const [s, ks] of [...stufen].sort((x, y) => x[0] - y[0])) {
    const ober = s === 11;
    html += `<section class="stufe${ober ? ' ober' : ''}"><h3>${ober ? 'Oberstufe' : s === WK_STUFE ? 'Willkommensklasse' : `Klasse ${s}`}</h3><div class="klassen">`;
    html += ks.map((k) => `<button class="klasse" type="button" data-klasse="${esc(k)}" aria-pressed="${k === gewaehlt}"
      aria-label="${ober ? 'Jahrgang' : 'Klasse'} ${esc(k)}">${esc(k)}${ober ? '<small>Jahrgang</small>' : ''}</button>`).join('');
    html += '</div></section>';
  }
  return html + '</div>';
}

function renderWartung() {
  $('.tabs').hidden = true;
  $('.topbar').hidden = true;
  $('#hinweis').hidden = true;
  tagLeiste.hidden = true;
  document.title = 'Wartung – RK Unis';
  inhalt.innerHTML = `<section class="wartung">
    <img src="icons/icon-192.png" alt="" width="76" height="76">
    <h2>Gleich wieder da</h2>
    <p>${esc(zustand.status.wartungText || 'RK Unis wird gerade überarbeitet. Schau in ein paar Minuten wieder vorbei.')}</p>
    <a class="text-button" href="${WEBSITE}" target="_blank" rel="noopener">Vertretungsplan auf der Schulwebsite</a>
  </section>`;
}

function renderWillkommen() {
  $('.tabs').hidden = true;
  tagLeiste.hidden = true;
  $('#bildKnopf').hidden = true;
  $('.topbar').hidden = true;
  document.title = 'RK Unis – Vertretungsplan';
  inhalt.innerHTML = `<div class="willkommen-seite">
    <div class="willkommen">
      <img class="app-icon" src="icons/icon-192.png" alt="" width="76" height="76">
      <h1>Welche Klasse bist du?</h1>
      <p>Dann siehst du sofort deine Vertretungen. Ändern kannst du das jederzeit in den Einstellungen.</p>
    </div>
    ${klassenGitter(null)}
  </div>`;
}

function renderEinstellungen() {
  tagLeiste.hidden = true;
  $('#bildKnopf').hidden = true;
  $('#titel').textContent = 'Einstellungen';
  document.title = 'Einstellungen – RK Unis';
  const a = zustand.auswahl;
  let html = `<p class="form-label">Deine Klasse</p>${klassenGitter(a.klasse)}<div style="height:22px"></div>`;
  if (istOberstufe(a.klasse)) {
    const vorschlag = [...new Set([...kurseImPlan(zustand.plan, a.klasse),
      'de', 'en', 'ma', 'ph', 'ch', 'bi', 'ge', 'pw', 'ek', 'ku', 'mu', 'sp', 'fr', 'pl', 'DE', 'EN', 'MA', 'PH', 'CH', 'BI', 'GE', 'PW', ...a.kurse])]
      .sort((x, y) => x.localeCompare(y, 'de', { sensitivity: 'base' }) || x.localeCompare(y));
    html += `<p class="form-label">Meine Kurse</p><div class="form-group">
      <input class="kurs-input" id="kursNeu" placeholder="Kürzel hinzufügen, z. B. ma" autocapitalize="off" autocomplete="off" aria-label="Kurs-Kürzel hinzufügen">
      <div class="kurse">${vorschlag.map((k) => `<button class="kurs" type="button" data-kurs="${esc(k)}" aria-pressed="${a.kurse.includes(k)}">${esc(k)}<small>${k === k.toUpperCase() ? 'LK' : 'GK'}</small></button>`).join('')}</div>
    </div><p class="form-foot">Keine Kurse gewählt = alles für deinen Jahrgang. Groß (MA) = Leistungskurs, klein (ma) = Grundkurs.</p>`;
  }
  // Als Web-App vom Home-Bildschirm geöffnet: Installationshinweis überflüssig
  if (!istInstalliert()) {
    html += `<p class="form-label">App</p><div class="form-group">
    <div class="form-row"><span>${istIOS()
      ? 'Menü unten in der Adressleiste → Teilen → Mehr anzeigen → „Zum Home-Bildschirm“ → Hinzufügen.'
      : istAndroid()
        ? 'Menü ⋮ oben rechts → „App installieren“ oder „Zum Startbildschirm hinzufügen“ → Installieren.'
        : 'Auf dem iPhone: Menü in der Adressleiste → Teilen → „Zum Home-Bildschirm“. Auf Android: Menü ⋮ → „App installieren“.'}</span></div>
  </div>`;
  }
  html += `<p class="form-label">Über</p><div class="form-group"><div class="form-row"><span>Unsere Schule hat seit Jahren keine richtige Vertretungsplan-App. Deshalb habe ich RK Unis für euch gebaut, damit ihr eure Vertretungen mit einem Blick seht.</span></div></div>`;
  inhalt.innerHTML = html;
}

// ---------- Ereignisse ----------
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('button, a');
  if (!t) return;
  if (t.dataset.tag) { zustand.tagID = t.dataset.tag; zustand.tagPhase = phase(); render(); return; }
  if (t.dataset.klasse) {
    const k = t.dataset.klasse;
    const warNeu = !zustand.auswahl.klasse;
    zustand.auswahl = { klasse: k, kurse: k === zustand.auswahl.klasse ? zustand.auswahl.kurse : [] };
    schreibe(SPEICHER.auswahl, zustand.auswahl);
    if (warNeu) location.hash = '#meine';
    render();
    return;
  }
  if (t.dataset.kurs) {
    const k = t.dataset.kurs, l = zustand.auswahl.kurse;
    zustand.auswahl.kurse = l.includes(k) ? l.filter((x) => x !== k) : [...l, k];
    schreibe(SPEICHER.auswahl, zustand.auswahl);
    render();
    return;
  }
  if (t.dataset.aktion === 'laden') { laden(true); return; }
  if (t.dataset.aktion === 'installieren' && installAngebot) {
    installAngebot.prompt();
    installAngebot.userChoice.finally(() => { installAngebot = null; render(); });
    return;
  }
  if (t.dataset.aktion === 'anleitung-aus') { schreibe(SPEICHER.anleitungAus, true); render(); return; }
  if (t.dataset.close != null) { $('#bildDialog').close(); }
});

document.addEventListener('input', (ev) => {
  if (ev.target.id === 'suche') { zustand.suche = ev.target.value; render(); }
});
document.addEventListener('keydown', (ev) => {
  if (ev.target.id === 'kursNeu' && ev.key === 'Enter') {
    const k = ev.target.value.trim();
    if (k && !zustand.auswahl.kurse.includes(k)) {
      zustand.auswahl.kurse = [...zustand.auswahl.kurse, k];
      schreibe(SPEICHER.auswahl, zustand.auswahl);
    }
    render();
  }
});

$('#bildKnopf').addEventListener('click', () => {
  const tag = gewaehlterTag(aktuellerTab());
  if (!tag?.bildUrl) return;
  $('#bildImg').src = tag.bildUrl;
  $('#bildTitel').textContent = `Original ${kurzDatum(tag)}`;
  const link = $('#bildLink');
  link.href = tag.postUrl ?? WEBSITE;
  $('#bildDialog').showModal();
});

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });
// Bleibt die Seite über 15 Uhr oder Mitternacht offen, springt sie auf den richtigen Tag.
let letztePhase = phase();
const phaseNeu = () => { if (phase() !== letztePhase) { letztePhase = phase(); render(); } };
setInterval(phaseNeu, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') phaseNeu();
  if (document.visibilityState === 'visible' && Date.now() - zustand.letzterAbruf > 60_000) laden(false);
});

// ---------- Laden ----------
async function ladeStatus() {
  const t = Math.floor(Date.now() / 60000);
  const antworten = await Promise.allSettled(STATUS_QUELLEN.map(async ([url, headers], i) => {
    // die API nicht mit Zeitstempel: sie antwortet sonst nie mit 304 (zählt nicht gegen das Limit)
    const r = await fetch(i === 2 ? url : `${url}${url.includes('?') ? '&' : '?'}t=${t}`,
      { headers, cache: i === 2 ? 'no-cache' : 'no-store' });
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }));
  const gueltig = antworten.filter((a) => a.status === 'fulfilled' && a.value && typeof a.value === 'object').map((a) => a.value);
  if (!gueltig.length) return; // offline: letzten Stand behalten
  // neuester Stand gewinnt; ohne Zeitangabe zählt die Website (erste Quelle)
  const neu = gueltig.reduce((a, b) => ((b.geaendert ?? '') > (a.geaendert ?? '') ? b : a));
  zustand.status = neu;
  schreibe(SPEICHER.status, neu);
}

async function laden(anzeigen) {
  if (zustand.laedt) return;
  zustand.laedt = true;
  if (anzeigen || !zustand.plan) render();
  ladeStatus().then(render);
  try {
    // Minuten-Zeitstempel umgeht alte Zwischenspeicher
    const r = await fetch(`${PLAN_URL}?t=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const plan = await r.json();
    zustand.plan = plan;
    schreibe(SPEICHER.plan, plan);
    zustand.fehler = null;
    zustand.letzterAbruf = Date.now();
  } catch {
    zustand.fehler = zustand.plan
      ? 'Offline – du siehst den zuletzt geladenen Plan.'
      : 'Der Plan konnte nicht geladen werden. Prüfe deine Internetverbindung.';
  } finally {
    zustand.laedt = false;
    render();
  }
}

render();
laden(false);
