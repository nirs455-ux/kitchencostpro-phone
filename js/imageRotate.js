// יישור תמונה לפני קריאת AI: תמונה על הצד גורמת לזיהוי להמציא שמות מוצרים.
// הזיהוי "על הצד" מקומי (imageOrient.js). רק אז שואלים את ה-AI לאיזה כיוון לסובב, בקריאה קצרה אחת.
import { looksSideways } from "./imageOrient.js";
import { geminiFetch } from "./repo/gemini.js";
import { getAgentKey } from "./agent.js";

const GRAY_SIDE = 900;
const ASK_SIDE = 800;

const DIRECTION_PROMPT = `Three versions of the same photo follow, labeled A, B and C, each rotated differently. In exactly one of them the main printed text is upright and reads normally. Answer with one letter only: A, B or C.`;

function draw(bitmap, degrees, maxSide) {
    const scale = maxSide ? Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height)) : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const turned = degrees % 180 !== 0;
    const canvas = document.createElement("canvas");
    canvas.width = turned ? h : w;
    canvas.height = turned ? w : h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
    return canvas;
}

const toJpeg = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

// מסובב את התמונה במעלות (עם כיוון השעון) ומחזיר קובץ JPEG חדש
export async function rotateImage(blob, degrees, quality = 0.9) {
    const bitmap = await createImageBitmap(blob);
    const out = await toJpeg(draw(bitmap, degrees, 0), quality);
    if (bitmap.close) bitmap.close();
    return new File([out], blob.name || "image.jpg", { type: "image/jpeg" });
}

function grayPixels(bitmap) {
    const canvas = draw(bitmap, 0, GRAY_SIDE);
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
    return [gray, canvas.width, canvas.height];
}

async function askDirection(bitmap) {
    const parts = [{ text: DIRECTION_PROMPT }];
    for (const [label, degrees] of [["A", 0], ["B", 90], ["C", 270]]) {
        const data = draw(bitmap, degrees, ASK_SIDE).toDataURL("image/jpeg", 0.8).split(",")[1];
        parts.push({ text: `${label}:` }, { inline_data: { mime_type: "image/jpeg", data } });
    }
    const res = await geminiFetch(await getAgentKey(), { contents: [{ parts }] }, { fast: true });
    if (!res || !res.ok) return 0;
    const json = await res.json();
    const text = (((json.candidates || [])[0] || {}).content || {}).parts || [];
    const letter = (text.map((p) => p.text || "").join("").toUpperCase().match(/\b[ABC]\b/) || [])[0];
    return letter === "B" ? 90 : letter === "C" ? 270 : 0;
}

// מחזיר את התמונה ישרה. כל תקלה (פורמט לא מוכר, אין רשת, אין מכסה) = התמונה כמו שהיא, בלי לעצור את הסריקה.
export async function uprightImage(blob, quality) {
    try {
        const bitmap = await createImageBitmap(blob);
        const degrees = looksSideways(...grayPixels(bitmap)) ? await askDirection(bitmap) : 0;
        if (bitmap.close) bitmap.close();
        return degrees ? await rotateImage(blob, degrees, quality) : blob;
    } catch (e) {
        return blob;
    }
}
