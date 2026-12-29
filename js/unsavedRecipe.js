// מתכון באמצע עבודה: נשמר בטלפון תוך כדי הקלדה, כדי שלא יאבד כשהטלפון סוגר את האפליקציה ברקע. נפרד לכל מסעדה.
import { readRegistry } from "./restaurants.js";

const key = () => `kcp_unsaved_recipe_${readRegistry().activeId}`;

export function storeUnsaved(snap) {
    try { localStorage.setItem(key(), JSON.stringify(snap)); }
    catch (e) { try { localStorage.setItem(key(), JSON.stringify({ ...snap, file: "" })); } catch (e2) { /* אין מקום: ממשיכים בלי שמירה */ } }
}
export function readUnsaved() {
    try { return JSON.parse(localStorage.getItem(key()) || "null"); } catch (e) { return null; }
}
export function clearUnsaved() {
    try { localStorage.removeItem(key()); } catch (e) { /* לא קריטי */ }
}
