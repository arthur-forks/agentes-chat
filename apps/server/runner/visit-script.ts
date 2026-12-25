import { APP_VISIT_FRAMES } from "@agenteschat/adapters/app-guards";

/**
 * What the runner asks of a page for a Visit (ADR 0411 §3): one function with a part for each question, run in a world of
 * its own, where a page changes neither it nor what it calls. An app's words come as `given`, never as a piece of this text.
 *
 * It sees the page and its frames of the same site, which it reads through the page; a frame of another site is closed to
 * it, as only the page's own address was approved.
 */
/** What `find` answers in place of elements, where a selector asks what is in a value that was typed. */
export const MASKED = "masked";

export const VISIT_SCRIPT = String.raw`async function (part, given, ...handed) {
  const elements = handed.flat();
  const documents = () => {
    const all = [document];
    for (let i = 0; i < all.length && all.length < ${APP_VISIT_FRAMES}; i++)
      for (const frame of all[i].querySelectorAll("iframe, frame")) {
        let inner = null;
        try { inner = frame.contentDocument; } catch {}
        if (inner) all.push(inner);
      }
    return all;
  };
  const styleOf = (e) => e.ownerDocument.defaultView.getComputedStyle(e);
  const isSeen = (e) => {
    if (!e.isConnected) return false;
    const { width, height } = e.getBoundingClientRect();
    return width > 0 && height > 0 && styleOf(e).visibility === "visible";
  };
  // Of several, the one a person would see. A page often keeps a hidden copy of a thing beside it.
  const element = elements.find(isSeen) ?? elements[0];
  const isDisabled = (e) => e.matches(":disabled") || e.closest('[aria-disabled="true"]') !== null;
  const cut = (text, most) => (text.length > most ? text.slice(0, most + 1) : text);
  const fieldOf = (e) => {
    if (e.isContentEditable || e.tagName === "TEXTAREA") return "text";
    if (e.tagName !== "INPUT") return null;
    if (/^(text|search|email|url|tel|password|number)$/.test(e.type)) return "text";
    return /^(date|time|month|week|datetime-local|color|range)$/.test(e.type) ? "set" : null;
  };
  const textOf = (e) => {
    if (e.tagName === "SELECT") return [...e.selectedOptions].map((one) => one.label.trim()).join("\n");
    if (e.tagName === "TEXTAREA" || e.tagName === "INPUT") return e.value;
    return ((e.innerText ?? e.textContent) || "").trim();
  };
  const tellOf = (e) => {
    for (const type of ["input", "change"]) e.dispatchEvent(new Event(type, { bubbles: true }));
  };
  // The fields the platform typed into, kept in this world of ours for as long as the page is there.
  const typed = (globalThis.agentesTyped ??= new Set());
  const isTyped = (e) => {
    for (let up = e; up; up = up.parentElement ?? up.getRootNode().host ?? null) if (typed.has(up)) return true;
    return false;
  };
  // Whether a selector asks of an attribute that has a typed value in it: answered, it would tell the value piece by piece.
  const asksOfTyped = (selector, secrets) => {
    if (secrets.length === 0 || !selector.includes("[")) return false;
    const words = selector
      .replace(/\/\*[^]*?\*\/|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|\\(?:[0-9a-fA-F]{1,6}\s?|[^])/g, (part) => {
        if (part[0] === "/") return "";
        if (part[0] !== "\\") return '""';
        const code = parseInt(part.slice(1), 16);
        return /^\\[0-9a-fA-F]/.test(part) ? String.fromCodePoint(code > 0x10ffff ? 0xfffd : code) : part.slice(1);
      })
      .toLowerCase();
    return documents().some((one) =>
      [...one.querySelectorAll("*")].some((e) =>
        [...e.attributes].some(({ name, value }) => {
          const its = value.toLowerCase();
          return words.includes(name.toLowerCase()) && secrets.some((secret) => its.includes(secret));
        }),
      ),
    );
  };
  switch (part) {
    case "document":
      return documents()[given[0]] ?? null;
    case "find": {
      // Said wrong, it throws before anything is looked for.
      document.createDocumentFragment().querySelector(given[0]);
      if (asksOfTyped(given[0], given[1])) return "masked";
      const all = documents().flatMap((one) => [...one.querySelectorAll(given[0])]);
      return all.length > 0 ? all : null;
    }
    case "look": {
      const [at] = given;
      if (!element) return { state: "missing" };
      if (!isSeen(element)) return { state: "hidden" };
      if (isDisabled(element)) return { state: "disabled" };
      const frames = [];
      for (let view = element.ownerDocument.defaultView; view !== window; view = view.parent) frames.push(view.frameElement);
      const boxOf = () => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const box = { x, y, width, height };
        for (const frame of frames) {
          const its = frame.getBoundingClientRect();
          box.x += its.x + frame.clientLeft;
          box.y += its.y + frame.clientTop;
        }
        return box;
      };
      const view = { width: innerWidth, height: innerHeight };
      let box = boxOf();
      const fits = () => box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height;
      if (!at && !fits()) {
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        box = boxOf();
      }
      // One that is still moving is looked at again.
      await Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), new Promise((done) => setTimeout(done, 100))]);
      const after = boxOf();
      if (Math.abs(after.x - box.x) + Math.abs(after.y - box.y) > 1) return { state: "covered" };
      // What of it is in view.
      const [left, top] = [Math.max(after.x, 0), Math.max(after.y, 0)];
      const shown = {
        x: left,
        y: top,
        width: Math.min(after.x + after.width, view.width) - left,
        height: Math.min(after.y + after.height, view.height) - top,
      };
      if (shown.width < 1 || shown.height < 1) return { state: "hidden" };
      const point = at ?? { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 };
      // Down through the frames and the shadow trees to what a press there meets.
      let [x, y] = [point.x, point.y];
      let hit = document.elementFromPoint(x, y);
      while (hit) {
        let inner = null;
        if (/^I?FRAME$/.test(hit.tagName)) {
          try { inner = hit.contentDocument; } catch {}
          if (inner) {
            const its = hit.getBoundingClientRect();
            x -= its.x + hit.clientLeft;
            y -= its.y + hit.clientTop;
          }
        } else inner = hit.shadowRoot;
        const next = inner && inner.elementFromPoint(x, y);
        if (!next || next === hit) break;
        hit = next;
      }
      let up = hit;
      while (up && up !== element) up = up.parentElement ?? up.getRootNode().host ?? null;
      // Its own label counts: a press on one is a press on its field.
      const isIts = up === element || (hit?.closest("label")?.control ?? null) === element;
      if (!isIts) return { state: "covered" };
      return { state: "ready", box: shown, view, field: fieldOf(element) };
    }
    case "field":
      return element ? fieldOf(element) : null;
    case "take": {
      // The press may have put the focus elsewhere: a label's field, a calendar.
      if (!element || element.readOnly || isDisabled(element)) return false;
      if (element.getRootNode().activeElement !== element) element.focus();
      if (element.getRootNode().activeElement !== element) return false;
      if (element.select) element.select();
      else element.ownerDocument.defaultView.getSelection().selectAllChildren(element);
      return true;
    }
    case "set": {
      if (!element || element.readOnly || isDisabled(element)) return false;
      element.focus();
      const { set } = Object.getOwnPropertyDescriptor(element.ownerDocument.defaultView.HTMLInputElement.prototype, "value");
      set.call(element, given[0]);
      tellOf(element);
      return true;
    }
    case "secret": {
      const [origin, value] = given;
      // Asked in the same breath as it is typed: nothing of the page runs in between.
      if (location.origin !== origin) return "moved";
      if (!element) return "missing";
      const field = fieldOf(element);
      if (!field) return "not_a_field";
      if (element.readOnly || isDisabled(element)) return "disabled";
      typed.add(element);
      element.focus();
      if (field === "text" && element.getRootNode().activeElement === element) {
        if (element.select) element.select();
        else element.ownerDocument.defaultView.getSelection().selectAllChildren(element);
        if (element.ownerDocument.execCommand("insertText", false, value)) {
          element.dispatchEvent(new Event("change", { bubbles: true }));
          return "done";
        }
      }
      if (element.isContentEditable) element.textContent = value;
      else {
        const { HTMLInputElement, HTMLTextAreaElement } = element.ownerDocument.defaultView;
        const kind = element.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(kind.prototype, "value").set.call(element, value);
      }
      tellOf(element);
      return "done";
    }
    case "kept":
      return element && typed.has(element) ? textOf(element) : null;
    case "choose": {
      if (!element) return "missing";
      if (element.tagName !== "SELECT") return "not_a_list";
      if (isDisabled(element)) return "disabled";
      const all = [...element.options].filter((one) => !one.disabled);
      const chosen = all.find((one) => one.value === given[0]) ?? all.find((one) => one.label.trim() === given[0].trim());
      if (!chosen) return "no_such_choice";
      element.focus();
      if (!chosen.selected || element.multiple) {
        for (const one of element.options) one.selected = one === chosen;
        tellOf(element);
      }
      return "done";
    }
    case "text":
      if (isTyped(element)) return { masked: true };
      return cut(textOf(element), given[1]);
    case "attribute": {
      if (isTyped(element)) return { masked: true };
      const value = element.getAttribute(given[0]);
      return value === null ? null : cut(value, given[1]);
    }
    case "markup": {
      if (isTyped(element)) return { masked: true };
      const copy = element.cloneNode(true);
      for (const one of copy.querySelectorAll("script, noscript, iframe, frame, frameset, object, embed, template")) one.remove();
      for (const one of [copy, ...copy.querySelectorAll("*")])
        for (const { name, value } of [...one.attributes])
          if (/^on/i.test(name) || name === "srcdoc" || /^[\s\u0000-\u001f]*(javascript|vbscript|data):/i.test(value.replace(/[\t\n\r]/g, "")))
            one.removeAttribute(name);
      return /^(SCRIPT|IFRAME|FRAME|FRAMESET|OBJECT|EMBED|TEMPLATE)$/.test(copy.tagName) ? "" : cut(copy.outerHTML, given[1]);
    }
    case "rows": {
      const [names, most, bytes] = given;
      if (elements.some(isTyped)) return { masked: true };
      const rows = [];
      let left = bytes - 2;
      for (const one of elements.slice(0, most)) {
        const row = { text: textOf(one), attributes: Object.fromEntries(names.map((name) => [name, one.getAttribute(name)])) };
        left -= new TextEncoder().encode(JSON.stringify(row)).length + 1;
        if (left < 0) break;
        rows.push(row);
      }
      return { rows, cut: rows.length < elements.length };
    }
  }
}`;
