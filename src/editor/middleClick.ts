// WebKitGTK pastes the X11/Wayland "primary selection" on a middle click,
// even when the system has it turned off. Block it: both the button's default action and the paste right after.
// The middle click itself still works (e.g. closing a tab through auxclick).
let lastMiddle = 0;

window.addEventListener(
  "mousedown",
  (e) => {
    if (e.button === 1) {
      lastMiddle = performance.now();
      e.preventDefault(); // also turns off autoscroll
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
