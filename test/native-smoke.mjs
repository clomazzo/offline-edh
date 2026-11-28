// La pagina nativa deve caricarsi senza errori anche fuori dall'app (avvisa e basta)
import { chromium } from "playwright-core";
import { resolve } from "node:path";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const p = await (await b.newContext()).newPage();
p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await p.goto("file://" + resolve("native-dist/index.html"));
await p.fill("#name", "Test"); await p.click("#btn-start"); await p.waitForTimeout(500);
console.log((await p.textContent("#log")).trim().split("\n").slice(0, 3).join("\n"));
await b.close();
