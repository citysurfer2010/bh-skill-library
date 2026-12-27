/* Short note above the list while the AI is paused (lib/ai-pause.js); the state comes with the document list. */
const DmsAiNotice = {
  show(root, ai) {
    let el = root.querySelector('.dm-ai-pause');
    if (!ai) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('p');
      el.className = 'dm-ai-pause';
      el.setAttribute('role', 'status');
      root.prepend(el);
    }
    el.textContent = ai.message;
  },
};
