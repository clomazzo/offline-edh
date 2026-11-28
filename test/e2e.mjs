// Due "dispositivi" (contesti browser separati), rete disattivata dopo il caricamento.
// Lo scambio avviene fotografando i QR (screenshot -> input "Scatta foto"), come su iPad.
import { chromium } from "playwright-core";
import { resolve } from "node:path";

const url = "file://" + resolve("dist/test-connessione-offline.html");
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", ...(process.env.NOMDNS ? ["--disable-features=WebRtcHideLocalIpsWithMdns"] : [])] });
const mk = async (name) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("console", (m) => console.log(`[${name}]`, m.text()));
  page.on("pageerror", (e) => console.log(`[${name}] PAGEERROR`, e.message));
  await page.goto(url);
  if (!process.env.ONLINE) await ctx.setOffline(true);
  return page;
};
const host = await mk("host");
const guest = await mk("guest");

const shot = async (page, sel, path) => {
  await page.locator(sel + " svg").waitFor({ timeout: 10000 });
  await page.locator(sel + " svg").screenshot({ path });
  return path;
};

await host.click("#btn-host");
const offerPng = await shot(host, "#host-qr", "/tmp/offer.png");
console.log("QR offerta:", await host.locator("#host-qr .muted").textContent());

await guest.click("#btn-guest");
await guest.locator("#guest-scan input[type=file]").setInputFiles(offerPng);
const answerPng = await shot(guest, "#guest-qr", "/tmp/answer.png");
console.log("QR risposta:", await guest.locator("#guest-qr .muted").textContent());

await host.click("#host-scan-btn");
await host.locator("#host-scan input[type=file]").setInputFiles(answerPng);

await host.locator("#screen-game").waitFor({ state: "visible", timeout: 10000 });
await guest.locator("#screen-game").waitFor({ state: "visible", timeout: 10000 });
console.log("ENTRAMBI CONNESSI");

await guest.fill("#chat-input", "ciao dal guest");
await guest.click("#chat-form button");
await host.locator("#chat", { hasText: "ciao dal guest" }).waitFor({ timeout: 5000 });
console.log("chat OK");

await host.click("#btn-ping");
await host.waitForFunction(() => document.getElementById("rtt").textContent !== "—");
console.log("RTT:", await host.textContent("#rtt"));

await host.click("#btn-big");
await host.locator("#log", { hasText: "integrità OK" }).waitFor({ timeout: 10000 });
console.log("300 KB a pezzi: OK");

await host.click("#btn-diag");
await host.waitForTimeout(300);
console.log(await host.textContent("#diag"));
await host.screenshot({ path: "/tmp/host-game.png", fullPage: true });
await browser.close();
