import Foundation

/// Zugriff auf das Repo über die GitHub-API, nur mit dem Token des Admins.
/// Geschrieben wird ausschließlich in den Branch "data" (korrekturen.json, status.json);
/// jeder Push dort startet den Workflow "Vertretungsplan", der den Plan neu veröffentlicht.
struct GitHub: Sendable {
    let token: String

    static let repo = "rkunis/RKUnis"
    static let branch = "data"
    static let workflow = "plan.yml"
    static let actionsSeite = URL(string: "https://github.com/rkunis/RKUnis/actions")!

    enum Fehler: LocalizedError {
        case http(Int, String)
        case konflikt
        case keinSchreibrecht

        var errorDescription: String? {
            switch self {
            case .http(401, _): return "Der Token ist ungültig oder abgelaufen."
            case .http(403, let m): return "Keine Berechtigung (\(m))."
            case .http(404, _): return "Nicht gefunden. Hat der Token Zugriff auf \(GitHub.repo)?"
            case .http(let c, let m): return "GitHub antwortet mit \(c): \(m)"
            case .konflikt: return "Die Datei wurde gerade woanders geändert. Bitte noch einmal versuchen."
            case .keinSchreibrecht: return "Der Token darf das Repo lesen, aber nicht schreiben."
            }
        }
    }

    private func anfrage(_ pfad: String, methode: String = "GET", json: Any? = nil) async throws -> (Data, Int) {
        var req = URLRequest(url: URL(string: "https://api.github.com\(pfad)")!,
                             cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        req.httpMethod = methode
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
        req.setValue("RKUnis-App", forHTTPHeaderField: "User-Agent")
        if let json {
            req.httpBody = try JSONSerialization.data(withJSONObject: json)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, resp) = try await URLSession.shared.data(for: req)
        return (data, (resp as? HTTPURLResponse)?.statusCode ?? 0)
    }

    private func fehler(_ data: Data, _ code: Int) -> Fehler {
        let m = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["message"] as? String
        return .http(code, m ?? "unbekannt")
    }

    /// Prüft, ob der Token in das Repo schreiben darf.
    func pruefen() async throws {
        let (data, code) = try await anfrage("/repos/\(Self.repo)")
        guard code == 200 else { throw fehler(data, code) }
        let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let rechte = obj?["permissions"] as? [String: Any]
        guard rechte?["push"] as? Bool == true else { throw Fehler.keinSchreibrecht }
    }

    /// Datei aus dem Daten-Branch. nil, wenn es sie noch nicht gibt.
    func datei(_ name: String) async throws -> (inhalt: Data, sha: String)? {
        let (data, code) = try await anfrage("/repos/\(Self.repo)/contents/\(name)?ref=\(Self.branch)")
        if code == 404 { return nil }
        guard code == 200 else { throw fehler(data, code) }
        guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sha = obj["sha"] as? String,
              let b64 = obj["content"] as? String,
              let inhalt = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            throw Fehler.http(code, "Datei \(name) nicht lesbar")
        }
        return (inhalt, sha)
    }

    /// Schreibt eine Datei in den Daten-Branch (sha = Stand, auf dem die Änderung beruht).
    func schreiben(_ name: String, inhalt: Data, sha: String?, nachricht: String) async throws {
        var body: [String: Any] = ["message": nachricht, "content": inhalt.base64EncodedString(), "branch": Self.branch]
        if let sha { body["sha"] = sha }
        let (data, code) = try await anfrage("/repos/\(Self.repo)/contents/\(name)", methode: "PUT", json: body)
        if code == 409 || (code == 422 && String(decoding: data, as: UTF8.self).contains("sha")) { throw Fehler.konflikt }
        guard code == 200 || code == 201 else { throw fehler(data, code) }
    }

    /// Startet den Workflow "Vertretungsplan" sofort (sucht nach neuen Posts).
    func starteLauf() async throws {
        let (data, code) = try await anfrage("/repos/\(Self.repo)/actions/workflows/\(Self.workflow)/dispatches",
                                             methode: "POST", json: ["ref": "main"])
        guard code == 204 else { throw fehler(data, code) }
    }

    struct Lauf: Decodable, Identifiable, Hashable {
        var id: Int
        var status: String?
        var conclusion: String?
        var event: String?
        var created_at: String?
        var html_url: String?
    }

    func laeufe(anzahl: Int = 6) async throws -> [Lauf] {
        struct Antwort: Decodable { var workflow_runs: [Lauf] }
        let (data, code) = try await anfrage("/repos/\(Self.repo)/actions/workflows/\(Self.workflow)/runs?per_page=\(anzahl)")
        guard code == 200 else { throw fehler(data, code) }
        return try JSONDecoder().decode(Antwort.self, from: data).workflow_runs
    }
}
