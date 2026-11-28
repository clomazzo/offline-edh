# offline-edh — prototipo transport WebRTC + QR

- `src/transport/qrWebRtcTransport.ts` — implementa `SyncTransport` di @vescofire/peersync, senza server (no STUN/TURN, no signaling). Offerta/risposta via QR. Messaggi > 16 KB spezzati automaticamente.
- `src/transport/signalCodec.ts` — SDP → JSON → deflate-raw → base64url (~600 caratteri, QR versione ~16).
- `src/test-page/` — pagina di test (Ospita / Unisciti, camera o foto del QR, chat, ping, invio 300 KB, diagnostica ICE).

Build: `npm i && node build.mjs` → `docs/` (PWA per GitHub Pages: index.html autosufficiente + service worker + manifest).
GitHub Pages: Settings → Pages → Deploy from a branch → `main` / `docs`.
Test offline PWA: `node test/pwa.mjs`
Test e2e (Chrome): `NOMDNS=1 ONLINE=1 node test/e2e.mjs`

Integrazione in Maginet: in `src/sync/react/peerStore.ts` sostituire `createPeerJsTransport(...)` con `createQrWebRtcTransport(...)` e aggiungere in SetupScreen il flusso invito/risposta.


## App nativa iOS (Multipeer Connectivity) — funziona anche in aereo

👉 **Installazione gratuita su tutti i dispositivi (Xcode o SideStore): vedi [INSTALLAZIONE.md](INSTALLAZIONE.md).**
Per creare il file `.ipa` da dare agli altri: `./scripts/build-ipa.sh` (su Mac).

Cartelle: `ios/` (progetto Xcode generato da Capacitor 8), plugin Swift in `ios/App/App/MultipeerPlugin.swift`,
transport JS in `src/transport/multipeerTransport.ts`, pagina di test in `src/native-page/` → `native-dist/`.

Sul Mac (serve Xcode, Apple ID gratuito va bene):

```bash
git pull
npm install
node build.mjs          # rigenera docs/ e native-dist/
npx cap sync ios        # copia native-dist/ nel progetto iOS
npx cap open ios        # apre Xcode
```

In Xcode: target **App** → *Signing & Capabilities* → Team = il tuo Apple ID (Personal Team),
se serve cambia il Bundle Identifier in qualcosa di unico. Collega l'iPad/iPhone, sceglilo in alto e premi ▶︎.
Sul dispositivo, la prima volta: Impostazioni → Generali → VPN e gestione dispositivi → autorizza lo sviluppatore.
Alla prima apertura iOS chiede il permesso "Rete locale": va concesso.
