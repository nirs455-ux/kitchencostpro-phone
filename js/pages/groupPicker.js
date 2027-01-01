// בחירה מתוך רשימה לפי קטגוריות סגורות, עם חיפוש. מחזיר את המזהה שנבחר, או null אם סגרו
import { escapeHtml } from "../ui.js";
import { listRow, groupsEl, orderCategories } from "./listKit.js";

export const NO_CAT = "כללי";

export function pickGrouped({ title, items, none = "", ic = "📖", extra = null }) {
    return new Promise((resolve) => {
        const overlay = document.createElement("div");
        overlay.className = "pk-overlay";
        overlay.innerHTML = `<div class="pk-sheet" role="dialog">
            <div class="pk-head"><b>${escapeHtml(title)}</b><button type="button" class="pk-x" aria-label="סגור">✕</button></div>
            <input type="text" class="pk-search" placeholder="חיפוש">
            <div class="pk-list"></div></div>`;
        const list = overlay.querySelector(".pk-list"), search = overlay.querySelector(".pk-search");
        const open = new Set();
        const close = (v) => { overlay.remove(); resolve(v); };
        const draw = () => {
            const t = search.value.trim().toLowerCase();
            const shown = items.filter((i) => !t || i.name.toLowerCase().includes(t));
            const cats = orderCategories(shown.map((i) => i.cat || NO_CAT));
            const groups = cats.map((c) => ({ key: c, title: c, rows: shown.filter((i) => (i.cat || NO_CAT) === c).map((i) => listRow({ ic, name: i.name, meta: escapeHtml(i.meta || ""), onClick: () => close(i.id) })) }));
            list.replaceChildren(...(none ? [listRow({ ic: "✕", name: none, onClick: () => close(0) })] : []), groupsEl(groups, open, !!t, (k) => { if (open.has(k)) open.delete(k); else open.add(k); draw(); }));
            if (extra && !t) list.appendChild(listRow({ ic: extra.ic, name: extra.name, onClick: () => close(extra.id) }));
            if (!shown.length) list.insertAdjacentHTML("beforeend", '<div class="pk-empty">לא נמצא</div>');
        };
        overlay.addEventListener("click", (e) => { if (e.target === overlay) close(null); });
        overlay.querySelector(".pk-x").onclick = () => close(null);
        search.oninput = draw;
        draw();
        document.body.appendChild(overlay);
    });
}
