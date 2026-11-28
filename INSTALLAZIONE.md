# Installare l'app EDH Offline (gratis, senza Apple Developer Program)

Ci sono due versioni:

| | Web app (PWA) | App nativa iOS |
|---|---|---|
| Collegamento | WebRTC: stesso Wi‑Fi o hotspot di uno dei giocatori | Multipeer: Wi‑Fi peer‑to‑peer, **anche in aereo** |
| Installazione | Safari → Condividi → Aggiungi alla schermata Home | Xcode o SideStore (sotto) |
| Costo | gratis | gratis (Apple ID normale) |

Web app: https://clomazzo.github.io/offline-edh/

---

## Limiti dell'Apple ID gratuito (valgono per entrambi i metodi sotto)

- L'app **scade dopo 7 giorni** e va rinnovata (reinstallata o "refresh"). I dati restano se non la cancelli.
- Massimo **3 app installate così** per dispositivo.
- Sul dispositivo serve la **Modalità sviluppatore**: Impostazioni → Privacy e sicurezza → Modalità sviluppatore → attiva (il dispositivo si riavvia).
- Alla prima apertura: Impostazioni → Generali → VPN e gestione dispositivi → autorizza lo sviluppatore (il tuo Apple ID).
- Alla prima apertura dell'app concedi il permesso **"Rete locale"**, altrimenti i dispositivi non si trovano.

---

## Metodo A — Dispositivi che puoi collegare al tuo Mac (Xcode)

Il più semplice per i tuoi dispositivi.

```bash
git clone https://github.com/clomazzo/offline-edh && cd offline-edh
npm install
node build.mjs
npx cap sync ios
npx cap open ios
```

In Xcode: target **App** → *Signing & Capabilities* → **Team** = il tuo Apple ID (Personal Team).
Se il Bundle Identifier è rifiutato, rendilo unico (es. `io.github.clomazzo.edhoffline.cri`).
Collega il dispositivo via cavo, selezionalo in alto, premi ▶︎. Ripeti per ogni dispositivo.

**Rinnovo ogni 7 giorni:** ricollega il dispositivo e premi di nuovo ▶︎ (oppure usa il metodo B).

---

## Metodo B — Dispositivi di altre persone, senza il tuo Mac (SideStore)

Chi installa usa **il proprio** Apple ID gratuito. SideStore firma l'app sul dispositivo e la
rinnova da solo in background prima dei 7 giorni, senza computer.

### 1. Tu: crea il file `.ipa` (sul Mac)

```bash
./scripts/build-ipa.sh
```

Produce `EDH-Offline.ipa` nella cartella del progetto. Mandalo all'altra persona: AirDrop,
un cloud, oppure caricalo come allegato di una *Release* su GitHub.

### 2. L'altra persona: installa SideStore (una volta sola, serve un computer)

Segui la guida ufficiale: https://docs.sidestore.io (sezione *Installation*).
In breve: si installa **LocalDevVPN** dall'App Store, poi da un computer (Mac, Windows o Linux)
si usa **iloader** per installare SideStore sul dispositivo. Dopo, il computer non serve più.

### 3. L'altra persona: installa EDH Offline

1. Salva `EDH-Offline.ipa` nell'app File.
2. Attiva LocalDevVPN.
3. Apri SideStore → scheda **My Apps** → **+** → scegli `EDH-Offline.ipa` → accedi con il proprio Apple ID.
4. Attiva la Modalità sviluppatore se richiesto (vedi limiti sopra).

### Rinnovo

SideStore rinnova l'app in background (con LocalDevVPN attivo). **Prima di un viaggio** apri
SideStore → My Apps e controlla che manchino parecchi giorni alla scadenza; se serve tocca *Refresh*.

### Aggiornare l'app a una nuova versione

Tu rigeneri l'`.ipa` con `./scripts/build-ipa.sh` e lo rimandi; l'altra persona lo reinstalla da
SideStore sopra quello vecchio (i dati restano).

---

## Prova in aereo

1. Modalità aereo **attiva**, poi **riaccendi il Wi‑Fi** (senza collegarti a reti). Bluetooth indifferente.
2. Apri l'app su entrambi, scrivi un nome, tocca **Avvia**.
3. In "Giocatori vicini" l'altro passa a "collegato ✓".
