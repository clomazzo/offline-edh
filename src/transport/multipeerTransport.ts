// Transport per l'app nativa (Capacitor) basato su Multipeer Connectivity di Apple.
// Nessuna rete necessaria: i dispositivi si trovano e si collegano via Wi‑Fi peer‑to‑peer,
// anche in modalità aereo (con il Wi‑Fi acceso). Nessun QR.
// Implementa la stessa interfaccia SyncTransport del transport WebRTC.

import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { SyncEnvelope, SyncPeerId, SyncTransport } from "./qrWebRtcTransport";

type PeerState = "connecting" | "connected" | "notConnected" | "unknown";

interface MultipeerPlugin {
  start(o: { displayName: string; serviceType?: string }): Promise<{ peerId: string }>;
  stop(): Promise<void>;
  invite(o: { peerId: string }): Promise<void>;
  send(o: { data: string; peerId?: string }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(ev: "peerFound", cb: (e: { peerId: string; displayName: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "peerLost", cb: (e: { peerId: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "peerState", cb: (e: { peerId: string; displayName: string; state: PeerState }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "message", cb: (e: { peerId: string; data: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "error", cb: (e: { message: string }) => void): Promise<PluginListenerHandle>;
}

export const Multipeer = registerPlugin<MultipeerPlugin>("Multipeer");

export interface MultipeerTransportOptions {
  displayName: string;
  /** Se true, quando trova un peer lo invita automaticamente (solo uno dei due lo fa). */
  autoConnect?: boolean;
  log?: (m: string) => void;
}

export type MultipeerTransport = SyncTransport & {
  invite(peerId: string): Promise<void>;
  nearby(): { peerId: string; state: PeerState | "found" }[];
  onNearbyChanged(cb: () => void): () => void;
};

const CHUNK_SIZE = 64 * 1024;
const randomId = () => Math.random().toString(36).slice(2, 10);

/** Nome leggibile: il plugin aggiunge "#xxxxxx" per renderlo univoco. */
export const prettyName = (peerId: string) => peerId.replace(/#[0-9a-f]{6}$/, "");

export const createMultipeerTransport = (opts: MultipeerTransportOptions): MultipeerTransport => {
  const log = opts.log ?? (() => {});
  let me: string | null = null;
  const states = new Map<string, PeerState | "found">();
  const handles: PluginListenerHandle[] = [];
  const msgCbs = new Set<(from: string, m: SyncEnvelope) => void>();
  const openCbs = new Set<(p: string) => void>();
  const closeCbs = new Set<(p: string) => void>();
  const nearbyCbs = new Set<() => void>();
  const inbox = new Map<string, { parts: string[]; got: number }>();
  const changed = () => nearbyCbs.forEach((cb) => cb());

  const deliver = (from: string, raw: string) => {
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    if (data?.__chunk) {
      const { id, i, n, d } = data.__chunk;
      const key = from + "/" + id;
      let e = inbox.get(key);
      if (!e) inbox.set(key, (e = { parts: new Array(n), got: 0 }));
      if (e.parts[i] === undefined) {
        e.parts[i] = d;
        e.got++;
      }
      if (e.got === n) {
        inbox.delete(key);
        deliver(from, e.parts.join(""));
      }
      return;
    }
    msgCbs.forEach((cb) => cb(from, data));
  };

  const sendRaw = (message: SyncEnvelope, peerId?: string) => {
    const text = JSON.stringify(message);
    const frames: string[] = [];
    if (text.length <= CHUNK_SIZE) frames.push(text);
    else {
      const id = randomId();
      const n = Math.ceil(text.length / CHUNK_SIZE);
      for (let i = 0; i < n; i++)
        frames.push(JSON.stringify({ __chunk: { id, i, n, d: text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) } }));
    }
    // in sequenza: MCSession .reliable mantiene l'ordine
    frames
      .reduce((p, f) => p.then(() => Multipeer.send({ data: f, peerId })), Promise.resolve())
      .catch((e) => log("invio fallito: " + (e?.message ?? e)));
  };

  const connectedPeers = () => [...states].filter(([, s]) => s === "connected").map(([p]) => p);

  return {
    async start() {
      handles.push(
        await Multipeer.addListener("peerFound", ({ peerId }) => {
          if (states.get(peerId) !== "connected") states.set(peerId, "found");
          log(`trovato ${prettyName(peerId)}`);
          changed();
          // Per evitare inviti incrociati, invita solo chi ha l'id "minore".
          if (opts.autoConnect && me && me < peerId) {
            log(`invito ${prettyName(peerId)}…`);
            Multipeer.invite({ peerId }).catch((e) => log("invito fallito: " + (e?.message ?? e)));
          }
        }),
        await Multipeer.addListener("peerLost", ({ peerId }) => {
          if (states.get(peerId) !== "connected") states.delete(peerId);
          log(`non più visibile: ${prettyName(peerId)}`);
          changed();
        }),
        await Multipeer.addListener("peerState", ({ peerId, state }) => {
          const prev = states.get(peerId);
          states.set(peerId, state);
          log(`${prettyName(peerId)}: ${state}`);
          if (state === "connected" && prev !== "connected") openCbs.forEach((cb) => cb(peerId));
          if (state === "notConnected" && prev === "connected") closeCbs.forEach((cb) => cb(peerId));
          changed();
        }),
        await Multipeer.addListener("message", ({ peerId, data }) => deliver(peerId, data)),
        await Multipeer.addListener("error", ({ message }) => log("ERRORE: " + message))
      );
      const res = await Multipeer.start({ displayName: opts.displayName });
      me = res.peerId;
      log(`in ascolto come ${prettyName(me)} — cerco giocatori vicini…`);
    },
    async stop() {
      await Multipeer.stop();
      handles.splice(0).forEach((h) => h.remove());
      states.clear();
      changed();
    },
    async connect(peerId) {
      await Multipeer.invite({ peerId });
    },
    invite: (peerId) => Multipeer.invite({ peerId }),
    disconnect() {
      return Multipeer.disconnect();
    },
    peers: connectedPeers,
    localPeerId: () => me,
    send: (peerId, m) => sendRaw(m, peerId),
    broadcast: (m) => {
      if (connectedPeers().length) sendRaw(m);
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
    nearby: () => [...states].map(([peerId, state]) => ({ peerId, state })),
    onNearbyChanged(cb) {
      nearbyCbs.add(cb);
      return () => nearbyCbs.delete(cb);
    },
  };
};
