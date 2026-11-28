// Transport WebRTC senza server: nessuno STUN/TURN, nessun signaling server.
// Offerta e risposta si scambiano a mano (QR code o copia/incolla).
// Funziona tra dispositivi sulla stessa rete locale (es. hotspot) anche senza internet.
//
// Implementa la stessa interfaccia SyncTransport di @vescofire/peersync,
// quindi in Maginet sostituisce createPeerJsTransport senza toccare il resto.

import { decodeSignal, encodeSignal, slimSdp } from "./signalCodec";

// --- Tipi compatibili con @vescofire/peersync (copiati per non dipendere dal pacchetto) ---
export type SyncPeerId = string;
export type SyncEnvelope = { type: string; payload?: unknown; [k: string]: unknown };

export interface SyncTransport {
  start(localPeerId?: SyncPeerId): Promise<void>;
  stop(): Promise<void>;
  connect(peerId: SyncPeerId): Promise<void>;
  disconnect(peerId?: SyncPeerId): Promise<void> | void;
  peers(): SyncPeerId[];
  localPeerId(): SyncPeerId | null;
  send(peerId: SyncPeerId, message: SyncEnvelope): void;
  broadcast(message: SyncEnvelope): void;
  onMessage(cb: (fromPeerId: SyncPeerId, message: SyncEnvelope) => void): () => void;
  onConnectionOpen?(cb: (peerId: SyncPeerId) => void): () => void;
  onConnectionClose?(cb: (peerId: SyncPeerId) => void): () => void;
}

export interface CandidateSummary {
  host: number;
  mdns: number;
  srflx: number;
  relay: number;
  sample: string[];
}

export interface ConnectionDiagnostics {
  peerId: string;
  iceState: RTCIceConnectionState;
  channelState: RTCDataChannelState | "none";
  localCandidates: CandidateSummary;
  remoteCandidates: CandidateSummary;
  selectedPair?: string;
}

export interface QrTransportOptions {
  /** Timeout raccolta candidati ICE (ms). In LAN di solito < 1s. */
  iceGatheringTimeoutMs?: number;
  onError?: (e: Error) => void;
  log?: (msg: string) => void;
}

export type QrWebRtcTransport = SyncTransport & {
  /** HOST: genera il codice d'invito (da mostrare come QR). */
  createInvite(): Promise<{ inviteId: string; code: string }>;
  /** GUEST: legge il codice d'invito e restituisce il codice di risposta (da mostrare come QR). */
  acceptInvite(offerCode: string): Promise<string>;
  /** HOST: legge il codice di risposta e completa la connessione. */
  /** Se ritorna needsNewInvite=true, l'interfaccia giusta è stata sbloccata: serve un nuovo invito. */
  completeInvite(answerCode: string): Promise<{ needsNewInvite: boolean }>;
  cancelInvite(inviteId: string): void;
  diagnostics(): Promise<ConnectionDiagnostics[]>;
};

// Messaggi grandi (snapshot del tavolo) vengono spezzati: Safari ha limiti bassi sul DataChannel.
const CHUNK_SIZE = 16 * 1024;

type Link = {
  peerId: string;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  open: boolean;
  inbox: Map<string, { parts: string[]; got: number }>;
};

const randomId = (len = 10) => {
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
};

const fmtCands = (s: CandidateSummary) =>
  `IP reali ${s.host}, mDNS ${s.mdns}${s.sample.length ? " [" + s.sample.map((x) => x.split(" ")[1]).join(", ") + "]" : ""}`;

const ipv4s = (sdp: string | undefined) =>
  (sdp ?? "")
    .split(/\r?\n/)
    .filter((l) => l.startsWith("a=candidate"))
    .map((l) => l.split(" ")[4])
    .filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));

/** Avviso se gli IPv4 locali e remoti non sembrano sulla stessa rete (/24). */
const sameNetworkWarning = (localSdp?: string, remoteSdp?: string) => {
  const l = ipv4s(localSdp), r = ipv4s(remoteSdp);
  if (!l.length || !r.length) return null;
  const net = (a: string) => a.split(".").slice(0, 3).join(".");
  if (l.some((a) => r.some((b) => net(a) === net(b)))) return null;
  return `⚠️ RETI DIVERSE: tu ${l.join(", ")} · l'altro ${r.join(", ")}. Collegate entrambi allo stesso Wi‑Fi/hotspot e spegnete i dati cellulare.`;
};

