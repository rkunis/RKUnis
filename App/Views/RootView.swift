import SwiftUI
import WidgetKit

struct RootView: View {
    @Environment(PlanStore.self) private var store
    @Environment(AdminStore.self) private var admin

    var body: some View {
        inhalt
            .background(TastaturWeg())
            .onChange(of: store.auswahl) { _, neu in
                AuswahlSpeicher.speichern(neu)
                WidgetCenter.shared.reloadAllTimelines()
            }
    }

    @ViewBuilder
    private var inhalt: some View {
        @Bindable var store = store
        if store.status.istWartung && !admin.aktiv {
            WartungView()
        } else if store.auswahl.klasse == nil {
            WillkommenView()
        } else if let k = store.auswahl.klasse, store.auswahl.sprache == nil, !store.auswahl.istOberstufe,
                  Sprachen.vonKlasse(k, plan: store.plan).count > 1 {
            SprachWahlView(klasse: k)
        } else {
            TabView(selection: $store.tab) {
                MeineView()
                    .tabItem { Label("Meine Klasse", systemImage: "person.crop.rectangle.stack.fill") }
                    .tag(PlanStore.Bereich.meine)
                AllesView()
                    .tabItem { Label("Alle", systemImage: "tablecells.fill") }
                    .tag(PlanStore.Bereich.alle)
                if admin.aktiv {
                    let offen = admin.offen(in: store.plan).count + admin.ausstehend.count
                    AdminView()
                        .tabItem { Label("Admin", systemImage: "checklist") }
                        .badge(offen)
                        .tag(PlanStore.Bereich.admin)
                }
                EinstellungenView()
                    .tabItem { Label("Einstellungen", systemImage: "gearshape.fill") }
                    .tag(PlanStore.Bereich.einstellungen)
            }
        }
    }
}

/// Nach der Klasse (7–10, geteilte Klasse): Welche 2. Fremdsprache? Danach nur die eigene Gruppe.
struct SprachWahlView: View {
    @Environment(PlanStore.self) private var store
    var klasse: String

    var body: some View {
        let sprachen = Sprachen.vonKlasse(klasse, plan: store.plan)
        ScrollView {
            VStack(spacing: 26) {
                VStack(spacing: 10) {
                    Image(systemName: "character.bubble.fill")
                        .font(.system(size: 44))
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                    Text("Welche 2. Fremdsprache hast du?")
                        .font(.largeTitle.bold())
                    Text("In der \(klasse) gibt es \(sprachen.map(Sprachen.name).joined(separator: " und ")). Du siehst dann nur die Stunden deiner Gruppe, auch wenn sie bei einer anderen Klasse im Plan stehen.")
                        .foregroundStyle(.secondary)
                }
                .multilineTextAlignment(.center)

                VStack(spacing: 10) {
                    ForEach(sprachen, id: \.self) { s in
                        Button {
                            withAnimation { store.auswahl.sprache = s }
                        } label: {
                            Text(Sprachen.name(s))
                                .font(.title3.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 52)
                        }
                        .glasKnopf(prominent: true)
                    }
                    Button("Alles anzeigen") {
                        withAnimation { store.auswahl.sprache = "" }
                    }
                    .padding(.top, 4)
                    Button("Andere Klasse wählen") {
                        withAnimation { store.auswahl = Auswahl() }
                    }
                    .foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 20)
            .padding(.vertical, 40)
        }
        .background(Color(.systemGroupedBackground))
    }
}

/// Statt des Plans, wenn der Admin den Wartungsmodus eingeschaltet hat.
struct WartungView: View {
    @Environment(PlanStore.self) private var store

    var body: some View {
        ContentUnavailableView {
            Label("Gleich wieder da", systemImage: "wrench.and.screwdriver.fill")
        } description: {
            Text(store.status.wartungText?.isEmpty == false
                 ? store.status.wartungText!
                 : "RK Unis wird gerade überarbeitet. Schau in ein paar Minuten wieder vorbei.")
        } actions: {
            Button("Erneut prüfen") { Task { await store.aktualisieren() } }
                .glasKnopf(prominent: true)
            Link("Vertretungsplan auf der Schulwebsite", destination: PlanAPI.website)
        }
    }
}

/// Hinweis vom Admin über dem Plan.
struct HinweisBanner: View {
    @Environment(PlanStore.self) private var store

