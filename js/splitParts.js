// פירוק מתכון להכנות: הנחיה לעוזר ופענוח התשובה. טהור (בלי רשת/DB), נבדק ב-tests/split_parts.verify.mjs.
const txt = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").trim();

// names: שמות הרכיבים לפי הסדר. sections: [{name, part}] כפי שנקרא מהמסמך המקורי (אם נשמר)
export function splitPrompt(recipeName, names, method, sections = []) {
    const hints = (sections || []).filter((s) => s && s.part && s.name).map((s) => `${s.name}: ${s.part}`);
    return "אתה שף. לפניך מתכון אחד של מסעדה. זהה אם יש בתוכו הכנות נפרדות שמכינים בנפרד, כמו רוטב, תערובת תיבול, מרינדה, בלילה, מלית או קרם.\n" +
        "שם המתכון: " + txt(recipeName) + "\n" +
        "הרכיבים:\n" + names.map((n, i) => `${i + 1}. ${txt(n)}`).join("\n") + "\n" +
        (hints.length ? "כך חולקו הרכיבים בכותרות במסמך המקורי:\n" + hints.join("\n") + "\n" : "") +
        "הוראות ההכנה:\n" + (String(method || "").trim() || "אין") + "\n\n" +
        'החזר אך ורק JSON תקין בפורמט הזה: {"parts": [{"name": "שם ההכנה", "rows": [1, 2], "method": "ההוראות ששייכות להכנה הזאת, מילה במילה, או null"}]}\n' +
        "כללים: כל רכיב שייך לכל היותר להכנה אחת. הכנה מכילה לפחות שני רכיבים. רכיבים להגשה, לקישוט, לטיגון ורכיב המנה עצמה אינם הכנה ונשארים בחוץ. " +
        "שם ההכנה ברור ומזוהה עם המנה כשהוא כללי, למשל רוטב בופלו ולא רוטב. אם אין הכנות נפרדות, או שכל המתכון הוא הכנה אחת, החזר רשימה ריקה. אל תמציא רכיבים.";
}

// מחזיר [{name, rows: [אינדקסים מ-0], method}]. מסנן אינדקסים כפולים או לא קיימים, הכנות של רכיב אחד, והכנה אחת שהיא כל המתכון
export function parseSplit(parsed, count) {
    const arr = parsed && Array.isArray(parsed.parts) ? parsed.parts : [];
    const used = new Set(), seen = new Set(), out = [];
    for (const p of arr) {
        const name = txt(p && p.name);
        if (!name || seen.has(name.toLowerCase())) continue;
        const rows = [];
        for (const v of (p && p.rows) || []) {
            const i = Number(v) - 1;
            if (Number.isInteger(i) && i >= 0 && i < count && !used.has(i) && !rows.includes(i)) rows.push(i);
        }
        if (rows.length < 2) continue;
        rows.forEach((i) => used.add(i));
        seen.add(name.toLowerCase());
        const method = txt(p.method) && p.method !== "null" ? String(p.method).trim() : "";
        out.push({ name, rows, method });
    }
    return out.length === 1 && out[0].rows.length === count ? [] : out;
}
