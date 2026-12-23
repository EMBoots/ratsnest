// Runs before the page draws, so the saved theme is there from the first frame.
(function () {
  var t = null;
  try { t = JSON.parse(localStorage.getItem('ratsnest:theme')); } catch (e) { /* private window */ }
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
})();
