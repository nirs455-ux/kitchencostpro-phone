// ג'ימי טסטים. שני תפקידים:
//   node jimmy/run.mjs checks  - בודק חישובים מול תשובות ידועות, בלי AI
//   node jimmy/run.mjs chef    - שף חדש: Gemini רואה את המסך ומנסה לבצע משימות בלי הסבר
import http from "node:http";
import { readFile, writeFile, appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "jimmy-out");
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };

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

// עם מפתח: הפניות של האפליקציה לעוזר ה-AI נענות כאן מול Gemini. המפתח לא נכנס לדפדפן,
// והעוזר והמכסה של בעל האפליקציה לא נוגעים.
let appCalls = 0;
async function answerAgent(route) {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "X-Model" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const { fast, ...body } = route.request().postDataJSON();
    if (fast) body.generationConfig = { ...(body.generationConfig || {}), responseMimeType: "application/json" };
    let status = 503, text = "{}", model = "";
    for (let attempt = 0; attempt < 6; attempt++) {
        model = MODELS[Math.min(Math.floor(attempt / 2), MODELS.length - 1)];
        await sleep(3000);
        appCalls++;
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

async function openPhone({ ai = false } = {}) {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block", hasTouch: true });
    // ג'ימי לא נוגע בשום שירות חיצוני: לא בעוזר ה-AI של האפליקציה ולא במכסה שלו
    await context.route("**/*", (route) => {
        const url = route.request().url();
        if (url.startsWith(BASE)) return route.continue();
        if (ai && url.startsWith("https://kcp-agent.")) return answerAgent(route);
        return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept().catch(() => {}));
    await page.goto(BASE);
    await page.waitForTimeout(2500);
    return { browser, page, errors };
}

const report = async (text) => {
    await appendFile(path.join(OUT, "report.md"), text + "\n");
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text + "\n");
};

async function checks() {
    const { browser, page, errors } = await openPhone();
    const { results, backup } = await page.evaluate(async () => (await import("/jimmy/checks.js")).runChecks());
    await writeFile(path.join(OUT, "jimmy-backup.json"), JSON.stringify(backup));
    await page.evaluate(async () => {
        const { setSetting } = await import("/js/repo/settingsRepo.js");
        await setSetting("addons", ["stock", "orders", "prep", "scan", "producer", "pct", "est", "yield", "cloud"]);
    });
    const broken = [];
    for (const tab of ["home", "pantry", "processing", "inventory", "waste", "recipes", "dishes", "suppliers", "prep", "producer", "files", "settings"]) {
        const before = errors.length;
        await page.goto(`${BASE}/#${tab}`);
        await page.reload();
        await page.waitForTimeout(1500);
        await page.screenshot({ path: path.join(OUT, `screen-${tab}.png`), fullPage: true });
        const text = await page.locator("#view").innerText();
        if (errors.length > before || text.includes("שגיאה בטעינת הדף") || text.trim() === "טוען...") broken.push(tab);
    }
    await browser.close();
    const bad = results.filter((r) => !r.ok);
    await report(`## בדיקת תפעול מסעדה\n\n${results.length - bad.length} מתוך ${results.length} עברו.\n\n| נושא | עבר | מתוך |\n|---|---|---|`);
    for (const g of new Set(results.map((r) => r.group))) await report(`| ${g} | ${results.filter((r) => r.group === g && r.ok).length} | ${results.filter((r) => r.group === g).length} |`);
    await report(`\nמסכים שנפתחו: ${12 - broken.length} מתוך 12${broken.length ? `. תקולים: ${broken.join(", ")}` : ""}`);
    if (bad.length) await report(`\n| בדיקה | יצא | צפוי |\n|---|---|---|\n${bad.map((r) => `| ${r.name} | ${r.got} | ${r.want} |`).join("\n")}`);
    if (errors.length) await report(`\nשגיאות בדפדפן:\n${[...new Set(errors)].map((e) => `- ${e}`).join("\n")}`);
    await report(`\nידוע ועדיין לא נבדק כאן: ניכוי מע"מ בסריקת קבלה.`);
    if (bad.length || errors.length || broken.length) process.exitCode = 1;
}

// ---- שף חדש ----
const MODELS = ["gemini-3.6-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"];
const TASKS = [
    "להוסיף חומר גלם: פלפל חריף, 14 שקלים לקילו.",
    "ליצור מתכון בשם סלט בדיקה עם 500 גרם עגבניה.",
    "לפתוח את המנה פנה בולונז ולמצוא כמה היא עולה ומה הפודקוסט.",
    "לסמן במיז אן פלאס שהוכנו היום 2 קילו רוטב עגבניות.",
    "לרשום פחת: קילו עגבניה התקלקל ונזרק.",
    "לספור מלאי: יש עכשיו 3 קילו בצל יבש. לשמור את הספירה.",
    "למצוא את דוח המלאי של החודש הזה.",
    "למצוא איפה מזמינים סחורה מספק.",
];
const MAX_STEPS = 14;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;

async function gemini(parts) {
    let last = "";
    for (let attempt = 0; attempt < 6; attempt++) {
        const model = MODELS[Math.min(Math.floor(attempt / 2), MODELS.length - 1)];
        await sleep(6000); // קצב איטי, לא לחרוג מהמכסה
        calls++;
        try {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
                method: "POST",
                headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
                body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } }),
                signal: AbortSignal.timeout(60000),
            });
            if (res.ok) {
                const json = await res.json();
                return JSON.parse(json.candidates[0].content.parts.map((p) => p.text || "").join(""));
            }
            last = `${model}: ${res.status}`;
            if (res.status === 429) await sleep(30000);
        } catch (e) { last = `${model}: ${e.name}`; }
    }
    throw new Error(`Gemini לא ענה (${last})`);
}

