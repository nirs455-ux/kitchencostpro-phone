// רשימות הכנות קבועות: טהור (בלי DOM/DB) כדי שאפשר לבדוק ב-Node.
// רשימה: { id, name, day, items: [{ id, label, qty, done }] }

const UNIT = '(?:ק"ג|ק״ג|קג|קילו|גרם|ג\'|ליטר|מ"ל|מ״ל|יח\'|יחידות|יחידה|מגשים|מגש|קופסאות|קופסה|מנות|חבילות|חבילה|צרורות|צרור|kg|g|l|ml)';
const TRAILING = new RegExp("^(.*?\\S)\\s+(\\d[\\d.,/]*\\s*" + UNIT + "?|" + UNIT + ")$", "i");

// שורת טקסט -> { label, qty } או null
export function parseLine(line) {
    const s = String(line || "").replace(/^\s*(\d+[.)]\s+|[-•*☐☑✔]\s*)/, "").trim();
    if (!s) return null;
    const sep = /^(.*?\S)\s*(?:\s[-–—]\s|\t+|\||;|,(?!\d))\s*(.*)$/.exec(s);
    if (sep) return { label: sep[1].trim(), qty: sep[2].replace(/[|;\t]+/g, " ").trim() };
    const tail = TRAILING.exec(s);
    if (tail) return { label: tail[1].trim(), qty: tail[2].trim() };
    return { label: s, qty: "" };
}

export const parseLines = (text) => String(text || "").split(/\r?\n/).map(parseLine).filter(Boolean);

// יום חדש: סימוני הביצוע מתאפסים, המשימות והכמויות נשארות
export function rollDay(list, today) {
    if (list.day === today) return list;
    return { ...list, day: today, items: (list.items || []).map(({ log_id, ...i }) => ({ ...i, done: false })) };
}

// מה שנשלח: כמות 0 = לא מכינים היום
// qtyOf: מה שהטבח רואה, למשל מגשים עם המשקל
export const linesToSend = (list, qtyOf = (i) => String(i.qty || "").trim()) => (list.items || []).filter((i) => String(i.label || "").trim() && String(i.qty).trim() !== "0").map((i) => ({ label: i.label.trim(), qty: qtyOf(i), done: !!i.done }));
