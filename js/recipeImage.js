// מתכון כתמונה לשליחה בוואטסאפ: הדפדפן מצייר כרטיס נקי (עברית וכיווניות מטופלות על ידו) ל-canvas.
// התמונה נראית אותו דבר אצל כולם והפונט לא תלוי בהגדרות הוואטסאפ של המקבל. רץ בדפדפן בלבד.
// lang: he (מימין לשמאל) / en / de (משמאל לימין). הטקסטים של המתכון עצמו מתורגמים לפני הציור (translateRepo.js).

// שפות נפוצות בבורר (code, שם באנגלית לבקשת התרגום, שם בשפה עצמה). "אחר" = כל שפה שמקלידים. he = בלי תרגום
export const SHARE_LANG_LIST = [
    ["he", "Hebrew", "עברית"], ["en", "English", "English"], ["de", "German", "Deutsch"], ["fr", "French", "Français"],
    ["es", "Spanish", "Español"], ["it", "Italian", "Italiano"], ["pt", "Portuguese", "Português"], ["ru", "Russian", "Русский"],
    ["uk", "Ukrainian", "Українська"], ["ro", "Romanian", "Română"], ["tr", "Turkish", "Türkçe"], ["ar", "Arabic", "العربية"],
    ["am", "Amharic", "አማርኛ"], ["ti", "Tigrinya", "ትግርኛ"], ["sw", "Swahili", "Kiswahili"], ["th", "Thai", "ไทย"],
    ["hi", "Hindi", "हिन्दी"], ["ne", "Nepali", "नेपाली"], ["tl", "Filipino", "Filipino"], ["zh", "Chinese", "中文"],
];
export const RTL_CODES = new Set(["he", "ar", "fa", "ur"]);

// כותרות הכרטיס. עברית, אנגלית וגרמנית קבועות; שפה אחרת: ה-AI מחזיר אותן יחד עם התרגום (ברירת מחדל אנגלית)
export const CARD_LABELS = {
    he: { ingredients: "רכיבים", method: "הכנה", final: "משקל סופי", recipe: "מתכון", pcs: "יחידות" },
    en: { ingredients: "Ingredients", method: "Method", final: "Final weight", recipe: "Recipe", pcs: "pcs" },
    de: { ingredients: "Zutaten", method: "Zubereitung", final: "Endgewicht", recipe: "Rezept", pcs: "Stk." },
};

// כמות בגרמים -> טקסט: 600 גרם / 1.25 ק"ג בעברית; 600 g / 1.25 kg בכל שפה אחרת (g ו-kg הם סימנים בינלאומיים)
export function qtyTextLang(g, lang = "he") {
    const n = Number(g) || 0;
    const kg = lang === "he" ? 'ק"ג' : "kg", gr = lang === "he" ? "גרם" : "g";
    return n >= 1000 ? `${+(n / 1000).toFixed(3)} ${kg}` : `${+n.toFixed(1)} ${gr}`;
}
export function unitsTextLang(n, lang = "he", pcs = "") {
    return `${+Number(n).toFixed(2)} ${pcs || (CARD_LABELS[lang] || CARD_LABELS.en).pcs}`;
}

// מחלק טקסט חופשי לשלבים: שורה = שלב; מסיר מספור קיים בתחילת שורה כדי שלא יוכפל
export function methodSteps(method) {
    return String(method || "").split(/\r?\n/).map((l) => l.trim().replace(/^(?:\d{1,2}[.)]|[-•*])\s*/, "")).filter(Boolean);
}