// מה שאפשר ללחוץ או למלא כרגע, ממוספר
const listElements = (page) => page.evaluate(() => {
    document.querySelectorAll("[data-jimmy]").forEach((e) => e.removeAttribute("data-jimmy"));
    const out = [];
    const overlays = document.querySelectorAll(".modal-overlay, .picker, .pk-overlay"); // גם בוחר המרכיבים הוא חלון עליון
    const scope = overlays.length ? overlays[overlays.length - 1] : document.body;
    for (const el of scope.querySelectorAll("*")) {
        const tag = el.tagName.toLowerCase();
        const control = ["button", "a", "input", "select", "textarea", "summary"].includes(tag);
        const clickable = !control && (el.classList.contains("pk-row") || (getComputedStyle(el).cursor === "pointer" && getComputedStyle(el.parentElement).cursor !== "pointer"));
        if (!control && !clickable) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
        const n = out.length;
        el.setAttribute("data-jimmy", n);
        const label = (el.getAttribute("aria-label") || el.closest("label")?.textContent || el.closest(".field")?.querySelector("label")?.textContent || el.textContent || el.placeholder || "").replace(/\s+/g, " ").trim().slice(0, 70);
        const options = tag === "select" ? [...el.options].map((o) => o.textContent.trim()).slice(0, 90) : undefined;
        out.push({ id: n, type: el.type && tag === "input" ? `input ${el.type}` : tag, label, ...(el.value && tag !== "button" ? { value: String(el.value).slice(0, 40) } : {}), ...(el.placeholder ? { placeholder: el.placeholder } : {}), ...(options ? { options } : {}) });
        if (out.length >= 90) break;
    }
    return out;
});

async function act(page, a) {
    const el = page.locator(`[data-jimmy="${Number(a.id)}"]`);
    if (a.action === "click") await el.click({ timeout: 5000 });
    else if (a.action === "type") await el.fill(String(a.text ?? ""), { timeout: 5000 });
    else if (a.action === "select") await el.selectOption({ label: String(a.text ?? "") }, { timeout: 5000 });
    else if (a.action === "scroll") await page.mouse.wheel(0, 600);
    else if (a.action === "back") await page.goBack();
    await page.waitForTimeout(900);
}

