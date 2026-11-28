// Codifica compatta dei messaggi di signaling (offerta/risposta WebRTC)
// in una stringa corta adatta a un QR code: JSON -> deflate-raw -> base64url.

export type SignalKind = "offer" | "answer";

export interface SignalPayload {
  v: 1;
  kind: SignalKind;
  /** id del peer che ha generato il codice */
  peerId: string;
  /** identifica l'invito, per abbinare la risposta all'offerta giusta */
  inviteId: string;
  sdp: string;
}

const PREFIX = "EDH1.";

const toBase64Url = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (s: string) => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const pipe = async (data: Uint8Array, stream: CompressionStream | DecompressionStream) => {
  const res = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
};

/** Rimuove dall'SDP le righe inutili per una connessione DataChannel-only in LAN. */
export const slimSdp = (sdp: string) =>
  sdp
    .split("\r\n")
    .filter(
      (l) =>
        l &&
        !l.startsWith("a=extmap") &&
        !l.startsWith("a=msid-semantic") &&
        // i candidati TCP non servono in LAN e allungano il QR
        !(l.startsWith("a=candidate") && / tcp /i.test(l))
    )
    .join("\r\n") + "\r\n";

export const encodeSignal = async (p: SignalPayload): Promise<string> => {
  const json = new TextEncoder().encode(JSON.stringify(p));
  const packed = await pipe(json, new CompressionStream("deflate-raw"));
  return PREFIX + toBase64Url(packed);
};

export const decodeSignal = async (code: string): Promise<SignalPayload> => {
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX)) throw new Error("Codice non valido (prefisso)");
  const packed = fromBase64Url(trimmed.slice(PREFIX.length));
  const json = await pipe(packed, new DecompressionStream("deflate-raw"));
  const p = JSON.parse(new TextDecoder().decode(json)) as SignalPayload;
  if (p.v !== 1 || (p.kind !== "offer" && p.kind !== "answer") || !p.sdp || !p.peerId) {
    throw new Error("Codice non valido (contenuto)");
  }
  return p;
};