const summarizeCandidates = (sdp: string | undefined): CandidateSummary => {
  const s: CandidateSummary = { host: 0, mdns: 0, srflx: 0, relay: 0, sample: [] };
  if (!sdp) return s;
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith("a=candidate")) continue;
    const parts = line.split(" ");
    const addr = parts[4] ?? "";
    const type = parts[parts.indexOf("typ") + 1];
    if (type === "host") {
      if (addr.endsWith(".local")) s.mdns++;
      else s.host++;
    } else if (type === "srflx") s.srflx++;
    else if (type === "relay") s.relay++;
    if (s.sample.length < 4) s.sample.push(`${parts[2]?.toLowerCase()} ${addr}:${parts[5]} ${type}`);
  }
  return s;
};

// --- Sblocco dell'interfaccia hotspot su Safari ---------------------------------
// WebKit (LibWebRTCNetworkManager::networksChanged) passa a WebRTC solo:
//   1. l'interfaccia della rotta predefinita (sull'iPad che fa hotspot: la rete dati)
//   2. le interfacce "usate" dalla pagina: una connessione TCP WebRTC andata a buon
//      fine segnala la sua interfaccia (NetworkRTCTCPSocketCocoa -> SignalUsedInterface).
// L'interfaccia dell'hotspot (bridge, 172.20.10.1) non è mai la rotta predefinita,
// quindi la "sblocchiamo" aprendo una connessione TCP verso l'altro dispositivo:
// lo usiamo come finto server TURN su una porta TCP che gli iPad tengono aperta
// (62078, sincronizzazione Wi‑Fi). Il TURN fallisce, ma l'interfaccia resta abilitata
// per tutta la vita della pagina.
const PROBE_PORTS = [62078];

const isPrivateV4 = (ip: string) =>
  /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

const subnet24 = (ip: string) => ip.split(".").slice(0, 3).join(".");

export const unlockInterfacesToward = async (targets: string[], log: (m: string) => void, timeoutMs = 2000): Promise<boolean> => {
  const ips = Array.from(new Set(targets.filter(isPrivateV4)));
  if (!ips.length) return false;
  const wanted = new Set(ips.map(subnet24));
  let pc: RTCPeerConnection;
  try {
    pc = new RTCPeerConnection({
      iceServers: [
        {
          urls: ips.flatMap((ip) => PROBE_PORTS.map((p) => `turn:${ip}:${p}?transport=tcp`)),
          username: "probe",
          credential: "probe",
        },
      ],
    });
  } catch (e: any) {
    log("sblocco interfaccia non disponibile: " + e.message);
    return false;
  }
  const seen: string[] = [];
  const done = new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    pc.onicecandidate = (ev) => {
      const c = ev.candidate?.candidate;
      if (!c) return;
      const addr = c.split(" ")[4] ?? "";
      if (/^\d+\.\d+\.\d+\.\d+$/.test(addr)) {
        seen.push(addr);
        if (wanted.has(subnet24(addr))) {
          clearTimeout(t);
          resolve(true);
        }
      }
    };
  });
  pc.createDataChannel("probe");
  await pc.setLocalDescription(await pc.createOffer());
  const ok = await done;
  pc.close();
  log(
    ok
      ? `interfaccia verso ${ips.join(", ")} disponibile ✓`
      : `interfaccia verso ${ips.join(", ")} NON sbloccata (visti: ${Array.from(new Set(seen)).join(", ") || "nessuno"})`
  );
  return ok;
};

// --- Client di un hotspot iOS ---------------------------------------------------
// Il dispositivo che fa hotspot annuncia l'IP della rete dati (es. 10.x), non quello
// dell'hotspot. Se il client lo contatta lì, Safari sul lato hotspot sostituisce il
// canale UDP funzionante con uno che esce dalla rete dati e la connessione cade.
// Quindi, se siamo client di un hotspot iOS (172.20.10.0/28), riscriviamo gli IPv4
// dell'altro fuori dalla nostra rete in 172.20.10.1 (il gateway = chi fa hotspot),
// mantenendo la porta.
const IOS_HOTSPOT = /^172\.20\.10\.(\d+)$/;
const isIosHotspotClient = (ip: string) => {
  const m = IOS_HOTSPOT.exec(ip);
  return !!m && Number(m[1]) >= 2 && Number(m[1]) <= 14;
};

