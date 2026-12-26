// דוח מלאי חודשי: מה נקנה, מה נמכר, ולכל מוצר: מלאי פתיחה + קניות - מכירות - פחת = מוערך, מול מה שנספר. טהור (בלי DOM/DB).
import { consumedBetween, countCutoff } from "./salesCalc.js";

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const iso = (d) => d.toISOString().slice(0, 10);

export function monthRange(month) { // "2026-12" -> היום האחרון של החודש הקודם, תחילת החודש וסופו
    const [y, m] = String(month).split("-").map(Number);
    return { prevEnd: iso(new Date(Date.UTC(y, m - 1, 0))), from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
}

// ספירות הפתיחה והסגירה של מוצר לחודש. פתיחה: האחרונה עד סוף החודש הקודם, ואם אין: הראשונה בתוך החודש
function pickCounts(list, range) {
    const sorted = [...list].sort((a, b) => countCutoff(a).localeCompare(countCutoff(b)) || (a.id || 0) - (b.id || 0));
    const upto = sorted.filter((c) => countCutoff(c) <= range.to);
    const before = upto.filter((c) => countCutoff(c) <= range.prevEnd);
    const open = before.length ? before[before.length - 1] : upto[0] || null;
    const later = open ? upto.filter((c) => countCutoff(c) > countCutoff(open) && countCutoff(c) >= range.from) : [];
    return { open, close: later.length ? later[later.length - 1] : null };
}

// purchases: [{ pantry_item_id, date, qty, sum, supplier }] (זיכוי שלילי). sales: שורות מכירה. dishes: Map(id -> מנה)
export function stockReport({ month, products, counts, purchases, events, salesLines, dishes }) {
    const range = monthRange(month);
    const inMonth = (d) => d >= range.from && d <= range.to;
    const byProduct = new Map(products.map((p) => [p.id, p]));

    const sold = new Map();
    for (const l of salesLines || []) {
        if (l.line_type !== "sold" || !inMonth(l.report_date)) continue;
        const key = `${l.source_type}:${l.source_id}`;
        const d = l.source_type === "dish" ? dishes.get(l.source_id) : null;
        const price = d ? Number(d.price_before_vat) : Number(l.unit_revenue);
        const row = sold.get(key) || { name: (d && d.name) || l.source_name || "", qty: 0, revenue: 0, grams: l.source_type === "recipe" };
        row.qty = round3(row.qty + (Number(l.quantity) || 0));
        if (price > 0 && l.source_type === "dish") row.revenue = round2(row.revenue + price * (Number(l.quantity) || 0));
        sold.set(key, row);
    }

    const bought = new Map();
    for (const x of purchases) {
        const p = byProduct.get(x.pantry_item_id);
        if (!p || !inMonth(x.date)) continue;
        const row = bought.get(p.id) || { id: p.id, name: p.name, category: p.category, unit_type: p.unit_type, qty: 0, sum: 0, suppliers: new Set() };
        row.qty = round3(row.qty + x.qty);
        row.sum = round2(row.sum + x.sum);
        if (x.supplier) row.suppliers.add(x.supplier);
        bought.set(p.id, row);
    }

    const byCount = new Map();
    for (const c of counts) { if (!byCount.has(c.pantry_item_id)) byCount.set(c.pantry_item_id, []); byCount.get(c.pantry_item_id).push(c); }

    const rows = [];
    for (const p of products) {
        const { open, close } = pickCounts(byCount.get(p.id) || [], range);
        const after = open ? countCutoff(open) : range.prevEnd;
        const upto = close ? countCutoff(close) : range.to;
        const purchased = round3(purchases.filter((x) => x.pantry_item_id === p.id && x.date > after && x.date <= upto).reduce((n, x) => n + x.qty, 0));
        const used = consumedBetween(events, p.id, after, upto, ["sale"]);
        const waste = consumedBetween(events, p.id, after, upto, ["waste"]);
        if (!open && !purchased && !used && !waste) continue;
        const opening = open ? open.counted_quantity : null;
        const expected = opening == null ? null : round3(opening + purchased - used - waste);
        const counted = close ? close.counted_quantity : null;
        const gap = counted == null || expected == null ? null : round3(counted - expected);
        rows.push({
            id: p.id, name: p.name, category: p.category, unit_type: p.unit_type,
            opening, purchased, used, waste, expected, counted, gap,
            value: gap == null ? null : round2(gap * (Number(p.price) || 0)),
            openDate: open ? open.count_date : null, closeDate: close ? close.count_date : null,
            inPrep: close ? close.prep_quantity || 0 : 0,
        });
    }
    const counted = rows.filter((r) => r.value != null);
    return {
        range, rows,
        sold: [...sold.values()].sort((a, b) => b.qty - a.qty),
        bought: [...bought.values()].map((r) => ({ ...r, suppliers: [...r.suppliers].join(", ") })).sort((a, b) => b.sum - a.sum),
        totals: {
            purchases: round2([...bought.values()].reduce((n, r) => n + r.sum, 0)),
            revenue: round2([...sold.values()].reduce((n, r) => n + r.revenue, 0)),
            missing: round2(counted.filter((r) => r.value < 0).reduce((n, r) => n - r.value, 0)),
            extra: round2(counted.filter((r) => r.value > 0).reduce((n, r) => n + r.value, 0)),
            compared: counted.length,
        },
    };
}
