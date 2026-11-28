import qrcode from "qrcode-generator";
import jsQR from "jsqr";
import { createQrWebRtcTransport } from "../transport/qrWebRtcTransport";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const logEl = $("log");
const log = (msg: string) => {
  const line = `${new Date().toLocaleTimeString()}  ${msg}`;
  logEl.textContent = line + "\n" + logEl.textContent;
  console.log(msg);
};

const transport = createQrWebRtcTransport({ log, onError: (e) => log("ERRORE: " + e.message) });
const myId = (sessionStorage.getItem("edh-peer") ?? Math.random().toString(36).slice(2, 10)).slice(0, 10);
sessionStorage.setItem("edh-peer", myId);
await transport.start(myId);
$("me").textContent = myId;

// ---------- schermate ----------
const screens = ["home", "host", "guest", "game"] as const;
type Screen = (typeof screens)[number];
const show = (s: Screen) => screens.forEach((id) => ($("screen-" + id).hidden = id !== s));

// ---------- QR ----------
const renderQr = (target: HTMLElement, text: string) => {
  const qr = qrcode(0, "L");
  qr.addData(text, "Byte");
  qr.make();
  target.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  const info = document.createElement("div");
  info.className = "muted";
  info.textContent = `${text.length} caratteri · QR versione ${(qr.getModuleCount() - 17) / 4}`;
  target.appendChild(info);
};

// ---------- scanner (camera live, foto, incolla) ----------
let stopScan: (() => void) | null = null;

// Camera condivisa. Su iOS Safari, finché la pagina sta usando la camera,
// WebRTC usa gli IP locali reali invece dei nomi mDNS ".local" (che su un
// hotspot spesso non si risolvono). Per questo la accendiamo PRIMA di
// generare invito/risposta e la teniamo accesa fino alla connessione.
let camStream: MediaStream | null = null;
const acquireCam = async () => {
  if (camStream?.getTracks().some((t) => t.readyState === "live")) return camStream;
  camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  camStream.getTracks().forEach((t) => (t.onended = () => { log("camera interrotta dal sistema"); updateCamStatus(); }));
  log("camera attiva");
  updateCamStatus();
  return camStream;
};
const releaseCam = () => {
  camStream?.getTracks().forEach((t) => t.stop());
  camStream = null;
  updateCamStatus();
};
const updateCamStatus = () => {
  const el = document.getElementById("cam-status");
  if (el) el.textContent = camStream?.getTracks().some((t) => t.readyState === "live") ? "accesa" : "spenta";
};

const decodeImageData = (img: ImageData) =>
  jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data ?? null;

const scanInto = (prefix: string, onCode: (code: string) => void) => {
  const box = $(prefix + "-scan");
  box.innerHTML = `
    <video playsinline muted class="cam"></video>
    <div class="row">
      <label class="btn secondary">📷 Scatta foto del QR<input type="file" accept="image/*" capture="environment" hidden></label>
    </div>
    <details><summary>Oppure incolla il codice</summary>
      <textarea rows="3" placeholder="EDH1...."></textarea>
      <button class="btn secondary">Usa codice incollato</button>
    </details>`;
  const video = box.querySelector("video")!;
  const file = box.querySelector("input")!;
  const ta = box.querySelector("textarea")!;
  const pasteBtn = box.querySelector("details button") as HTMLButtonElement;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  let raf = 0;
  let done = false;

  const finish = (code: string) => {
    if (done) return;
    done = true;
    cleanup();
    onCode(code.trim());
  };
  const cleanup = () => {
    cancelAnimationFrame(raf);
    // la camera NON si spegne qui: serve accesa durante la negoziazione
    video.srcObject = null;
    box.innerHTML = "";
    stopScan = null;
  };
  stopScan = cleanup;

  const tick = () => {
    if (done) return;
    if (video.readyState >= 2 && video.videoWidth) {
      const scale = Math.min(1, 720 / video.videoWidth);
      canvas.width = video.videoWidth * scale;
      canvas.height = video.videoHeight * scale;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const code = decodeImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (code) return finish(code);
    }
    raf = requestAnimationFrame(tick);
  };

  if ("mediaDevices" in navigator) {
    acquireCam()
      .then((s) => {
        video.srcObject = s;
        return video.play();
      })
      .then(() => {
        log("inquadra il QR");
        tick();
      })
      .catch((e) => {
        log("camera non disponibile (" + e.name + "): usa 'Scatta foto' o incolla");
        video.remove();
      });
  } else {
    log("getUserMedia non disponibile (serve HTTPS): usa 'Scatta foto' o incolla");
    video.remove();
  }

  file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    canvas.width = bmp.width * scale;
    canvas.height = bmp.height * scale;
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" })?.data;
    if (code) finish(code);
    else log("QR non trovato nella foto, riprova più vicino e dritto");
  };
  pasteBtn.onclick = () => ta.value.trim() && finish(ta.value);
};

