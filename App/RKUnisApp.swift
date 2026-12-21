import SwiftUI
import WidgetKit

@main
struct RKUnisApp: App {
    @State private var store = PlanStore()
    @State private var admin = AdminStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .environment(admin)
                .task { await store.aktualisieren() }
                // um 15 Uhr und um Mitternacht springt die Ansicht von selbst auf den richtigen Tag
                .task {
                    while !Task.isCancelled {
                        store.phasePruefen()
                        try? await Task.sleep(for: .seconds(30))
                    }
                }
                // rkunis://pruefen (z. B. aus der ntfy-Benachrichtigung) öffnet den Admin-Tab
                .onOpenURL { url in
                    guard url.scheme == "rkunis", admin.aktiv else { return }
                    store.tab = .admin
                    Task {
                        await store.aktualisieren()
                        await admin.laden()
                    }
                }
        }
        .onChange(of: scenePhase) { _, phase in
            // Bei jedem Öffnen frisch laden (iOS erlaubt kein zuverlässiges Laden im Hintergrund).
            if phase == .active {
                store.phasePruefen()
                Task {
                    await store.aktualisieren(nurWennAlt: true)
                    if admin.aktiv && store.tab == .admin { await admin.laden() }
                }
            }
        }
    }
}

@MainActor
@Observable
final class PlanStore {
    var plan: Plan? = PlanAPI.gespeichert()
    var laedt = false
    var fehler: String?
    var letzterAbruf: Date?
    /// Wartung und Hinweis vom Admin
    var status = PlanStatus()
    var tab: Bereich = .meine
    /// Tageshälfte (siehe Berlin.phase); ändert sich um 15 Uhr und um Mitternacht.
    var phase = Berlin.phase()

    func phasePruefen() {
        let p = Berlin.phase()
        if p != phase { phase = p }
    }

    enum Bereich: Hashable { case meine, alle, admin, einstellungen }
    /// Gespeichert wird in RootView (onChange), damit @Observable keine Property-Observer braucht.
    var auswahl: Auswahl = AuswahlSpeicher.laden()

    func aktualisieren(nurWennAlt: Bool = false) async {
        if nurWennAlt, let l = letzterAbruf, Date().timeIntervalSince(l) < 60 { return }
        if laedt { return }
        laedt = true
        defer { laedt = false }
        async let neuerStatus = PlanAPI.status()
        do {
            let neu = try await PlanAPI.laden()
            if neu != plan {
                plan = neu
                WidgetCenter.shared.reloadAllTimelines()
            }
            fehler = nil
            letzterAbruf = Date()
            if let s = await neuerStatus { status = s }
        } catch {
            fehler = plan == nil
                ? "Der Plan konnte nicht geladen werden. Prüfe deine Internetverbindung."
                : "Offline – du siehst den zuletzt geladenen Plan."
        }
    }
}
