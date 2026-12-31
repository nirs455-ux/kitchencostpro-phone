// קיצורי הדרך במסך הבית: כל אחד בוחר בעצמו, ללא הגבלה. הסדר לפי סדר הבחירה.
import { addonOn } from "./addons.js";
import { getSetting, setSetting } from "./repo/settingsRepo.js";

const KEY = "home_shortcuts";
export const DEFAULT_SHORTCUTS = ["waste", "recipe", "count", "files"];
export const SHORTCUTS = [
    { key: "scan", icon: "📷", label: "צילום חשבונית" },
    { key: "waste", icon: "🗑", label: "רישום פחת" },
    { key: "recipe", icon: "📖", label: "מתכון חדש" },
    { key: "count", icon: "📋", label: "ספירת מלאי", addon: "stock" },
    { key: "prep", icon: "🔪", label: "מיז אן פלאס", addon: "prep" },
    { key: "month", icon: "📊", label: "דוח מלאי חודשי", addon: "stock" },
    { key: "dishes", icon: "🍽️", label: "מנות" },
    { key: "suppliers", icon: "🚚", label: "ספקים" },
    { key: "files", icon: "📁", label: "קבצים" },
];
export const available = () => SHORTCUTS.filter((s) => !s.addon || addonOn(s.addon));

export async function getShortcuts() {
    const v = await getSetting(KEY);
    return Array.isArray(v) ? v : DEFAULT_SHORTCUTS;
}
export const saveShortcuts = (keys) => setSetting(KEY, keys);

// כפתורי סימון: לחיצה מוסיפה או מורידה, ו-onChange מקבל את הרשימה
export function bindShortcutChips(box, chosen, onChange) {
    const draw = () => {
        box.innerHTML = `<div class="pk-chips" style="flex-wrap:wrap;">${available().map((s) => `<button type="button" class="chip${chosen.includes(s.key) ? " active" : ""}" data-sc="${s.key}" aria-pressed="${chosen.includes(s.key)}">${s.icon} <span>${s.label}</span></button>`).join("")}</div>`;
        box.querySelectorAll("[data-sc]").forEach((b) => { b.onclick = () => {
            const i = chosen.indexOf(b.dataset.sc);
            if (i >= 0) chosen.splice(i, 1); else chosen.push(b.dataset.sc);
            onChange(chosen);
            draw();
        }; });
    };
    draw();
}
