import SwiftUI

/// Startseite: Vertretungen der eigenen Klasse.
struct MeineView: View {
    @Environment(PlanStore.self) private var store
    @State private var tagID: String?
    /// Phase, in der der Tag von Hand gewählt wurde; danach gilt wieder der Standard-Tag.
    @State private var tagPhase: String?
    @State private var zeigeBild = false

    private var tage: [Tag] {
        guard let p = store.plan else { return [] }
        let heute = Berlin.heute()
        // vergangene Tage nur, wenn sonst nichts da ist
        let kommend = p.tage.filter { $0.datum >= heute }
        return kommend.isEmpty ? p.tage : kommend
    }

    private var tag: Tag? {
        (tagPhase == store.phase ? tage.first(where: { $0.datum == tagID }) : nil) ?? store.plan?.standardTag()
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    // Tag-Wahl im Inhalt statt schwebend: Die schwebende Leiste blieb beim Einklappen
                    // des großen Titels mitten im Bild hängen (iOS 26).
                    if tage.count > 1 {
                        TagWahl(tage: tage, auswahl: Binding(
                            get: { tag?.datum },
                            set: { tagID = $0; tagPhase = store.phase }
                        ), anzahl: { Filter.meine($0, store.auswahl).count })
                        .padding(.horizontal, -16)
                    }
                    HinweisBanner()
                    if let tag {
                        kopf(tag)
                        inhalt(tag)
                    } else if store.laedt {
                        ProgressView("Lade Vertretungsplan …")
                            .frame(maxWidth: .infinity)
                            .padding(.top, 80)
                    } else {
                        ContentUnavailableView {
                            Label("Kein Plan", systemImage: "wifi.slash")
                        } description: {
                            Text(store.fehler ?? "Es ist noch kein Vertretungsplan online.")
                        } actions: {
                            Button("Erneut versuchen") { Task { await store.aktualisieren() } }
                                .glasKnopf(prominent: true)
                        }
                        .padding(.top, 40)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .background(Color(.systemGroupedBackground))
            .refreshable { await store.aktualisieren() }
            .navigationTitle(store.auswahl.klasse.map { Klassen.istOberstufe($0) ? "Jahrgang \($0)" : "Klasse \($0)" } ?? "")
            .toolbar {
                if tag?.bildUrl != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { zeigeBild = true } label: {
                            Label("Originalbild", systemImage: "photo")
                        }
                    }
                }
            }
            .sheet(isPresented: $zeigeBild) {
                if let tag { BildView(tag: tag) }
            }
        }
    }

    @ViewBuilder
    private func kopf(_ tag: Tag) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(tag.relativName()), \(tag.kurzDatum)")
                .font(.title3.weight(.semibold))
            HStack(spacing: 6) {
                if let s = tag.standText { Text(s) }
                if let f = store.fehler { Text("· \(f)").foregroundStyle(.orange) }
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
        .padding(.top, 4)
        .padding(.bottom, 4)
    }

    @ViewBuilder
    private func inhalt(_ tag: Tag) -> some View {
        let meine = Filter.meine(tag, store.auswahl)
        let vielleicht = Filter.vielleicht(tag, store.auswahl)

        if meine.isEmpty {
            VStack(spacing: 10) {
                Image(systemName: "checkmark.seal.fill")
                    .font(.system(size: 48))
                    .foregroundStyle(.green)
                Text("Keine Änderungen")
                    .font(.title2.bold())
                Text(store.auswahl.istOberstufe && !store.auswahl.kurse.isEmpty
                     ? "Für deine Kurse steht nichts im Plan."
                     : "Für \(store.auswahl.klasse ?? "deine Klasse") steht nichts im Plan. Normaler Unterricht.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 36)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        } else {
            ForEach(Array(meine.enumerated()), id: \.offset) { _, e in
                EintragKarte(eintrag: e, zeigeKlasse: store.auswahl.istOberstufe == false && e.klassen.count > 1)
            }
        }

        if !vielleicht.isEmpty {
            Text("Vielleicht auch für dich")
                .font(.headline)
                .padding(.top, 14)
            Text("Klassenübergreifende Kurse deiner Stufe. Im Plan sind nicht alle Klassen zu sehen.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            ForEach(Array(vielleicht.enumerated()), id: \.offset) { _, e in
                EintragKarte(eintrag: e, zeigeKlasse: true)
                    .opacity(0.85)
            }
        }
    }
}
