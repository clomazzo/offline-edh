import Foundation
import UIKit
import Capacitor
import MultipeerConnectivity

// MARK: - View controller che registra il plugin locale

/// Sostituisce CAPBridgeViewController nello storyboard per registrare i plugin dell'app.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(MultipeerPlugin())
    }
}

// MARK: - Plugin Multipeer Connectivity

/// Collegamento diretto tra dispositivi Apple vicini via Wi‑Fi peer‑to‑peer (AWDL) o rete locale.
/// Funziona anche in modalità aereo, purché il Wi‑Fi sia acceso. Nessun server, nessun hotspot.
///
/// API JS (nome "Multipeer"):
///   start({ displayName, serviceType? })  -> { peerId }
///   stop()
///   invite({ peerId })
///   send({ data, peerId? })               (stringa; senza peerId = a tutti)
///   disconnect()
/// Eventi:
///   peerFound { peerId, displayName }, peerLost { peerId },
///   peerState { peerId, displayName, state: "connecting" | "connected" | "notConnected" },
///   message { peerId, data }, error { message }
@objc(MultipeerPlugin)
public class MultipeerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MultipeerPlugin"
    public let jsName = "Multipeer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "invite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
    ]

    private let queue = DispatchQueue(label: "edh.multipeer")
    private var myPeer: MCPeerID?
    private var session: MCSession?
    private var advertiser: MCNearbyServiceAdvertiser?
    private var browser: MCNearbyServiceBrowser?
    /// chiave stringa (displayName univoco) -> MCPeerID
    private var known: [String: MCPeerID] = [:]

    // displayName contiene un suffisso casuale: lo usiamo come id stabile lato JS
    private func key(_ peer: MCPeerID) -> String { peer.displayName }

    private func emit(_ event: String, _ data: [String: Any]) {
        notifyListeners(event, data: data)
    }

    // MARK: metodi JS

    @objc func start(_ call: CAPPluginCall) {
        let name = call.getString("displayName") ?? UIDevice.current.name
        let serviceType = call.getString("serviceType") ?? "edh-offline"
        queue.async {
            self.teardown()
            // displayName max 63 byte UTF-8
            let suffix = String(UUID().uuidString.prefix(6)).lowercased()
            let base = String(name.prefix(40))
            let peer = MCPeerID(displayName: "\(base)#\(suffix)")
            let session = MCSession(peer: peer, securityIdentity: nil, encryptionPreference: .required)
            session.delegate = self
            let advertiser = MCNearbyServiceAdvertiser(peer: peer, discoveryInfo: nil, serviceType: serviceType)
            advertiser.delegate = self
            let browser = MCNearbyServiceBrowser(peer: peer, serviceType: serviceType)
            browser.delegate = self
            self.myPeer = peer
            self.session = session
            self.advertiser = advertiser
            self.browser = browser
            advertiser.startAdvertisingPeer()
            browser.startBrowsingForPeers()
            call.resolve(["peerId": self.key(peer)])
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        queue.async {
            self.teardown()
            call.resolve()
        }
    }

    @objc func invite(_ call: CAPPluginCall) {
        guard let id = call.getString("peerId") else { return call.reject("peerId mancante") }
        queue.async {
            guard let browser = self.browser, let session = self.session, let peer = self.known[id] else {
                return call.reject("peer sconosciuto: \(id)")
            }
            browser.invitePeer(peer, to: session, withContext: nil, timeout: 20)
            call.resolve()
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let text = call.getString("data"), let data = text.data(using: .utf8) else {
            return call.reject("data mancante")
        }
        let target = call.getString("peerId")
        queue.async {
            guard let session = self.session else { return call.reject("sessione non avviata") }
            var peers = session.connectedPeers
            if let target = target { peers = peers.filter { self.key($0) == target } }
            if peers.isEmpty { return call.reject("nessun peer connesso") }
            do {
                try session.send(data, toPeers: peers, with: .reliable)
                call.resolve()
            } catch {
                call.reject("invio fallito: \(error.localizedDescription)")
            }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        queue.async {
            self.session?.disconnect()
            call.resolve()
        }
    }

    private func teardown() {
        advertiser?.stopAdvertisingPeer()
        browser?.stopBrowsingForPeers()
        session?.disconnect()
        advertiser = nil
        browser = nil
        session = nil
        known.removeAll()
    }
}

// MARK: - Delegati

extension MultipeerPlugin: MCSessionDelegate {
    public func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        let s: String
        switch state {
        case .connecting: s = "connecting"
        case .connected: s = "connected"
        case .notConnected: s = "notConnected"
        @unknown default: s = "unknown"
        }
        queue.async { self.known[self.key(peerID)] = peerID }
        emit("peerState", ["peerId": key(peerID), "displayName": peerID.displayName, "state": s])
    }

    public func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        guard let text = String(data: data, encoding: .utf8) else { return }
        emit("message", ["peerId": key(peerID), "data": text])
    }

    public func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String, fromPeer peerID: MCPeerID) {}
    public func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {}
    public func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}
}

extension MultipeerPlugin: MCNearbyServiceAdvertiserDelegate {
    public func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID, withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        // Prototipo: accetta sempre. (Nell'app vera: chiedere conferma o usare un codice partita nel context.)
        queue.async {
            self.known[self.key(peerID)] = peerID
            invitationHandler(true, self.session)
        }
    }

    public func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        emit("error", ["message": "annuncio non avviato: \(error.localizedDescription)"])
    }
}

extension MultipeerPlugin: MCNearbyServiceBrowserDelegate {
    public func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        queue.async { self.known[self.key(peerID)] = peerID }
        emit("peerFound", ["peerId": key(peerID), "displayName": peerID.displayName])
    }

    public func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        emit("peerLost", ["peerId": key(peerID)])
    }

    public func browser(_ browser: MCNearbyServiceBrowser, didNotStartBrowsingForPeers error: Error) {
        emit("error", ["message": "ricerca non avviata: \(error.localizedDescription)"])
    }
}
