// ניסוי: איפה כל ערך נמצא על תמונת החשבונית. טהור (בלי DOM), כדי שאפשר לבדוק ב-Node.
export const BOXES_PROMPT = `This is a photo of a supplier invoice. Return JSON only, no other text:
{"fields":[{"row":0,"field":"supplier","value":"...","box_2d":[ymin,xmin,ymax,xmax]}]}
"field" is one of: supplier, date, number, total (header fields, row 0), or name, quantity, unit_price, line_total (product lines, row 1,2,3... from top to bottom).
"value" is the exact printed text. "box_2d" is the tight box around that printed value, normalized 0-1000 relative to the image.
Include every product line. "quantity" is the number that is multiplied by the price to get the line total: when a line is billed by weight, it is the weight, not the count of pieces or boxes. If a line has a discount, line_total is the final amount of that line, and unit_price is the price after the discount when it is printed.`;

const FIELDS = ["supplier", "date", "number", "total", "name", "quantity", "unit_price", "line_total"];
const clamp = (n) => Math.max(0, Math.min(1000, n));

export function parseBoxes(text) {
    const raw = String(text || "");
    const from = raw.indexOf("{"), to = raw.lastIndexOf("}");
    let data = null;
    try { data = JSON.parse(raw.slice(from, to + 1)); } catch (e) { return []; }
    const out = [];
    for (const f of (data && data.fields) || []) {
        const b = (f.box_2d || []).map(Number);
        if (!FIELDS.includes(f.field) || b.length !== 4 || !b.every(Number.isFinite)) continue;
        const [top, left, bottom, right] = b.map(clamp);
        if (!(bottom > top && right > left)) continue;
        out.push({ row: Number(f.row) || 0, field: f.field, value: String(f.value ?? ""), top: top / 10, left: left / 10, height: (bottom - top) / 10, width: (right - left) / 10 });
    }
    return out;
}
