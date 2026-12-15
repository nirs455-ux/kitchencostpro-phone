// האם שורות הטקסט בתמונה שוכבות על הצד? חישוב מקומי על פיקסלים בגווני אפור, בלי AI ובלי DOM (נבדק גם ב-Node).
// העיקרון: בטקסט ישר יש רווחים בין שורות, ולכן ספירת ה"דיו" לפי שורות פיקסלים משתנה הרבה יותר מאשר לפי עמודות.
const RADIUS = 7;      // חלון לממוצע מקומי (מתמודד עם צל ותאורה לא אחידה)
const CONTRAST = 18;   // כמה כהה מהסביבה כדי להיחשב דיו
const MAX_RUN = 18;    // רצף ארוך יותר = קו טבלה / שפת דף, לא אות
const TILE = 48;

// דיו: פיקסל כהה מהממוצע המקומי, בלי קווים ארוכים (קווי טבלה קיימים בשני הכיוונים ומבלבלים)
function inkMask(gray, w, h) {
    const sum = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) {
            row += gray[y * w + x];
            sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
        }
    }
    const ink = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - RADIUS), y1 = Math.min(h, y + RADIUS + 1);
        for (let x = 0; x < w; x++) {
            const x0 = Math.max(0, x - RADIUS), x1 = Math.min(w, x + RADIUS + 1);
            const mean = (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
            if (gray[y * w + x] < mean - CONTRAST) ink[y * w + x] = 1;
        }
    }
    const long = new Uint8Array(w * h);
    const mark = (count, length, at) => {
        for (let a = 0; a < count; a++) {
            let start = 0;
            for (let b = 0; b <= length; b++) {
                if (b < length && ink[at(a, b)]) continue;
                if (b - start > MAX_RUN) for (let k = start; k < b; k++) long[at(a, k)] = 1;
                start = b + 1;
            }
        }
    };
    mark(h, w, (y, x) => y * w + x);
    mark(w, h, (x, y) => y * w + x);
    for (let i = 0; i < ink.length; i++) if (long[i]) ink[i] = 0;
    return ink;
}

const variance = (a) => {
    const m = a.reduce((s, v) => s + v, 0) / a.length;
    return a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length;
};

// ציון: >0 שורות אופקיות (ישר או הפוך), <0 שורות אנכיות (על הצד). בערך בין -1 ל-1. אין מספיק טקסט: 0
export function lineScore(gray, w, h) {
    const ink = inkMask(gray, w, h);
    let total = 0, weight = 0, tiles = 0;
    for (let ty = 0; ty + TILE <= h; ty += TILE) {
        for (let tx = 0; tx + TILE <= w; tx += TILE) {
            const rows = new Array(TILE).fill(0), cols = new Array(TILE).fill(0);
            let n = 0;
            for (let y = 0; y < TILE; y++) {
                for (let x = 0; x < TILE; x++) {
                    if (ink[(ty + y) * w + tx + x]) { rows[y]++; cols[x]++; n++; }
                }
            }
            const share = n / (TILE * TILE);
            if (share < 0.03 || share > 0.4) continue; // ריק או כתם/מרקם
            const vr = variance(rows), vc = variance(cols);
            if (vr + vc === 0) continue;
            total += ((vr - vc) / (vr + vc)) * n;
            weight += n;
            tiles++;
        }
    }
    return tiles >= 6 ? total / weight : 0;
}

export const SIDEWAYS_SCORE = -0.08;
export const looksSideways = (gray, w, h) => lineScore(gray, w, h) < SIDEWAYS_SCORE;