    var body: some View {
        if let h = store.status.hinweisText {
            Label {
                Text(h).frame(maxWidth: .infinity, alignment: .leading)
            } icon: {
                Image(systemName: "info.circle.fill").foregroundStyle(.tint)
            }
            .font(.subheadline)
            .padding(12)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
}

/// Erster Start: Klasse wählen. Nichts anderes wird abgefragt.
struct WillkommenView: View {
    @Environment(PlanStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var wenigBewegung
    @State private var sichtbar = false

    var body: some View {
        ScrollView {
            VStack(spacing: 26) {
                VStack(spacing: 10) {
                    Image("Logo")
                        .resizable()
                        .frame(width: 80, height: 80)
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .shadow(color: .accentColor.opacity(0.3), radius: 12, y: 6)
                        .accessibilityHidden(true)
                    Text("Welche Klasse bist du?")
                        .font(.largeTitle.bold())
                        .padding(.top, 6)
                    Text("Dann siehst du sofort deine Vertretungen. Ändern kannst du das jederzeit in den Einstellungen.")
                        .foregroundStyle(.secondary)
                }
                .multilineTextAlignment(.center)
                .padding(.horizontal, 8)

                KlassenGitter(ausgewaehlt: nil) { k in
                    withAnimation { store.auswahl = Auswahl(klasse: k) }
                }
            }
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 16)
            .padding(.vertical, 28)
            .opacity(sichtbar ? 1 : 0)
            .offset(y: sichtbar || wenigBewegung ? 0 : 12)
        }
        .background(Color(.systemGroupedBackground))
        .onAppear {
            withAnimation(.smooth(duration: 0.5)) { sichtbar = true }
        }
    }
}

/// Klassen als Karten, eine pro Stufe. a–e stehen immer in derselben Spalte.
struct KlassenGitter: View {
    @Environment(PlanStore.self) private var store
    var ausgewaehlt: String?
    var waehlen: (String) -> Void

    private var stufen: [(Int, [String])] {
        let alle = Set(Klassen.bekannt).union(store.plan?.klassen ?? [])
        let gruppen = Dictionary(grouping: alle) { min(Klassen.stufe($0), 11) } // 11 und 12 = Oberstufe
        return gruppen.keys.sorted().filter { $0 > 0 }.map { ($0, Klassen.sortiert(gruppen[$0]!)) }
    }

    var body: some View {
        VStack(spacing: 12) {
            ForEach(stufen, id: \.0) { stufe, klassen in
                let ober = stufe >= 11
                VStack(alignment: .leading, spacing: 10) {
                    Text(ober ? "Oberstufe" : "Klasse \(stufe)")
                        .font(.footnote.weight(.semibold))
                        .textCase(.uppercase)
                        .foregroundStyle(.secondary)
                        .padding(.leading, 4)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: ober ? 2 : 5), spacing: 8) {
                        ForEach(klassen, id: \.self) { k in
                            Button { waehlen(k) } label: {
                                VStack(spacing: 0) {
                                    Text(k)
                                        .font(.system(.title3, design: .rounded, weight: .bold))
                                    if ober {
                                        Text("Jahrgang")
                                            .font(.caption2.weight(.semibold))
                                            .opacity(0.75)
                                    }
                                }
                                .frame(maxWidth: .infinity, minHeight: 48)
                            }
                            .buttonStyle(KlassenKnopf(gewaehlt: k == ausgewaehlt))
                            .accessibilityLabel(ober ? "Jahrgang \(k)" : "Klasse \(k)")
                            .accessibilityAddTraits(k == ausgewaehlt ? .isSelected : [])
                        }
                    }
                }
                .padding(14)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            }
        }
    }
}

/// Fläche statt Glas: die Knöpfe liegen im Inhalt, nicht auf der Bedienebene.
private struct KlassenKnopf: ButtonStyle {
    var gewaehlt: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(gewaehlt ? Color.white : Color.primary)
            .background(
                gewaehlt ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(Color(.tertiarySystemFill)),
                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
            )
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