export const rewriteForHotspotClient = (remoteSdp: string, localIps: string[]) => {
  if (!localIps.some(isIosHotspotClient)) return { sdp: remoteSdp, changed: [] as string[] };
  const lines = remoteSdp.split(/\r?\n/);
  const remote4 = lines
    .filter((l) => l.startsWith("a=candidate"))
    .map((l) => l.split(" ")[4])
    .filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
  if (remote4.some((a) => IOS_HOTSPOT.test(a))) return { sdp: remoteSdp, changed: [] as string[] };
  const changed: string[] = [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    if (l.startsWith("a=candidate")) {
      const parts = l.split(" ");
      if (/^\d+\.\d+\.\d+\.\d+$/.test(parts[4] ?? "")) {
        const key = `${parts[2]} ${parts[5]}`;
        changed.push(`${parts[4]}:${parts[5]}`);
        if (seen.has(key)) continue; // stesso protocollo+porta già riscritto
        seen.add(key);
        parts[4] = "172.20.10.1";
        out.push(parts.join(" "));
        continue;
      }
    }
    out.push(l);
  }
  return { sdp: out.join("\r\n"), changed };
};

/** IPv4 locali visibili a WebRTC in questo momento (gathering rapido senza server). */
const localIPv4s = async (timeoutMs = 1500): Promise<string[]> => {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const ips = new Set<string>();
  pc.createDataChannel("ip");
  const done = new Promise<void>((resolve) => {
    const t = setTimeout(resolve, timeoutMs);
    pc.onicecandidate = (ev) => {
      if (!ev.candidate) {
        clearTimeout(t);
        return resolve();
      }
      const a = ev.candidate.candidate.split(" ")[4] ?? "";
      if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) ips.add(a);
    };
  });
  await pc.setLocalDescription(await pc.createOffer());
  await done;
  pc.close();
  return Array.from(ips);
};