async function scanning() {
    const { browser, page, errors } = await openPhone({ ai: true });
    const ai = (fn, arg) => page.evaluate(async ([fn, arg]) => (await import("/jimmy/ai.js"))[fn](arg), [fn, arg]);
    const out = { invoices: [], recipes: [], composite: null, written: [], failed: [] };
    const step = async (label, run) => { try { await run(); } catch (e) { out.failed.push(`${label}: ${e.message.split("\n")[0]}`); } };
    await ai("aiSetup");
    for (let i = 0; i < 8; i++) await step(`חשבונית ${i + 1}`, async () => out.invoices.push(await ai("aiInvoice", i)));
    for (let i = 0; i < 12; i++) await step(`מתכון ${i + 1}`, async () => out.recipes.push(await ai("aiRecipe", i)));
    await step("קינוח מורכב", async () => { out.composite = await ai("aiComposite"); });
    await step("שמות מהקבצים", async () => { out.written = await ai("aiWritten"); });
    // קובץ גיבוי של מסעדת הצילומים, כדי שאפשר יהיה לטעון אותו ולעבור על הנתונים בעיניים
    await writeFile(path.join(OUT, "jimmy-photos-backup.json"), JSON.stringify(await page.evaluate(async () => (await import("/js/export.js")).exportAllData())));
    for (const [name, url] of Object.entries(await ai("aiImages"))) await writeFile(path.join(OUT, `${name}.jpg`), Buffer.from(url.split(",")[1], "base64"));
    await browser.close();
    await writeFile(path.join(OUT, "ai.json"), JSON.stringify(out, null, 2));

    const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
    const links = out.recipes.flatMap((r) => r.links);
    const dishes = [...out.recipes.filter((r) => !r.part), ...(out.composite ? [out.composite] : [])];
    const fix = (n) => (n === null ? "-" : n.toFixed(2));
    let t = `## צילום עם בינה\n\n### חשבוניות: ${sum(out.invoices, (x) => x.ok)} מתוך ${sum(out.invoices, (x) => x.lines)} שורות נכונות\n\n| # | ספק | מצב הצילום | שורות נכונות | מה לא |\n|---|---|---|---|---|\n`;
    t += out.invoices.map((x) => `| ${x.n} | ${x.supplier} | ${x.look} | ${x.ok}/${x.lines} | ${x.problems.join("; ") || "-"} |`).join("\n");
    t += `\n\n### שיוך מרכיבים במתכונים: ${links.filter((l) => l.ok).length} מתוך ${links.length}\n\nלפי מילים ${links.filter((l) => l.ok && l.by.startsWith("מילים")).length}, לפי בינה ${links.filter((l) => l.ok && l.by === "בינה").length}.\n\n| כתוב | שויך ל | צפוי | מי |\n|---|---|---|---|\n`;
    t += links.filter((l) => !l.ok).map((l) => `| ${l.written} | ${l.got} | ${l.want} | ${l.by} |`).join("\n");
    const notes = out.recipes.filter((r) => r.problems.length).map((r) => `- ${r.name}: ${r.problems.join("; ")}`);
    if (notes.length) t += `\n\n${notes.join("\n")}`;
    t += `\n\n### מנות\n\n| מנה | עלות באפליקציה | צפוי | פודקוסט |\n|---|---|---|---|\n`;
    t += dishes.map((d) => `| ${d.name} | ${fix(d.cost)} | ${fix(d.want)} | ${d.cost === null ? "-" : `${(d.cost / (d.sell / 1.18) * 100).toFixed(1)}%`} |`).join("\n");
    t += `\n\n### 16 השמות מהקבצים שלך: ${out.written.filter((l) => l.ok).length} מתוך ${out.written.length}\n\n| כתוב | שויך ל | צפוי | מי |\n|---|---|---|---|\n`;
    t += out.written.filter((l) => !l.ok || l.by === "בינה").map((l) => `| ${l.written} | ${l.got} | ${l.want} | ${l.by} |`).join("\n");
    if (out.failed.length) t += `\n\nנכשל לגמרי:\n${out.failed.map((f) => `- ${f}`).join("\n")}`;
    if (errors.length) t += `\n\nשגיאות בדפדפן:\n${[...new Set(errors)].map((e) => `- ${e}`).join("\n")}`;
    await report(t + `\n\nקריאות ל-Gemini בצילום: ${appCalls}\n`);
}

