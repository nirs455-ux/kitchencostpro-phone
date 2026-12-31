// ג'ימי, בדיקה ממוקדת: כנפיים בופאלו. רץ רק בשינוי בתיקייה buffalo.
import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "jimmy-out");
const BASE = "http://127.0.0.1:8799";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
const MODELS = ["gemini-3.6-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;

const server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, BASE).pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
    try {
        const body = await readFile(file);
        res.writeHead(200, { "content-type": `${TYPES[path.extname(file)] || "application/octet-stream"}; charset=utf-8` }).end(body);
    } catch { res.writeHead(404).end(); }
});

// כמו ב-jimmy/run.mjs: פניות האפליקציה לעוזר נענות מול Gemini, והמפתח לא נכנס לדפדפן
async function answerAgent(route) {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "X-Model" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const { fast, ...body } = route.request().postDataJSON();
    if (fast) body.generationConfig = { ...(body.generationConfig || {}), responseMimeType: "application/json" };
    let status = 503, text = "{}", model = "";
    for (let attempt = 0; attempt < 6; attempt++) {
        model = MODELS[Math.min(Math.floor(attempt / 2), MODELS.length - 1)];
        await sleep(3000);
        calls++;
        try {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
                method: "POST",
                headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(90000),
            });
            status = res.status;
            text = await res.text();
            if (res.ok) break;
            if (res.status === 429) await sleep(20000);
        } catch { status = 503; }
    }
    return route.fulfill({ status, headers: { ...cors, "content-type": "application/json", "X-Model": model }, body: text });
}

const say = (title, value) => console.log(`BUFFALO ${title}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

await mkdir(OUT, { recursive: true });
await new Promise((r) => server.listen(8799, "127.0.0.1", r));
const browser = await chromium.launch();
try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block", hasTouch: true });
    await context.route("**/*", (route) => {
        const url = route.request().url();
        if (url.startsWith(BASE)) return route.continue();
        if (url.startsWith("https://kcp-agent.")) return answerAgent(route);
        return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept().catch(() => {}));
    await page.goto(BASE);
    await page.waitForTimeout(2500);
    const run = (mod, fn, arg) => page.evaluate(async ([mod, fn, arg]) => { const m = await import(mod); return fn === "INVOICE" ? m.aiInvoice((await import("/jimmy/buffalo-test.js")).INVOICES[arg]) : fn.endsWith("_TEXT") ? (await import(mod)).readFile(m[fn]) : m[fn](arg); }, [mod, fn, arg]);
    const test = (fn, arg) => run("/jimmy/buffalo-test.js", fn, arg);
    const step = async (title, f) => { try { say(title, await f()); } catch (e) { say(title, `נכשל: ${e.message.split("\n")[0]}`); } await page.screenshot({ path: path.join(OUT, `${title}.png`), fullPage: true }); };

    await run("/jimmy/ai.js", "aiSetup");
    await step("invoice1", () => run("/jimmy/ai.js", "INVOICE", 0));
    await step("invoice2", () => run("/jimmy/ai.js", "INVOICE", 1));
    // א: קובץ קצר, כמו שכותבים מהר. נקרא ולא נשמר
    await step("short", () => test("SHORT_TEXT"));
    await page.reload();
    await page.waitForTimeout(2500);
    // ב: קובץ מלא עם הוראות הכנה
    await step("long", () => test("LONG_TEXT"));
    await step("imported", () => test("importBatch"));
    // משלימים קודם את מתכוני הבסיס, ואחר כך את המנות שמשתמשות בהם
    for (const [i, name] of ["תערובת קמח", "בלילת השרייה", "רוטב בופלו", "כנפיים בופאלו", "קלמארי מטוגן"].entries()) await step(`save${i + 1}`, async () => ({ name, ...(await test("openAndSave", name)) }));
    await step("final", () => test("recipeState"));
    await step("dishes", () => test("dishesAndPrep"));
    say("errors", [...new Set(errors)]);
    say("calls", String(calls));
    await writeFile(path.join(OUT, "buffalo-backup.json"), JSON.stringify(await page.evaluate(async () => (await import("/js/export.js")).exportAllData())));
} finally {
    await browser.close();
    server.close();
}
