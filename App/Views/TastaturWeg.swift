import SwiftUI
import UIKit

/// Ein Tipp irgendwo außerhalb eines Textfelds schließt die Tastatur (gilt für die ganze App,
/// auch in Sheets). Der Tipp geht trotzdem an Knöpfe und Listen weiter.
struct TastaturWeg: UIViewRepresentable {
    func makeUIView(context: Context) -> FensterView {
        let v = FensterView()
        v.isUserInteractionEnabled = false
        return v
    }

    func updateUIView(_ v: FensterView, context: Context) {}

    final class FensterView: UIView, UIGestureRecognizerDelegate {
        private weak var installiertIn: UIWindow?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let w = window, installiertIn !== w else { return }
            let tap = UITapGestureRecognizer(target: self, action: #selector(tippen))
            tap.cancelsTouchesInView = false
            tap.delegate = self
            w.addGestureRecognizer(tap)
            installiertIn = w
        }

        @objc private func tippen() {
            installiertIn?.endEditing(true)
        }

        /// Tipps in ein Textfeld nicht abfangen, sonst ginge die Tastatur beim Wechseln des Felds zu.
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            var v = touch.view
            while let x = v {
                if x is UITextField || x is UITextView { return false }
                v = x.superview
            }
            return true
        }

        func gestureRecognizer(_ g: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}
