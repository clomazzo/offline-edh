import { Capacitor } from "@capacitor/core";
import { createMultipeerTransport, prettyName, type MultipeerTransport } from "../transport/multipeerTransport";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const logEl = $("log");
const log = (msg: string) => {
  logEl.textContent = `${new Date().toLocaleTimeString()}  ${msg}\n` + logEl.textContent;
  console.log(msg);
};

const nameInput = $<HTMLInputElement>("name");
nameInput.value = localStorage.getItem("edh-name") ?? "";

if (!Capacitor.isNativePlatform()) {
  log("⚠️ Questa pagina funziona solo dentro l'app iOS (Capacitor). Nel browser usa la versione web.");
}

let transport: MultipeerTransport | null = null;

const renderPeers = () => {
  const ul = $("peers");
  const list = transport?.nearby() ?? [];
  if (!list.length) {
    ul.innerHTML = `<li class="muted">nessuno per ora</li>`;
    return;
  }
  ul.innerHTML = "";
  for (const { peerId, state } of list) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = prettyName(peerId);
    const st = document.createElement("span");
    st.className = "state" + (state === "connected" ? " connected" : "");
    st.textContent = { found: "trovato", connecting: "collegamento…", connected: "collegato ✓", notConnected: "non collegato", unknown: "?" }[state];
    const right = document.createElement("span");
    right.className = "row";
    right.style.margin = "0";
    right.appendChild(st);
    if (state === "found" || state === "notConnected") {
      const b = document.createElement("button");
      b.className = "btn small";
      b.textContent = "Collega";
      b.onclick = () => transport?.invite(peerId).catch((e) => log("invito fallito: " + e.message));
      right.appendChild(b);
    }
    li.append(label, right);
    ul.appendChild(li);
  }
};

const chat = $("chat");
const addChat = (who: string, text: string) => {
  const d = document.createElement("div");
  d.textContent = `${who}: ${text}`;
  chat.appendChild(d);
  chat.scrollTop = chat.scrollHeight;
};

const makeBig = (n: number) => {
  let s = "";
  while (s.length < n) s += "Sol Ring;Arcane Signet;Command Tower;";
  return s.slice(0, n);
};

let pingN = 0;
const pings = new Map<number, number>();

$("btn-start").onclick = async () => {
  const name = nameInput.value.trim() || "Giocatore";
  localStorage.setItem("edh-name", name);
  if (transport) await transport.stop().catch(() => {});
  transport = createMultipeerTransport({ displayName: name, autoConnect: true, log });
  transport.onNearbyChanged(renderPeers);
  transport.onConnectionOpen!((p) => log(`✅ COLLEGATO a ${prettyName(p)}`));
  transport.onConnectionClose!((p) => log(`❌ scollegato da ${prettyName(p)}`));
  transport.onMessage((from, m) => {
    const p = m.payload as any;
    switch (m.type) {
      case "chat":
        addChat(prettyName(from), p.text);
        break;
      case "ping":
        transport!.send(from, { type: "pong", payload: p });
        break;
      case "pong": {
        const t0 = pings.get(p.n);
        if (t0 != null) $("rtt").textContent = `${(performance.now() - t0).toFixed(1)} ms`;
        break;
      }
      case "big":
        log(`ricevuto messaggio grande: ${(p.data.length / 1024).toFixed(0)} KB`);
        transport!.send(from, { type: "big-ack", payload: { len: p.data.length, ok: p.data === makeBig(p.data.length) } });
        break;
      case "big-ack":
        log(`l'altro ha ricevuto ${(p.len / 1024).toFixed(0)} KB, integrità ${p.ok ? "OK" : "ERRATA"}`);
        break;
    }
  });
  try {
    await transport.start();
    $("me").textContent = "In ascolto. Lascia l'app aperta su entrambi i dispositivi.";
    $<HTMLButtonElement>("btn-start").textContent = "Riavvia";
  } catch (e: any) {
    log("ERRORE avvio: " + (e?.message ?? e));
  }
  renderPeers();
};

$("chat-form").onsubmit = (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("chat-input");
  if (!input.value || !transport) return;
  transport.broadcast({ type: "chat", payload: { text: input.value } });
  addChat("io", input.value);
  input.value = "";
};
$("btn-ping").onclick = () => {
  const n = ++pingN;
  pings.set(n, performance.now());
  transport?.broadcast({ type: "ping", payload: { n } });
};
$("btn-big").onclick = () => {
  transport?.broadcast({ type: "big", payload: { data: makeBig(300 * 1024) } });
  log("inviati 300 KB (simula uno snapshot del tavolo)");
};
$("btn-copy-log").onclick = async () => {
  const header = `versione ${document.querySelector(".ver")?.textContent} · ${navigator.userAgent}\n`;
  try {
    await navigator.clipboard.writeText(header + logEl.textContent);
    log("log copiato");
  } catch {
    log("copia non permessa: seleziona il testo a mano");
  }
};
