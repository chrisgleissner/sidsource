// A textarea whose lines can be marked and jumped to. The marks lie behind the text and scroll with it.

export function createCode(textarea) {
  const box = document.createElement("div");
  box.className = "code";
  const layer = document.createElement("div");
  layer.className = "marks";
  layer.setAttribute("aria-hidden", "true");
  textarea.replaceWith(box);
  box.append(layer, textarea);
  const marks = new Map(); // name → line numbers

  const measure = () => {
    const style = getComputedStyle(textarea);
    return { line: parseFloat(style.lineHeight), top: parseFloat(style.paddingTop) };
  };
  const paint = () => {
    const { line, top } = measure();
    layer.replaceChildren(...[...marks].flatMap(([name, numbers]) => numbers.map((n) => {
      const mark = document.createElement("i");
      mark.className = name;
      mark.dataset.line = n;
      mark.style.top = `${top + n * line - textarea.scrollTop}px`;
      mark.style.height = `${line}px`;
      return mark;
    })));
  };
  textarea.addEventListener("scroll", paint);
  return {
    textarea,
    mark(name, numbers) {
      if (String(marks.get(name)) === String(numbers)) return;
      marks.set(name, numbers);
      paint();
    },
    /** Scrolls so that line `n` stands near the top, and flashes it. */
    jump(n) {
      const { line } = measure();
      textarea.scrollTop = Math.max(0, (n - 1) * line);
      textarea.scrollLeft = 0;
      marks.set("jump", [n]);
      paint();
    },
    paint,
  };
}
