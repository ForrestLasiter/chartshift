// Just enough of a browser for the editor's text measuring to run under Node:
// every character is 0.55 of the font size wide, capitals 0.7 tall.
if (typeof globalThis.document === 'undefined') {
  const context = () => {
    const ctx = {
      font: '12px Arial',
      textBaseline: 'alphabetic',
      measureText(text) {
        const size = Number((/(\d+(?:\.\d+)?)px/.exec(ctx.font) || [0, 12])[1]);
        // Measured from the top of the line box (textBaseline 'top'), as the editor does: capitals sit 0.1 to 0.8 down.
        return ctx.textBaseline === 'top'
          ? { width: text.length * size * 0.55, actualBoundingBoxAscent: -0.1 * size, actualBoundingBoxDescent: 0.8 * size }
          : { width: text.length * size * 0.55, actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: 0 };
      },
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h) * 4) }),
      fillRect() {}, drawImage() {}, fillText() {},
    };
    return ctx;
  };
  globalThis.document = { createElement: () => ({ width: 1, height: 1, getContext: context }) };
}
if (typeof globalThis.requestAnimationFrame === 'undefined') globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
