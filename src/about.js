/**
 * The About card: what wildeye is, what to try, and who made it. A first-visitor review (2026-12-04) found the first
 * screen said only "wildeye". The card is a <dialog> in index.html; this opens it from the title bar's button and
 * closes it on a click outside its box (Esc and the Close button are the dialog's own).
 */
export function installAbout({ doc = globalThis.document } = {}) {
  const button = doc.getElementById('about-open');
  const dialog = doc.getElementById('about-dialog');
  if (!button || !dialog) throw new Error('installAbout: index.html lacks #about-open or #about-dialog');
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return; // a click inside the card lands on its content, not the dialog itself
    const r = dialog.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dialog.close();
  });
  return { button, dialog };
}