const copyBtn = (id: string, getText: () => string) =>
  ($(id).onclick = async () => {
    try {
      await navigator.clipboard.writeText(getText());
      log("codice copiato");
    } catch {
      log("copia non permessa dal browser");
    }
  });

// ---------- HOST ----------
let hostCode = "";
$("btn-host").onclick = async () => {
  show("host");
  $("host-qr").textContent = "Preparo l'invito…";
  try {
    await acquireCam();
  } catch (e: any) {
    log("camera non concessa (" + e.name + "): la connessione potrebbe non riuscire");
  }
  try {
    const { code } = await transport.createInvite();
    hostCode = code;
    renderQr($("host-qr"), code);
  } catch (e: any) {
    log("ERRORE invito: " + e.message);
  }
};
copyBtn("host-copy", () => hostCode);
$("host-scan-btn").onclick = () =>
  scanInto("host", async (code) => {
    try {
      const { needsNewInvite } = await transport.completeInvite(code);
      if (needsNewInvite) {
        log("🔁 Rete dell'hotspot sbloccata: genero un NUOVO invito. Sull'altro iPad: Indietro → Unisciti e scansiona di nuovo.");
        $("btn-host").click();
        return;
      }
      log("risposta accettata, connessione in corso…");
    } catch (e: any) {
      log("ERRORE: " + e.message);
    }
  });
$("host-camfirst").onclick = () => $("btn-host").click();

// ---------- GUEST ----------
let guestCode = "";
$("btn-guest").onclick = () => {
  show("guest");
  $("guest-qr").innerHTML = "";
  scanInto("guest", async (code) => {
    $("guest-qr").textContent = "Preparo la risposta…";
    try {
      guestCode = await transport.acceptInvite(code);
      renderQr($("guest-qr"), guestCode);
      $("guest-step2").hidden = false;
    } catch (e: any) {
      $("guest-qr").textContent = "";
      log("ERRORE: " + e.message);
    }
  });
};
copyBtn("guest-copy", () => guestCode);

document.querySelectorAll<HTMLButtonElement>(".back").forEach(
  (b) =>
    (b.onclick = () => {
      stopScan?.();
      releaseCam();
      show("home");
    })
);

// ---------- partita di prova ----------
const chat = $("chat");
const addChat = (who: string, text: string) => {
  const d = document.createElement("div");
  d.textContent = `${who}: ${text}`;
  chat.appendChild(d);
  chat.scrollTop = chat.scrollHeight;
};

transport.onConnectionOpen!((peer) => {
  stopScan?.();
  // NON spegnere la camera: quando la pagina smette di catturare, Safari può
  // riattivare il filtro sugli indirizzi ICE e la connessione cade dopo pochi secondi.
  updateCamStatus();
  show("game");
  $("peer").textContent = peer;
  log("CONNESSO a " + peer);
  refreshDiag();
});
transport.onConnectionClose!((peer) => {
  log("disconnesso da " + peer);
  $("peer").textContent = "—";
  refreshDiag();
});

