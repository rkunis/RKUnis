import SwiftUI

/// Schwebender Umschalter für den Tag (funktionale Ebene: Glas).
struct TagWahl: View {
    var tage: [Tag]
    @Binding var auswahl: String?
    var anzahl: (Tag) -> Int? = { _ in nil }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            GlasGruppe(abstand: 6) {
                HStack(spacing: 6) {
                    ForEach(tage) { tag in
                        let aktiv = tag.datum == auswahl
                        Button {
                            withAnimation(.snappy) { auswahl = tag.datum }
                        } label: {
                            HStack(spacing: 6) {
                                Text(tag.relativName())
                                    .fontWeight(.semibold)
                                if let n = anzahl(tag) {
                                    Text("\(n)")
                                        .font(.caption.weight(.bold))
                                        .monospacedDigit()
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 1)
                                        .background(.primary.opacity(aktiv ? 0.18 : 0.08), in: Capsule())
                                }
                            }
                            .padding(.horizontal, 4)
                            .frame(minHeight: 32)
                        }
                        .glasKnopf(prominent: aktiv)
                        .accessibilityLabel("\(tag.relativName()), \(tag.kurzDatum)" + (anzahl(tag).map { ", \($0) Änderungen" } ?? ""))
                        .accessibilityAddTraits(aktiv ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
        }
        // Glas-Knöpfe nicht an den Rändern der Scroll-Fläche abschneiden
        .scrollClipDisabled()
    }
}

/// Zeigt das Originalbild der Schulwebsite, zoombar.
struct BildView: View {
    var tag: Tag
    @Environment(\.dismiss) private var dismiss
    @State private var zoom: CGFloat = 1
    @State private var letzterZoom: CGFloat = 1

    var body: some View {
        NavigationStack {
            ScrollView([.horizontal, .vertical]) {
                if let s = tag.bildUrl, let u = URL(string: s) {
                    AsyncImage(url: u) { phase in
                        switch phase {
                        case .success(let img):
                            img.resizable().scaledToFit()
                                .frame(width: UIScreen.main.bounds.width * zoom)
                                .background(.white)
                        case .failure:
                            ContentUnavailableView("Bild nicht geladen", systemImage: "photo.badge.exclamationmark",
                                                   description: Text("Prüfe deine Internetverbindung."))
                        default:
                            ProgressView().padding(60)
                        }
                    }
                }
            }
            .gesture(MagnifyGesture()
                .onChanged { v in zoom = min(4, max(1, letzterZoom * v.magnification)) }
                .onEnded { _ in letzterZoom = zoom })
            .navigationTitle("Original \(tag.kurzDatum)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { dismiss() }
                }
                if let p = tag.postUrl, let u = URL(string: p) {
                    ToolbarItem(placement: .topBarLeading) {
                        Link(destination: u) { Label("Auf der Website öffnen", systemImage: "safari") }
                    }
                }
            }
        }
    }
}
