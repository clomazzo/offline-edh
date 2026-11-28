// Verifica che lo sblocco non rompa il flusso quando la porta è chiusa / IP irraggiungibile
import { chromium } from "playwright-core";
import { build } from "esbuild";
const r = await build({ stdin: { contents: `import {createQrWebRtcTransport as c, unlockInterfacesToward as u} from "./src/transport/qrWebRtcTransport"; window.mk=c; window.unlock=u;`, resolveDir: ".", loader: "ts" }, bundle: true, write: false, format: "iife" });
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const p = await (await b.newContext()).newPage();
p.on("console", m => console.log(m.text()));
await p.goto("about:blank"); await p.addScriptTag({ content: r.outputFiles[0].text });
await p.evaluate(async () => {
  const host = mk({ log: m => console.log("[host] " + m) }); await host.start("hostaaa");
  const guest = mk({ log: m => console.log("[guest] " + m) }); await guest.start("guestbb");
  const t0 = performance.now(); await unlock(["172.20.10.2", "8.8.8.8"], m => console.log("[probe] " + m)); console.log("probe ms " + Math.round(performance.now() - t0));
  const { code } = await host.createInvite();
  // finge che l'host abbia un candidato su 172.20.10.2
  const ans = await guest.acceptInvite(code);
  console.log("risposta generata: " + ans.length);
});
await b.close();
