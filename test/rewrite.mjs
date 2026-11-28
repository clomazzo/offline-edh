import { build } from "esbuild";
const r = await build({ stdin: { contents: `export {rewriteForHotspotClient} from "./src/transport/qrWebRtcTransport";`, resolveDir: ".", loader: "ts" }, bundle: true, write: false, format: "esm" });
const { rewriteForHotspotClient: rw } = await import("data:text/javascript," + encodeURIComponent(r.outputFiles[0].text));
const sdp = ["v=0","a=candidate:1 1 udp 2122260223 10.125.233.226 62927 typ host generation 0","a=candidate:2 1 udp 2122194687 2a01:e11::1 53050 typ host generation 0","a=end-of-candidates",""].join("\r\n");
const a = rw(sdp, ["172.20.10.2"]); console.log("client hotspot:", a.changed, "\n" + a.sdp.split("\r\n").filter(l=>l.includes("candidate:")).join("\n"));
console.log("iPhone hotspot (non riscrive):", rw("a=candidate:1 1 udp 1 172.20.10.2 53356 typ host\r\n", ["10.125.233.226"]).changed);
console.log("stessa rete casa (non riscrive):", rw(sdp.replace("10.125.233.226","192.168.1.40"), ["192.168.1.109"]).changed);
console.log("entrambi su hotspot telefono (non riscrive):", rw(sdp.replace("10.125.233.226","172.20.10.3"), ["172.20.10.2"]).changed);
