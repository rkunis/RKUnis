import SwiftUI

/// Alter Wert durchgestrichen, Pfeil, neuer Wert – wie auf dem Papierplan.
struct AenderungText: View {
    var alt: String?
    var neu: String?
    var leer: String = "—"

    var body: some View {
        switch (alt, neu) {
        case let (a?, n?):
            Text("\(Text(a).strikethrough().foregroundStyle(.secondary)) \(Image(systemName: "arrow.right")) \(Text(n).fontWeight(.semibold))")
                .accessibilityLabel("\(n) statt \(a)")
        case let (a?, nil):
            Text(a).strikethrough().foregroundStyle(.secondary)
                .accessibilityLabel("\(a) entfällt")
        case let (nil, n?):
            Text(n).fontWeight(.semibold)
        default:
            Text(leer).foregroundStyle(.tertiary)
        }
    }
}
