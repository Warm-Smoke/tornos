// WebKitGTK вставляє «первинне виділення» X11/Wayland на клік середньою кнопкою,
// навіть якщо в системі це вимкнено. Блокуємо: і саму дію кнопки, і paste, що йде одразу за нею.
// Середній клік як такий працює далі (напр. закрити вкладку через auxclick).
let lastMiddle = 0;

window.addEventListener(
  "mousedown",
  (e) => {
    if (e.button === 1) {
      lastMiddle = performance.now();
      e.preventDefault(); // заодно вимикає автопрокрутку
    }
  },
  true,
);

window.addEventListener(
  "paste",
  (e) => {
    if (performance.now() - lastMiddle < 500) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);
