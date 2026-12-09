export function element(document, name, options = {}, children = []) {
  const node = document.createElement(name);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [key, value] of Object.entries(options.attributes ?? {})) {
    node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

export function button(document, text, action, options = {}) {
  const node = element(document, "button", {
    text,
    className: options.className,
    attributes: { type: "button", ...options.attributes }
  });
  node.addEventListener("click", action);
  return node;
}

export function option(document, value, label) {
  return element(document, "option", { text: label, attributes: { value } });
}

export function field(document, label, control) {
  return element(document, "label", { className: "field" }, [
    element(document, "span", { text: label }),
    control
  ]);
}

export function numberInput(document, { id, min, max, step = 1, value }) {
  return element(document, "input", {
    attributes: { type: "number", id, min, max, step, value, required: "" }
  });
}

export function stats(document, rows) {
  const group = element(document, "dl", { className: "stats" });
  for (const [label, value] of rows) {
    group.append(element(document, "div", {}, [
      element(document, "dt", { text: label }),
      element(document, "dd", { text: value })
    ]));
  }
  return group;
}

export function ms(value) {
  return Number.isFinite(value) ? value.toFixed(1) + " ms" : "—";
}