let pingN = 0;
const pings = new Map<number, number>();
transport.onMessage((from, m) => {
  const p = m.payload as any;
  switch (m.type) {
    case "chat":
      addChat(from, p.text);
      break;
    case "ping":
      transport.send(from, { type: "pong", payload: p });
      break;
    case "pong": {
      const t0 = pings.get(p.n);
      if (t0 != null) $("rtt").textContent = `${(performance.now() - t0).toFixed(1)} ms`;
      break;
    }
    case "big":
      transport.send(from, { type: "big-ack", payload: { len: p.data.length, ok: p.data === makeBig(p.data.length) } });
      log(`ricevuto messaggio grande: ${(p.data.length / 1024).toFixed(0)} KB`);
      break;
    case "big-ack":
      log(`l'altro ha ricevuto ${(p.len / 1024).toFixed(0)} KB, integrità ${p.ok ? "OK" : "ERRATA"}`);
      break;
  }
});

const makeBig = (n: number) => {
  let s = "";
  const chunk = "Sol Ring;Arcane Signet;Command Tower;";
  while (s.length < n) s += chunk;
  return s.slice(0, n);
};

$("chat-form").onsubmit = (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("chat-input");
  if (!input.value) return;
  transport.broadcast({ type: "chat", payload: { text: input.value } });
  addChat("io", input.value);
  input.value = "";
};
$("btn-ping").onclick = () => {
  const n = ++pingN;
  pings.set(n, performance.now());
  transport.broadcast({ type: "ping", payload: { n } });
};
$("btn-big").onclick = () => {
  transport.broadcast({ type: "big", payload: { data: makeBig(300 * 1024) } });
  log("inviati 300 KB (simula uno snapshot del tavolo)");
};
$("btn-new").onclick = () => show("home");
$("btn-cam-off").onclick = () => {
  releaseCam();
  log("camera spenta a mano (test): se la connessione cade entro ~10 s, la causa è questa");
};

const refreshDiag = async () => {
  const d = await transport.diagnostics();
  $("diag").textContent = d.length
    ? d
        .map(
          (x) =>
            `peer ${x.peerId}\n ICE: ${x.iceState} · canale: ${x.channelState}\n` +
            ` coppia: ${x.selectedPair ?? "—"}\n` +
            ` candidati locali: host ${x.localCandidates.host}, mDNS ${x.localCandidates.mdns}\n` +
            ` candidati remoti: host ${x.remoteCandidates.host}, mDNS ${x.remoteCandidates.mdns}\n` +
            x.localCandidates.sample.map((s) => "  L " + s).join("\n")
        )
        .join("\n\n")
    : "nessuna connessione";
};
$("btn-diag").onclick = refreshDiag;
$("btn-copy-log").onclick = async () => {
  const header = `versione ${document.querySelector(".ver")?.textContent} · id ${myId} · ${navigator.userAgent}\n`;
  try {
    await navigator.clipboard.writeText(header + logEl.textContent);
    log("log copiato");
  } catch {
    log("copia non permessa: seleziona il testo a mano");
  }
};

$("env").textContent =
  `online: ${navigator.onLine ? "sì" : "no"} · contesto sicuro: ${isSecureContext ? "sì" : "no"} · ` +
  `camera API: ${"mediaDevices" in navigator ? "sì" : "no"} · ` +
  `CompressionStream: ${"CompressionStream" in window ? "sì" : "no"}`;

show("home");

// ---------- PWA ----------
const pwaEl = $("pwa");
const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
if ("serviceWorker" in navigator && isSecureContext) {
  // Quando una versione nuova del service worker prende il controllo,
  // ricarica una volta: così si vede subito l'ultima versione.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker
    .register("./sw.js", { updateViaCache: "none" })
    .then((reg) => {
      // controlla subito se c'è una versione nuova (e quando l'app torna in primo piano)
      reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
      return reg;
    })
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      pwaEl.textContent = standalone
        ? "App installata · disponibile offline ✓"
        : "Salvata per l'uso offline ✓ · Condividi → Aggiungi alla schermata Home";
    })
    .catch((e) => (pwaEl.textContent = "Service worker non registrato: " + e.message));
} else {
  pwaEl.textContent = "Modalità offline non disponibile qui (serve HTTPS)";
}
