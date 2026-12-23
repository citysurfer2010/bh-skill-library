'use strict';
/**
 * Long texts: four lines and "Mehr anzeigen", but only when the button really brings something. The browser measures it, again after every
 * change of the width; a text with up to two lines more is simply shown.   CaseFold.watch(text, button, isOpen)
 */
window.CaseFold = (() => {
  function fit(text, button, isOpen) {
    text.classList.remove('is-short'); const full = text.offsetHeight;
    text.classList.add('is-short'); const short = text.offsetHeight;
    const folds = full - short > 2.5 * parseFloat(getComputedStyle(text).lineHeight);
    text.classList.toggle('is-short', folds && !isOpen());
    button.hidden = !folds;
    button.textContent = isOpen() ? 'Weniger anzeigen' : 'Mehr anzeigen';
  }

  function watch(text, button, isOpen) {
    let width = -1;
    new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      if (width) fit(text, button, isOpen);
    }).observe(text.parentElement);
    fit(text, button, isOpen);
  }

  return { watch, fit };
})();