export const createQrWebRtcTransport = (opts: QrTransportOptions = {}): QrWebRtcTransport => {
  const gatherTimeout = opts.iceGatheringTimeoutMs ?? 4000;
  const log = opts.log ?? (() => {});
  const reportError = (e: unknown) => opts.onError?.(e instanceof Error ? e : new Error(String(e)));

  let localId: string | null = null;
  const links = new Map<string, Link>(); // peerId -> link (connessioni stabilite o in corso)
  const pendingInvites = new Map<string, RTCPeerConnection>(); // inviteId -> pc host in attesa
  const msgCbs = new Set<(from: string, m: SyncEnvelope) => void>();
  const openCbs = new Set<(peerId: string) => void>();
  const closeCbs = new Set<(peerId: string) => void>();

  const newPc = () => new RTCPeerConnection({ iceServers: [] });

  const waitForIce = (pc: RTCPeerConnection) =>
    new Promise<void>((resolve) => {
      if (pc.iceGatheringState === "complete") return resolve();
      const t = setTimeout(done, gatherTimeout);
      function done() {
        clearTimeout(t);
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      }
      function check() {
        if (pc.iceGatheringState === "complete") done();
      }
      pc.addEventListener("icegatheringstatechange", check);
    });

  const closeLink = (peerId: string) => {
    const link = links.get(peerId);
    if (!link) return;
    links.delete(peerId);
    try {
      link.channel?.close();
      link.pc.close();
    } catch {
      /* ignore */
    }
    if (link.open) closeCbs.forEach((cb) => cb(peerId));
    log(`connessione chiusa con ${peerId}`);
  };

  const handleFrame = (link: Link, raw: string) => {
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    if (data && data.__chunk) {
      const { id, i, n, d } = data.__chunk as { id: string; i: number; n: number; d: string };
      let entry = link.inbox.get(id);
      if (!entry) link.inbox.set(id, (entry = { parts: new Array(n), got: 0 }));
      if (entry.parts[i] === undefined) {
        entry.parts[i] = d;
        entry.got++;
      }
      if (entry.got === n) {
        link.inbox.delete(id);
        handleFrame(link, entry.parts.join(""));
      }
      return;
    }
    msgCbs.forEach((cb) => cb(link.peerId, data as SyncEnvelope));
  };

  const wireChannel = (link: Link, ch: RTCDataChannel) => {
    link.channel = ch;
    ch.onopen = () => {
      link.open = true;
      log(`canale aperto con ${link.peerId}`);
      openCbs.forEach((cb) => cb(link.peerId));
    };
    ch.onclose = () => closeLink(link.peerId);
    ch.onerror = (e) => reportError((e as any).error ?? new Error("Errore DataChannel"));
    ch.onmessage = (ev) => handleFrame(link, typeof ev.data === "string" ? ev.data : "");
  };

  // Telemetria ICE: coppia di candidati in uso e traffico, ogni 2 s finché la connessione vive.
  const pairSnapshot = async (pc: RTCPeerConnection) => {
    const stats = await pc.getStats();
    const byId = new Map<string, any>();
    stats.forEach((r: any) => byId.set(r.id, r));
    let transport: any;
    stats.forEach((r: any) => r.type === "transport" && (transport = r));
    let pair: any = transport?.selectedCandidatePairId ? byId.get(transport.selectedCandidatePairId) : undefined;
    if (!pair) stats.forEach((r: any) => { if (r.type === "candidate-pair" && (r.nominated || r.selected) && !pair) pair = r; });
    const pairs: any[] = [];
    stats.forEach((r: any) => r.type === "candidate-pair" && pairs.push(r));
    const fmt = (c: any) => (c ? `${c.address ?? c.ip}:${c.port} ${c.candidateType}` : "?");
    return {
      selected: pair
        ? `${fmt(byId.get(pair.localCandidateId))} ⇄ ${fmt(byId.get(pair.remoteCandidateId))} [${pair.state}${pair.nominated ? ", nominata" : ""}]`
        : "nessuna",
      sent: pair?.bytesSent ?? 0,
      recv: pair?.bytesReceived ?? 0,
      reqSent: pair?.requestsSent ?? 0,
      respRecv: pair?.responsesReceived ?? 0,
      reqRecv: pair?.requestsReceived ?? 0,
      respSent: pair?.responsesSent ?? 0,
      allPairs: pairs
        .map((p) => `${fmt(byId.get(p.localCandidateId))}⇄${fmt(byId.get(p.remoteCandidateId))} ${p.state} req↑${p.requestsSent ?? 0} resp↓${p.responsesReceived ?? 0} req↓${p.requestsReceived ?? 0} resp↑${p.responsesSent ?? 0}`)
        .join(" | "),
      role: transport?.iceRole ?? "?",
    };
  };

  const watchPc = (link: Link) => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let last = { sent: 0, recv: 0, reqSent: 0, respRecv: 0, reqRecv: 0, respSent: 0 };
    const tickStats = async () => {
      try {
        const s = await pairSnapshot(link.pc);
        log(
          `  📊 ${link.pc.iceConnectionState} · ${s.selected} · dati ↑${s.sent - last.sent}B ↓${s.recv - last.recv}B · ` +
            `STUN: richieste↑${s.reqSent - last.reqSent} risposte↓${s.respRecv - last.respRecv} richieste↓${s.reqRecv - last.reqRecv} risposte↑${s.respSent - last.respSent}`
        );
        last = s;
      } catch {
        /* getStats non disponibile */
      }
    };
    const stopTimer = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    link.pc.oniceconnectionstatechange = async () => {
      const s = link.pc.iceConnectionState;
      log(`ICE ${link.peerId}: ${s}`);
      if (s === "connected" && !timer) {
        try {
          const snap = await pairSnapshot(link.pc);
          log(`  ruolo ICE: ${snap.role} · coppia: ${snap.selected}`);
        } catch {
          /* ignore */
        }
        timer = setInterval(tickStats, 2000);
      }
      if (s === "disconnected" || s === "failed") {
        try {
          const snap = await pairSnapshot(link.pc);
          log(`  tutte le coppie: ${snap.allPairs || "nessuna"}`);
        } catch {
          /* ignore */
        }
      }
      if (s === "failed") {
        log(`  locali: ${fmtCands(summarizeCandidates(link.pc.localDescription?.sdp))}`);
        log(`  remoti: ${fmtCands(summarizeCandidates(link.pc.remoteDescription?.sdp))}`);
      }
      if (s === "failed" || s === "closed") {
        stopTimer();
        closeLink(link.peerId);
      }
    };
    link.pc.addEventListener("connectionstatechange", () => {
      if (link.pc.connectionState === "closed") stopTimer();
    });
  };


  const sendRaw = (link: Link, message: SyncEnvelope) => {
    if (!link.open || !link.channel || link.channel.readyState !== "open") return;
    const text = JSON.stringify(message);
    if (text.length <= CHUNK_SIZE) {
      link.channel.send(text);
      return;
    }
    const id = randomId(8);
    const n = Math.ceil(text.length / CHUNK_SIZE);
    for (let i = 0; i < n; i++) {
      link.channel.send(
        JSON.stringify({ __chunk: { id, i, n, d: text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) } })
      );
    }
  };

  const requireStarted = () => {
    if (!localId) throw new Error("Transport non avviato: chiama start()");
    return localId;
  };

  return {
    async start(id) {
      localId = id ?? localId ?? randomId();
    },

    async stop() {
      Array.from(links.keys()).forEach(closeLink);
      pendingInvites.forEach((pc) => pc.close());
      pendingInvites.clear();
    },

    // Con il signaling manuale non si può "chiamare" un peer per id:
    // la connessione nasce solo da invito + risposta.
    async connect(peerId) {
      if (links.get(peerId)?.open) return;
      log(`connect(${peerId}) ignorato: serve lo scambio QR`);
    },

    disconnect(peerId) {
      if (peerId) closeLink(peerId);
      else Array.from(links.keys()).forEach(closeLink);
    },

    peers: () => Array.from(links.values()).filter((l) => l.open).map((l) => l.peerId),
    localPeerId: () => localId,

    send(peerId, message) {
      const link = links.get(peerId);
      if (link) sendRaw(link, message);
    },

    broadcast(message) {
      links.forEach((l) => sendRaw(l, message));
    },

    onMessage(cb) {
      msgCbs.add(cb);
      return () => msgCbs.delete(cb);
    },
    onConnectionOpen(cb) {
      openCbs.add(cb);
      return () => openCbs.delete(cb);
    },
    onConnectionClose(cb) {
      closeCbs.add(cb);
      return () => closeCbs.delete(cb);
    },

    async createInvite() {
      const me = requireStarted();
      const inviteId = randomId(6);
      const pc = newPc();
      // il canale va creato prima dell'offerta, così l'SDP include la sezione data
      const ch = pc.createDataChannel("sync", { ordered: true });
      (pc as any).__channel = ch;
      await pc.setLocalDescription(await pc.createOffer());
      await waitForIce(pc);
      pendingInvites.set(inviteId, pc);
      const code = await encodeSignal({
        v: 1,
        kind: "offer",
        peerId: me,
        inviteId,
        sdp: slimSdp(pc.localDescription!.sdp),
      });
      log(`invito ${inviteId} creato (${code.length} caratteri) · ${fmtCands(summarizeCandidates(pc.localDescription!.sdp))}`);
      return { inviteId, code };
    },

    async acceptInvite(offerCode) {
      const me = requireStarted();
      const offer = await decodeSignal(offerCode);
      if (offer.kind !== "offer") throw new Error("Questo è un codice di risposta, non un invito");
      if (offer.peerId === me) throw new Error("Hai scansionato il tuo stesso invito");
      closeLink(offer.peerId);

      // Se l'altro è su una rete locale, assicuriamoci che Safari ci dia l'interfaccia giusta
      // (necessario quando QUESTO dispositivo è quello che fa da hotspot).
      await unlockInterfacesToward(ipv4s(offer.sdp), log).catch((e) =>
        log("sblocco interfaccia fallito: " + (e?.message ?? e))
      );

      let offerSdp = offer.sdp;
      const myIps = await localIPv4s().catch(() => [] as string[]);
      const rw = rewriteForHotspotClient(offerSdp, myIps);
      if (rw.changed.length) {
        offerSdp = rw.sdp;
        log(`📶 sei client di un hotspot iOS: contatto l'altro su 172.20.10.1 invece di ${rw.changed.join(", ")}`);
      }

      const pc = newPc();
      const link: Link = { peerId: offer.peerId, pc, channel: null, open: false, inbox: new Map() };
      links.set(offer.peerId, link);
      watchPc(link);
      pc.ondatachannel = (ev) => wireChannel(link, ev.channel);

      await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await waitForIce(pc);
      const code = await encodeSignal({
        v: 1,
        kind: "answer",
        peerId: me,
        inviteId: offer.inviteId,
        sdp: slimSdp(pc.localDescription!.sdp),
      });
      log(`invito ricevuto · host: ${fmtCands(summarizeCandidates(offer.sdp))}`);
      const warnG = sameNetworkWarning(pc.localDescription?.sdp, offer.sdp);
      if (warnG) log(warnG);
      log(`risposta per ${offer.peerId} pronta (${code.length} caratteri) · ${fmtCands(summarizeCandidates(pc.localDescription!.sdp))}`);
      return code;
    },

    async completeInvite(answerCode) {
      const answer = await decodeSignal(answerCode);
      if (answer.kind !== "answer") throw new Error("Questo è un invito, non una risposta");
      const pc = pendingInvites.get(answer.inviteId);
      if (!pc) throw new Error("Invito scaduto o già usato: generane uno nuovo");
      pendingInvites.delete(answer.inviteId);
      closeLink(answer.peerId);

      const link: Link = { peerId: answer.peerId, pc, channel: null, open: false, inbox: new Map() };
      links.set(answer.peerId, link);
      watchPc(link);
      wireChannel(link, (pc as any).__channel as RTCDataChannel);
      let answerSdp = answer.sdp;
      const rw = rewriteForHotspotClient(answerSdp, ipv4s(pc.localDescription?.sdp));
      if (rw.changed.length) {
        answerSdp = rw.sdp;
        log(`📶 sei client di un hotspot iOS: contatto l'altro su 172.20.10.1 invece di ${rw.changed.join(", ")}`);
      }
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      log(`risposta ricevuta · ospite: ${fmtCands(summarizeCandidates(answer.sdp))}`);
      const warnH = sameNetworkWarning(pc.localDescription?.sdp, answer.sdp);
      if (warnH && !rw.changed.length) {
        log(warnH);
        // Probabilmente questo dispositivo fa da hotspot: sblocca l'interfaccia verso l'ospite
        // e chiede un nuovo invito (che conterrà l'indirizzo dell'hotspot).
        const unlocked = await unlockInterfacesToward(ipv4s(answer.sdp), log).catch(() => false);
        if (unlocked) {
          closeLink(answer.peerId);
          return { needsNewInvite: true };
        }
      }
      return { needsNewInvite: false };
    },

    cancelInvite(inviteId) {
      pendingInvites.get(inviteId)?.close();
      pendingInvites.delete(inviteId);
    },

    async diagnostics() {
      const out: ConnectionDiagnostics[] = [];
      for (const link of links.values()) {
        let selectedPair: string | undefined;
        try {
          const stats = await link.pc.getStats();
          const byId = new Map<string, any>();
          stats.forEach((r: any) => byId.set(r.id, r));
          stats.forEach((r: any) => {
            if (r.type === "candidate-pair" && (r.nominated || r.selected) && r.state === "succeeded") {
              const l = byId.get(r.localCandidateId);
              const rm = byId.get(r.remoteCandidateId);
              const fmt = (c: any) => `${c?.address ?? c?.ip ?? "?"}:${c?.port ?? "?"} (${c?.candidateType})`;
              selectedPair = `${fmt(l)} ⇄ ${fmt(rm)}${r.currentRoundTripTime != null ? `, RTT ${Math.round(r.currentRoundTripTime * 1000)}ms` : ""}`;
            }
          });
        } catch {
          /* getStats non disponibile */
        }
        out.push({
          peerId: link.peerId,
          iceState: link.pc.iceConnectionState,
          channelState: link.channel?.readyState ?? "none",
          localCandidates: summarizeCandidates(link.pc.localDescription?.sdp),
          remoteCandidates: summarizeCandidates(link.pc.remoteDescription?.sdp),
          selectedPair,
        });
      }
      return out;
    },
  };
};
