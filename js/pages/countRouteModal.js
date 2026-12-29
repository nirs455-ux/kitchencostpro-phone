// סידור המסלול: לכל מוצר אזור, תדירות ומקום בתוך האזור. נשמר בכל שינוי.
import { h, escapeHtml, openModal, closeModal } from "../ui.js";
import { AREAS, NO_AREA, FREQS, placeOf, inRouteOrder } from "../countRoute.js";

export function openRouteModal(items, places, save, onClose) {
    const open = new Set();
    const ov = openModal(`<h2>סידור מסלול הספירה</h2>
        <div class="muted" style="margin-bottom:8px;">יש לבחור לכל מוצר אזור ותדירות, ולסדר בחצים לפי הסדר על המדף.</div>
        <div id="rt-list"></div>
        <div class="modal-actions"><button type="button" class="btn btn-primary" id="rt-done">סגירה</button></div>`, { onClose });
    const list = ov.querySelector("#rt-list");
    const set = async (id, patch) => { places[id] = { ...(places[id] || {}), ...patch }; await save(places); };
    const option = (v, text, sel) => `<option value="${escapeHtml(v)}"${v === sel ? " selected" : ""}>${escapeHtml(text)}</option>`;

    function draw() {
        list.innerHTML = "";
        for (const area of [...AREAS, NO_AREA]) {
            const inArea = inRouteOrder(items.filter((it) => placeOf(it, places).area === area), places);
            if (!inArea.length) continue;
            const sec = h(`<div class="px-sec"><div class="px-sh"><b>${escapeHtml(area)}</b><span class="px-cnt">${inArea.length}</span><span class="px-chev">${open.has(area) ? "▾" : "◂"}</span></div><div class="inv-body" style="display:${open.has(area) ? "" : "none"};"></div></div>`);
            sec.querySelector(".px-sh").onclick = () => { if (open.has(area)) open.delete(area); else open.add(area); draw(); };
            inArea.forEach((it, i) => {
                const p = placeOf(it, places);
                const row = h(`<div class="inv-item rt-item">
                    <div class="rt-head"><div class="px-name">${escapeHtml(it.name)}</div>
                        <button type="button" class="step-btn" data-move="-1" aria-label="למעלה"${i === 0 ? " disabled" : ""}>↑</button>
                        <button type="button" class="step-btn" data-move="1" aria-label="למטה"${i === inArea.length - 1 ? " disabled" : ""}>↓</button></div>
                    <div class="rt-picks"><select data-f="a" aria-label="אזור">${[...AREAS, NO_AREA].map((a) => option(a, a, p.area)).join("")}</select>
                        <select data-f="f" aria-label="תדירות">${FREQS.map(([v, t]) => option(v, t, p.freq)).join("")}</select></div>
                </div>`);
                row.querySelectorAll("select").forEach((s) => { s.onchange = async () => { await set(it.id, { [s.dataset.f]: s.value, ...(s.dataset.f === "a" ? { n: null } : {}) }); draw(); }; });
                row.querySelectorAll("[data-move]").forEach((b) => {
                    b.onclick = async () => {
                        const order = inArea.map((x) => x.id), j = i + Number(b.dataset.move);
                        [order[i], order[j]] = [order[j], order[i]];
                        order.forEach((id, n) => { places[id] = { ...(places[id] || {}), n }; });
                        await save(places);
                        draw();
                    };
                });
                sec.querySelector(".inv-body").appendChild(row);
            });
            list.appendChild(sec);
        }
    }
    draw();
    ov.querySelector("#rt-done").onclick = closeModal;
}
