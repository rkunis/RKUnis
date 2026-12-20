import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Einstellung im Widget ("Widget bearbeiten")

struct KlassenOptionen: DynamicOptionsProvider {
    func results() async throws -> [String] {
        let ausPlan = PlanAPI.gespeichert()?.klassen ?? []
        return Klassen.sortiert(Array(Set(Klassen.bekannt).union(ausPlan)))
    }
}

struct KlasseIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Klasse"
    static var description = IntentDescription("Zeigt die Vertretungen deiner Klasse.")

    @Parameter(title: "Klasse", optionsProvider: KlassenOptionen())
    var klasse: String?

    // Kürzel mit Komma, z. B. "de, ma, PW". Leer = ganzer Jahrgang.
    @Parameter(title: "Kurse (nur 11/12, mit Komma)")
    var kurse: String?

    /// Aus dem Widget, sonst aus der App (wenn App Group verfügbar).
    var auswahl: Auswahl {
        if let k = klasse, !k.isEmpty {
            let liste = (kurse ?? "").split(whereSeparator: { $0 == "," || $0 == " " }).map(String.init)
            // Sprache aus der App übernehmen, wenn das Widget dieselbe Klasse zeigt
            let app = AuswahlSpeicher.laden()
            return Auswahl(klasse: k, kurse: liste, sprache: app.klasse == k ? app.sprache : nil)
        }
        return AuswahlSpeicher.laden()
    }
}

// MARK: - Daten

struct PlanEintrag: TimelineEntry {
    let date: Date
    let auswahl: Auswahl
    let tag: Tag?
    let meine: [Eintrag]
    let offline: Bool

    static func beispiel() -> PlanEintrag {
        let e = [
            Eintrag(klassen: ["7a"], gruppe: nil, weitereKlassen: false, klasseRaw: "7a", stunde: "2", von: 2, bis: 2,
                    fach: "Ma", fachAlt: "De", raum: "A 101", raumAlt: nil, art: "Vertretung",
                    lehrer: "Snb", lehrerAlt: "Msf", text: nil, entfall: false),
            Eintrag(klassen: ["7a"], gruppe: nil, weitereKlassen: false, klasseRaw: "7a", stunde: "5", von: 5, bis: 5,
                    fach: nil, fachAlt: "Sp", raum: nil, raumAlt: nil, art: "Entfall",
                    lehrer: nil, lehrerAlt: "Hol", text: nil, entfall: true),
            Eintrag(klassen: ["7a"], gruppe: nil, weitereKlassen: false, klasseRaw: "7a", stunde: "6", von: 6, bis: 6,
                    fach: "Ph", fachAlt: nil, raum: "A 204", raumAlt: "A 108", art: "Raum-Vtr.",
                    lehrer: "Pot", lehrerAlt: nil, text: nil, entfall: false),
        ]
        let tag = Tag(datum: Berlin.heute(), wochentag: nil, stand: nil, betroffen: ["7a"], postId: 0,
                      postTitel: nil, postUrl: nil, bildUrl: nil, veroeffentlicht: nil, eintraege: e)
        return PlanEintrag(date: .now, auswahl: Auswahl(klasse: "7a"), tag: tag, meine: e, offline: false)
    }
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> PlanEintrag { .beispiel() }

    func snapshot(for configuration: KlasseIntent, in context: Context) async -> PlanEintrag {
        if context.isPreview { return .beispiel() }
        let (plan, offline) = await laden()
        return baue(plan, configuration.auswahl, jetzt: .now, offline: offline)
    }

    func timeline(for configuration: KlasseIntent, in context: Context) async -> Timeline<PlanEintrag> {
        let jetzt = Date.now
        let auswahl = configuration.auswahl
        let (plan, offline) = await laden()
        // Morgens und mittags oft neu laden, abends und nachts selten.
        let cal = Berlin.calendar
        let stunde = cal.component(.hour, from: jetzt)
        let naechster = jetzt.addingTimeInterval((5..<17).contains(stunde) ? 15 * 60 : 60 * 60)
        var eintraege = [baue(plan, auswahl, jetzt: jetzt, offline: offline)]
        // Um 15 Uhr springt die Anzeige auf den nächsten Schultag.
        if let um15 = cal.date(bySettingHour: 15, minute: 0, second: 0, of: jetzt), um15 > jetzt, um15 < naechster {
            eintraege.append(baue(plan, auswahl, jetzt: um15, offline: offline))
        }
        return Timeline(entries: eintraege, policy: .after(naechster))
    }

    private func laden() async -> (Plan?, Bool) {
        do { return (try await PlanAPI.laden(timeout: 12), false) }
        catch { return (PlanAPI.gespeichert(), true) }
    }

    private func baue(_ plan: Plan?, _ auswahl: Auswahl, jetzt: Date, offline: Bool) -> PlanEintrag {
        let tag = plan?.standardTag(now: jetzt)
        let meine = tag.map { Filter.meine($0, auswahl, plan: plan) } ?? []
        return PlanEintrag(date: jetzt, auswahl: auswahl, tag: tag, meine: meine, offline: offline)
    }
}