// צילום לתוך מסעדה שכבר עובדת
async function live() {
    const { browser, page, errors } = await openPhone({ ai: true });
    await page.evaluate(async () => (await import("/jimmy/checks.js")).runChecks());
    const out = await page.evaluate(async () => (await import("/jimmy/ai.js")).aiLive());
    await writeFile(path.join(OUT, "jimmy-live-backup.json"), JSON.stringify(await page.evaluate(async () => (await import("/js/export.js")).exportAllData())));
    for (const [name, url] of Object.entries(await page.evaluate(async () => (await import("/jimmy/ai.js")).aiImages()))) await writeFile(path.join(OUT, `${name}.jpg`), Buffer.from(url.split(",")[1], "base64"));
    await browser.close();
    const lines = out.invoices.reduce((n, x) => n + x.lines, 0), ok = out.invoices.reduce((n, x) => n + x.ok, 0);
    let t = `## צילום לתוך מסעדה עובדת\n\nשורות בחשבוניות: ${ok} מתוך ${lines}. בדיקות עדכון: ${out.results.filter((r) => r.ok).length} מתוך ${out.results.length}.\n\n| בדיקה | יצא | צפוי | עבר |\n|---|---|---|---|\n`;
    t += out.results.map((r) => `| ${r.name} | ${r.got} | ${r.want} | ${r.ok ? "כן" : "**לא**"} |`).join("\n");
    const problems = out.invoices.flatMap((x) => x.problems.map((p) => `- חשבונית ${x.n}: ${p}`));
    if (problems.length) t += `\n\n${problems.join("\n")}`;
    if (errors.length) t += `\n\nשגיאות בדפדפן:\n${[...new Set(errors)].map((e) => `- ${e}`).join("\n")}`;
    await report(t + "\n");
}

