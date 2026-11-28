# offline-edh — prototipo transport WebRTC + QR

- `src/transport/qrWebRtcTransport.ts` — implementa `SyncTransport` di @vescofire/peersync, senza server (no STUN/TURN, no signaling). Offerta/risposta via QR. Messaggi > 16 KB spezzati automaticamente.
- `src/transport/signalCodec.ts` — SDP → JSON → deflate-raw → base64url (~600 caratteri, QR versione ~16).
- `src/test-page/` — pagina di test (Ospita / Unisciti, camera o foto del QR, chat, ping, invio 300 KB, diagnostica ICE).

Build: `npm i && node build.mjs` → `docs/` (PWA per GitHub Pages: index.html autosufficiente + service worker + manifest).
GitHub Pages: Settings → Pages → Deploy from a branch → `main` / `docs`.
Test offline PWA: `node test/pwa.mjs`
Test e2e (Chrome): `NOMDNS=1 ONLINE=1 node test/e2e.mjs`

Integrazione in Maginet: in `src/sync/react/peerStore.ts` sostituire `createPeerJsTransport(...)` con `createQrWebRtcTransport(...)` e aggiungere in SetupScreen il flusso invito/risposta.