// recipe: { name, category, lines: [{ name, qty }], finalWeightText, steps: [string], lang, rtl, labels }. מחזיר מערך canvas (עמוד או יותר)
// lang: קוד או שם חופשי של שפה; rtl: כיוון הכתיבה (ברירת מחדל לפי הקוד); labels: כותרות בשפה (ברירת מחדל לפי הקוד, אחרת אנגלית)
export function renderRecipeCards(recipe) {
    const lang = recipe.lang || "he";
    const L = { ...(CARD_LABELS[lang] || CARD_LABELS.en), ...(recipe.labels || {}) };
    const rtl = recipe.rtl != null ? !!recipe.rtl : RTL_CODES.has(lang);
    const W = 1080, H = 5000, M = 56, FONT = '"Segoe UI", "Noto Sans", "Noto Sans Ethiopic", "Noto Sans Arabic", "Noto Sans Thai", "Noto Sans Devanagari", "Noto Sans SC", Arial, sans-serif';
    const X = rtl ? W - M : M;
    const cvs = [];
    let ctx, y;
    const newPage = () => {
        const cv = document.createElement("canvas");
        cv.width = W; cv.height = H;
        ctx = cv.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
        ctx.direction = rtl ? "rtl" : "ltr"; ctx.textAlign = rtl ? "right" : "left"; ctx.textBaseline = "alphabetic";
        cvs.push(cv);
        y = M + 40;
    };
    const font = (size, bold) => { ctx.font = `${bold ? "bold " : ""}${size}px ${FONT}`; };
    // שורה אחת, מוקטנת עד שנכנסת לרוחב
    const one = (t, size, { bold = false, color = "#111" } = {}) => {
        let sz = size;
        do { font(sz, bold); sz -= 1; } while (ctx.measureText(t).width > W - 2 * M && sz >= 20);
        ctx.fillStyle = color; ctx.fillText(t, X, y);
    };
    // טקסט ארוך: עוטף לפי מילים; indent = רווח בצד ההתחלה (למספר השלב)
    const wrapped = (t, size, indent = 0, color = "#111") => {
        font(size, false);
        const maxW = W - 2 * M - indent;
        const x = rtl ? X - indent : X + indent;
        const words = String(t).split(/\s+/);
        let cur = "";
        const flush = () => { if (y > H - M - 20) newPage(); font(size, false); ctx.fillStyle = color; ctx.fillText(cur, x, y); y += Math.round(size * 1.55); };
        for (const w of words) {
            const next = cur ? cur + " " + w : w;
            if (cur && ctx.measureText(next).width > maxW) { flush(); cur = w; } else cur = next;
        }
        if (cur) flush();
    };
    const gap = (n) => { y += n; };
    const need = (h) => { if (y + h > H - M) newPage(); };

    newPage();
    need(100);
    one(recipe.name || L.recipe, 64, { bold: true });
    gap(56);
    if (recipe.category) { one(recipe.category, 34, { color: "#666" }); gap(14); }
    ctx.fillStyle = "#222"; ctx.fillRect(M, y, W - 2 * M, 4); gap(56);

    if ((recipe.lines || []).length) {
        need(80);
        one(L.ingredients, 40, { bold: true }); gap(56);
        recipe.lines.forEach((l, i) => {
            need(70);
            if (i % 2 === 0) { ctx.fillStyle = "#f3f3f3"; ctx.fillRect(M - 12, y - 42, W - 2 * M + 24, 62); }
            one(l.qty ? `${l.name}-${l.qty}` : l.name, 40);
            gap(62);
        });
    }
    if (recipe.finalWeightText) { gap(18); need(70); one(`${L.final}: ${recipe.finalWeightText}`, 36, { bold: true }); gap(44); }

    const steps = recipe.steps || [];
    if (steps.length) {
        gap(30); need(120);
        one(L.method, 40, { bold: true }); gap(52);
        steps.forEach((s, i) => {
            need(80);
            font(36, true); ctx.fillStyle = "#666"; ctx.fillText(`${i + 1}.`, X, y);
            wrapped(s, 36, 64);
            gap(12);
        });
    }
    if (cvs.length === 1) { // עמוד אחד: חותכים לגובה התוכן (תמונה אחת ארוכה במקום עמוד ריק למחצה)
        const h = Math.max(Math.ceil(y) + M, 400);
        const cut = document.createElement("canvas");
        cut.width = W; cut.height = h;
        cut.getContext("2d").drawImage(cvs[0], 0, 0);
        cvs[0] = cut;
    }
    if (cvs.length > 1) cvs.forEach((cv, i) => { const c = cv.getContext("2d"); c.direction = "ltr"; c.textAlign = "center"; c.fillStyle = "#888"; c.font = `24px ${FONT}`; c.fillText(`${i + 1} / ${cvs.length}`, W / 2, H - 22); });
    return cvs;
}

export async function recipeImageFiles(recipe) {
    const safe = String(recipe.name || (CARD_LABELS[recipe.lang] || CARD_LABELS.en).recipe).replace(/[\/:*?"<>|]+/g, " ").trim();
    const cvs = renderRecipeCards(recipe);
    const files = [];
    for (let i = 0; i < cvs.length; i++) {
        const blob = await new Promise((res) => cvs[i].toBlob(res, "image/png"));
        files.push(new File([blob], cvs.length > 1 ? `${safe}-${i + 1}.png` : `${safe}.png`, { type: "image/png" }));
    }
    return files;
}