// MARK: - Ansichten

struct RKUnisWidgetView: View {
    @Environment(\.widgetFamily) private var family
    var e: PlanEintrag

    var body: some View {
        Group {
            if e.auswahl.klasse == nil {
                keineKlasse
            } else {
                switch family {
                case .accessoryInline: inline
                case .accessoryCircular: rund
                case .accessoryRectangular: rechteckig
                case .systemSmall: klein
                default: liste
                }
            }
        }
        .containerBackground(for: .widget) { Color(.systemBackground) }
    }

    private var klasse: String { e.auswahl.klasse ?? "?" }
    private var tagName: String { e.tag?.relativName(now: e.date) ?? "–" }

    private var keineKlasse: some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: "person.crop.circle.badge.questionmark").font(.title2).foregroundStyle(.tint)
            Text("Klasse wählen").font(.headline)
            if family != .accessoryInline {
                Text("Widget lange drücken → „Widget bearbeiten“.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var kopf: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(klasse).font(.headline.weight(.bold)).widgetAccentable()
            Text(tagName).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            if e.offline { Image(systemName: "wifi.slash").font(.caption2).foregroundStyle(.secondary) }
        }
    }

    // Klein: Anzahl groß, darunter die erste Änderung
    private var klein: some View {
        VStack(alignment: .leading, spacing: 4) {
            kopf
            Spacer(minLength: 0)
            if e.meine.isEmpty {
                Image(systemName: "checkmark.seal.fill").font(.title).foregroundStyle(.green).widgetAccentable()
                Text("Keine Änderungen").font(.subheadline.weight(.semibold))
            } else {
                Text("\(e.meine.count)")
                    .font(.system(size: 40, weight: .bold, design: .rounded))
                    .widgetAccentable()
                Text(e.meine.count == 1 ? "Änderung" : "Änderungen").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                if let erste = e.meine.first {
                    Text(erste.zusammenfassung).font(.caption2).lineLimit(2)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // Mittel/Groß: Liste
    private var liste: some View {
        let max = family == .systemLarge ? 8 : 3
        return VStack(alignment: .leading, spacing: family == .systemLarge ? 8 : 6) {
            kopf
            if e.meine.isEmpty {
                Spacer(minLength: 0)
                Label("Keine Änderungen – normaler Unterricht", systemImage: "checkmark.seal.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.green)
                Spacer(minLength: 0)
            } else {
                ForEach(Array(e.meine.prefix(max).enumerated()), id: \.offset) { _, x in
                    zeile(x)
                }
                if e.meine.count > max {
                    Text("+ \(e.meine.count - max) weitere").font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func zeile(_ x: Eintrag) -> some View {
        let stil = x.stil
        return HStack(spacing: 8) {
            Text(x.stundeText)
                .font(.system(.subheadline, design: .rounded).weight(.bold))
                .frame(width: 34, height: 26)
                .background(stil.farbe.opacity(0.16), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                .foregroundStyle(stil.farbe)
                .widgetAccentable()
            AenderungText(alt: x.fachAlt, neu: x.fach, leer: x.art)
                .font(.subheadline)
                .lineLimit(1)
            Spacer(minLength: 4)
            Text(x.entfall ? "Entfall" : (x.raum ?? x.art))
                .font(.caption.weight(.medium))
                .foregroundStyle(x.entfall ? AnyShapeStyle(stil.farbe) : AnyShapeStyle(.secondary))
                .lineLimit(1)
        }
    }

    // Sperrbildschirm
    private var rechteckig: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("\(klasse) · \(tagName)").font(.headline).widgetAccentable()
            if e.meine.isEmpty {
                Text("Keine Änderungen")
            } else {
                ForEach(Array(e.meine.prefix(2).enumerated()), id: \.offset) { _, x in
                    Text(x.zusammenfassung).lineLimit(1)
                }
            }
        }
        .font(.caption)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var inline: some View {
        Text(e.meine.isEmpty ? "\(klasse) \(tagName): keine Änderungen" : "\(klasse) \(tagName): \(e.meine.count) Änderungen")
    }

    private var rund: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Text("\(e.meine.count)").font(.title2.bold()).widgetAccentable()
                Text(klasse).font(.caption2)
            }
        }
    }
}

struct RKUnisWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "RKUnisKlasse", intent: KlasseIntent.self, provider: Provider()) { e in
            RKUnisWidgetView(e: e)
        }
        .configurationDisplayName("Meine Vertretungen")
        .description("Änderungen für deine Klasse – heute, ab 15 Uhr für den nächsten Schultag.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge,
                            .accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

@main
struct RKUnisWidgets: WidgetBundle {
    var body: some Widget {
        RKUnisWidget()
    }
}