async function chef() {
    const started = Date.now();
    if (!process.env.GEMINI_API_KEY) { await report("## שף חדש\n\nאין מפתח, התפקיד לא רץ."); return; }
    try { await scanning(); } catch (e) { await report(`## צילום עם בינה\n\nנעצר: ${e.message}`); }
    try { await live(); } catch (e) { await report(`## צילום לתוך מסעדה עובדת\n\nנעצר: ${e.message}`); }
    const { browser, page, errors } = await openPhone({ ai: process.argv[2] === "chef" });
    // השף מקבל מסעדה עובדת, עם אותם נתוני בדיקה
    await page.evaluate(async () => (await import("/jimmy/checks.js")).runChecks());
    await page.goto(`${BASE}/#home`);
    await page.reload();
    await page.waitForTimeout(2500);
    const log = [];
    for (let t = 0; t < TASKS.length; t++) {
        if (Date.now() - started > 19 * 60000) break; // הריצה מוגבלת ל-25 דקות
        const history = [];
        // כל משימה מתחילה ממסך הבית, בלי חלון פתוח מהמשימה הקודמת
        await page.goto(`${BASE}/#home`);
        await page.reload();
        await page.waitForTimeout(1500);
        let result = "לא הושלמה";
        try {
            for (let step = 0; step < MAX_STEPS; step++) {
                // אדם מחכה כשרשום שקוראים; בלי זה השף מוותר מיד
                await page.waitForTimeout(500);
                await page.waitForFunction(() => !/קורא את|נמצאו \d+ מתכונים|נקרא \d+ מתוך/.test(document.querySelector(".modal")?.textContent || ""), null, { timeout: 60000 }).catch(() => {});
                const elements = await listElements(page);
                const shot = await page.screenshot();
                const prompt = `את/ה שף ישראלי שפותח בפעם הראשונה אפליקציה לניהול מטבח, בטלפון, בלי הוראות.
המשימה: ${TASKS[t]}
מה עשית עד עכשיו: ${JSON.stringify(history)}
רכיבים על המסך: ${JSON.stringify(elements)}
לפי צילום המסך והרשימה, בחר/י צעד אחד. אם משהו לא ברור, כתוב/כתבי בשדה confusion מה בדיוק לא ברור, במשפט קצר בעברית. אם אין בלבול, השאר/י ריק.
להחזיר JSON בלבד: {"action":"click|type|select|scroll|back|done|give_up","id":0,"text":"","why":"","confusion":""}`;
                const a = await gemini([{ text: prompt }, { inline_data: { mime_type: "image/png", data: shot.toString("base64") } }]);
                const target = elements.find((e) => e.id === Number(a.id));
                const entry = { action: a.action, on: target?.label || "", text: a.text || "", confusion: a.confusion || "" };
                if (a.action === "done" || a.action === "give_up") {
                    history.push(entry);
                    result = a.action === "done" ? "לדעתו הושלמה" : `ויתר: ${a.why || ""}`;
                    break;
                }
                try { await act(page, a); } catch { entry.failed = true; }
                history.push(entry);
            }
        } catch (e) { result = e.message; }
        await page.screenshot({ path: path.join(OUT, `chef-task-${t + 1}.png`) });
        log.push({ task: TASKS[t], result, steps: history });
        if (result.startsWith("Gemini")) break;
    }
    await browser.close();
    await writeFile(path.join(OUT, "chef-log.json"), JSON.stringify(log, null, 2));

    let text = `## שף חדש\n\n| משימה | צעדים | תוצאה |\n|---|---|---|\n${log.map((l) => `| ${l.task} | ${l.steps.length} | ${l.result.replace(/\s+/g, " ")} |`).join("\n")}\n`;
    try {
        const sum = await gemini([{ text: `לפניך יומן של שף שניסה אפליקציית מטבח בפעם הראשונה: ${JSON.stringify(log)}\nכתוב/כתבי סיכום קצר בעברית פשוטה. רק מה שעולה מהיומן, בלי להמציא. JSON בלבד: {"clear":["מה היה ברור ומהיר"],"stuck":["איפה נתקע או התלבט, ועל איזה כפתור"],"suggest":["הצעה קצרה לתיקון"]}` }]);
        for (const [title, key] of [["ברור ומהיר", "clear"], ["נתקע או התלבט", "stuck"], ["הצעות", "suggest"]]) {
            text += `\n### ${title}\n${(sum[key] || []).map((x) => `- ${x}`).join("\n")}\n`;
        }
    } catch (e) { text += `\nהסיכום לא נוצר: ${e.message}\n`; }
    if (errors.length) text += `\nשגיאות בדפדפן:\n${[...new Set(errors)].map((e) => `- ${e}`).join("\n")}\n`;
    await report(text + `\nקריאות ל-Gemini: ${calls}`);
}

// זמני: הפעם שלב השף מריץ רק את בדיקת המתכונים המורכבים
if (process.argv[2] === "chef") { await import("./complex.mjs"); process.exit(0); }
await mkdir(OUT, { recursive: true });
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
try {
    await (process.argv[2] === "chef" ? chef() : checks());
} catch (e) {
    await report(`ג'ימי נעצר: ${e.message}`);
    process.exitCode = 1;
} finally {
    server.close();
}
