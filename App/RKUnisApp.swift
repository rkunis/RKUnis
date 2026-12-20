import SwiftUI
import WidgetKit

@main
struct RKUnisApp: App {
    @State private var store = PlanStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .task { await store.aktualisieren() }
        }
        .onChange(of: scenePhase) { _, phase in
            // Bei jedem Öffnen frisch laden (iOS erlaubt kein zuverlässiges Laden im Hintergrund).
            if phase == .active { Task { await store.aktualisieren(nurWennAlt: true) } }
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
    /// Gespeichert wird in RootView (onChange), damit @Observable keine Property-Observer braucht.
    var auswahl: Auswahl = AuswahlSpeicher.laden()

    func aktualisieren(nurWennAlt: Bool = false) async {
        if nurWennAlt, let l = letzterAbruf, Date().timeIntervalSince(l) < 60 { return }
        if laedt { return }
        laedt = true
        defer { laedt = false }
        do {
            let neu = try await PlanAPI.laden()
            if neu != plan {
                plan = neu
                WidgetCenter.shared.reloadAllTimelines()
            }
            fehler = nil
            letzterAbruf = Date()
        } catch {
            fehler = plan == nil
                ? "Der Plan konnte nicht geladen werden. Prüfe deine Internetverbindung."
                : "Offline – du siehst den zuletzt geladenen Plan."
        }
    }
}
