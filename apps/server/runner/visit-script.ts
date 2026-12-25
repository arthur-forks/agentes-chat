import { APP_VISIT_FRAMES } from "@agenteschat/adapters/app-guards";

/** What `find` answers in place of elements, where a selector asks what is in a value that was typed. */
export const MASKED = "masked";

/**
 * What the runner asks of a page for a Visit (ADR 0411 §3): one function with a part for each question, run in a world of
 * its own, where a page changes neither it nor what it calls. An app's words come as `given`, never as a piece of this text.
 *
 * It sees the page and its frames of the same site, which it reads through the page; a frame of another site is closed to
 * it, as only the page's own address was approved.
 */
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
  const write = (e, value) => {
    if (e.isContentEditable) return void (e.textContent = value);
    const { HTMLInputElement, HTMLTextAreaElement } = e.ownerDocument.defaultView;
    const kind = e.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, "value").set.call(e, value);
  };
  // The fields the platform typed into, kept in this world of ours for as long as the page is there.
  // Of these, full are the ones an app's own words haven't taken the place of since.
  const { typed, full, guard } = (globalThis.agentesTyped ??= {
    ...{ typed: new Set(), full: new Set() },
    guard: { on: new WeakSet(), secrets: [], own: null, isMet: false, byPerson: false, covered: null },
  });
  const isUnder = (e, some) => {
    for (let up = e; up; up = up.parentElement ?? up.getRootNode().host ?? null) if (some(up)) return true;
    return false;
  };
  const isTyped = (e) => isUnder(e, (up) => typed.has(up));
  // What a person writes in is part of the text around it. An input's isn't.
  const hasTyped = (e) => isTyped(e) || [...typed].some((one) => one.isContentEditable && isUnder(one, (up) => up === e));
  // Whether a field has a typed value in it: the one it went into, and one where the page put it again.
  const holds = (e) => {
    if (!e?.isConnected || !fieldOf(e)) return false;
    if (isUnder(e, (up) => full.has(up))) return true;
    const its = textOf(e).toLowerCase();
    return guard.secrets.some((secret) => its.includes(secret));
  };
  // A field without what it has is the value less a piece, wherever the page says it again: no key gets to take one.
  const keepWhole = (event) => {
    const e = event.composedPath()[0];
    const field = e?.isContentEditable === undefined ? e?.parentElement : e;
    if (field === guard.own || !holds(field)) return;
    if (event.type === "keydown") {
      // These have arrows and digits of their own that no beforeinput tells of.
      if (hasKeys(field)) return;
      if (/^(Tab|Enter|Escape|Shift|Control|Alt|Meta)$/.test(event.key)) return;
    } else if (field.tagName === "INPUT" && /^insert(LineBreak|Paragraph)$/.test(event.inputType)) return;
    event.preventDefault();
    guard.isMet = true;
  };
  const hasKeys = (field) => field.tagName !== "INPUT" || /^(text|search|email|url|tel|password)$/.test(field.type);
  // What a person's hand could do that no key does: turn a number's wheel, or drag a piece of a value to where it can be
  // read. A list opens in a window of Chrome's own that no picture has: it takes the arrows in place of that.
  const keepFromHand = (event) => {
    if (!guard.byPerson) return;
    const e = event.composedPath()[0];
    if (event.type === "dragstart") {
      const isPlain = e.nodeType === 1 && !fieldOf(e) && (getSelection()?.isCollapsed ?? true) && (e.ownerDocument.getSelection()?.isCollapsed ?? true);
      if (!isPlain && (guard.secrets.length > 0 || typed.size > 0)) event.preventDefault();
      return;
    }
    const list = e?.closest?.("select");
    if (list && !list.multiple && list.size < 2) {
      if (event.type === "wheel" || (event.type === "keydown" && event.key !== " " && event.key !== "Enter")) return;
      event.preventDefault();
      if (event.type === "mousedown") list.focus();
      return;
    }
    if (event.type === "keydown" || !holds(e) || hasKeys(e)) return;
    event.preventDefault();
    if (event.type === "mousedown") e.focus();
    guard.isMet = true;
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
          if (name === "value" && typed.has(e)) return words.includes(name);
          return words.includes(name.toLowerCase()) && secrets.some((secret) => its.includes(secret));
        }),
      ),
    );
  };
  // The innermost of what holds it whole: a value may lie over several elements.
  const inmost = (e, has, found) => {
    if (!has(e.textContent)) return false;
    if ([...e.children].filter((its) => inmost(its, has, found)).length === 0 || [...e.childNodes].some((one) => one.nodeType === 3 && has(one.data))) found(e);
    return true;
  };
  const hasOf = (secrets) => (text) => typeof text === "string" && secrets.some((secret) => text.toLowerCase().includes(secret));
  const everything = () => {
    const roots = [...documents()];
    for (const root of roots) for (const e of root.querySelectorAll("*")) if (e.shadowRoot) roots.push(e.shadowRoot);
    return roots.flatMap((root) => [...root.querySelectorAll("*")]);
  };
  // For a picture or a print: whatever shows a typed value shows dots, and what can't is left out. A PDF keeps a link's
  // address and the page's title too.
  const cover = (secrets) => {
    const undo = (guard.covered = []);
    const has = hasOf(secrets);
    const styled = (e, name, value) => {
      const [old, how] = [e.style.getPropertyValue(name), e.style.getPropertyPriority(name)];
      const whole = e.getAttribute("style");
      e.style.setProperty(name, value, "important");
      undo.push(() => (whole === null ? e.removeAttribute("style") : e.style.setProperty(name, old, how)));
    };
    const hide = (e) => {
      const isDrawn = e.namespaceURI !== "http://www.w3.org/1999/xhtml" || e.tagName === "SELECT";
      const isButton = e.tagName === "INPUT" && !/^(text|search|email|url|tel|password|number)$/.test(e.type);
      if (isDrawn || isButton) styled(e, "visibility", "hidden");
      else styled(e, "-webkit-text-security", "disc");
    };
    for (const one of documents()) {
      if (has(one.title)) {
        const title = one.title;
        one.title = "";
        undo.push(() => (one.title = title));
      }
      const roots = [one];
      for (const root of roots)
        for (const e of root.querySelectorAll("*")) {
          if (e.shadowRoot) {
            roots.push(e.shadowRoot);
            // A text of its own there is in no element of it.
            if (has(e.shadowRoot.textContent) && ![...e.shadowRoot.children].some((its) => has(its.textContent))) hide(e);
          }
          if (e.parentNode === root) inmost(e, has, hide);
          if (fieldOf(e) || e.tagName === "INPUT" ? isTyped(e) || has(e.value) || has(e.placeholder) : typed.has(e)) hide(e);
          for (const { name, value } of [...e.attributes]) {
            if (!has(value)) continue;
            if (name !== "href" && name !== "xlink:href") {
              // A style may write any other on the page.
              if (!/^(value|src|action|style|placeholder)$/.test(name)) hide(e);
              continue;
            }
            e.removeAttribute(name);
            undo.push(() => e.setAttribute(name, value));
          }
        }
    }
  };
  switch (part) {
    case "cover":
      cover(given[0]);
      return null;
    case "uncover": {
      // None: another page came in between.
      const undo = guard.covered;
      guard.covered = null;
      for (const one of (undo ?? []).reverse()) one();
      return undo != null;
    }
    case "holder": {
      const holder = document.createElement("input");
      holder.type = "file";
      return holder;
    }
    case "takes": {
      const its = elements.map((e) => (e.tagName === "LABEL" ? e.control : e)).filter((e) => e?.tagName === "INPUT" && e.type === "file");
      if (its.length === 0) return "not_a_file_field";
      return its.some((e) => !isDisabled(e)) || "disabled";
    }
    case "attach": {
      const [holder, ...others] = elements;
      const field = others.map((e) => (e.tagName === "LABEL" ? e.control : e)).find((e) => e?.type === "file" && !isDisabled(e));
      const file = holder.files[0];
      if (!field || !file) return "disabled";
      // The browser's own copy of it, for the one on the disk goes now, and a form reads its file when it is sent.
      const pieces = [];
      for await (const piece of file.stream()) pieces.push(new Blob([piece]));
      const transfer = new DataTransfer();
      transfer.items.add(new File(pieces, file.name, { type: file.type, lastModified: file.lastModified }));
      field.files = transfer.files;
      tellOf(field);
      return true;
    }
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
    case "guard": {
      guard.secrets = given[0];
      guard.isMet = false;
      guard.own = null;
      guard.byPerson = given[1] === true;
      for (const one of documents()) {
        if (guard.on.has(one)) continue;
        guard.on.add(one);
        for (const type of ["beforeinput", "keydown"]) one.addEventListener(type, keepWhole, true);
        for (const type of ["mousedown", "keydown", "wheel", "dragstart"])
          one.addEventListener(type, keepFromHand, { capture: true, passive: false });
      }
      return null;
    }
    // What an agent isn't told of: the fields, and what has a value in pieces, which no mask finds in one of them.
    case "veiled": {
      const has = hasOf(given[0]);
      const its = [...typed].filter((e) => e.isConnected);
      if (given[0].length === 0) return its;
      const inPieces = (e) => [...e.childNodes].some((one) => one.nodeType === 3 && has(one.data)) || its.push(e);
      for (const e of everything()) {
        if (!e.parentElement) inmost(e, has, inPieces);
        const root = e.shadowRoot;
        if (root && has(root.textContent) && ![...root.children].some((one) => has(one.textContent))) its.push(e);
      }
      return its;
    }
    // What is pressed though it doesn't say so.
    case "pointers": {
      const isPointed = (e) => styleOf(e).cursor === "pointer";
      const its = [];
      for (const e of everything()) {
        if (e.closest("a, button, input, select, textarea, label, option") || !isSeen(e)) continue;
        if (!e.hasAttribute("onclick") && (!isPointed(e) || (e.parentElement && isPointed(e.parentElement)))) continue;
        if (its.push(e) >= given[0]) break;
      }
      return its;
    }
    // A box or a choice is often out of sight, with its label in its place.
    case "labels":
      return [...(element?.labels ?? [])];
    case "checked": {
      if (!element) return null;
      if (/^(checkbox|radio)$/.test(element.type)) return element.checked;
      const its = element.getAttribute("aria-checked") ?? element.getAttribute("aria-pressed");
      return its === null ? null : its === "true";
    }
    case "scroll": {
      const [x, y] = given;
      const from = element ?? document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      const goes = (e) => {
        const [left, top] = [e.scrollLeft, e.scrollTop];
        e.scrollBy({ left: x, top: y, behavior: "instant" });
        return e.scrollLeft !== left || e.scrollTop !== top;
      };
      for (let up = from; up; up = up.parentElement ?? up.getRootNode().host ?? null) if (goes(up)) return true;
      return goes((element?.ownerDocument ?? document).scrollingElement ?? document.documentElement);
    }
    // Once nothing of it changed for a moment, or after a while. A press may have its answer a little later.
    case "quiet": {
      const [late] = given;
      const started = performance.now();
      let last = null;
      const watch = new MutationObserver(() => (last = performance.now()));
      const kinds = { subtree: true, childList: true, attributes: true, characterData: true };
      for (const one of documents()) watch.observe(one, kinds);
      for (;;) {
        await new Promise((done) => setTimeout(done, 20));
        const now = performance.now();
        if (now - started > 2000 || (last === null ? now - started >= Math.max(late, 120) : now - last >= 120)) break;
      }
      watch.disconnect();
      return null;
    }
    case "about":
      return { title: document.title, width: innerWidth, height: innerHeight };
    case "guarded":
      guard.own = null;
      guard.byPerson = false;
      return guard.isMet;
    case "take": {
      // The press may have put the focus elsewhere: a label's field, a calendar.
      if (!element || element.readOnly || isDisabled(element)) return false;
      if (element.getRootNode().activeElement !== element) element.focus();
      if (element.getRootNode().activeElement !== element) return false;
      // Whole and at once, or the first key would leave the page a moment of the two mixed.
      if (holds(element)) {
        write(element, "");
        full.delete(element);
        tellOf(element);
      }
      guard.own = element;
      if (element.select) element.select();
      else element.ownerDocument.defaultView.getSelection().selectAllChildren(element);
      return true;
    }
    case "set": {
      if (!element || element.readOnly || isDisabled(element)) return false;
      element.focus();
      write(element, given[0]);
      full.delete(element);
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
      full.add(element);
      guard.own = element;
      element.focus();
      if (field === "text" && element.getRootNode().activeElement === element) {
        if (element.select) element.select();
        else element.ownerDocument.defaultView.getSelection().selectAllChildren(element);
        if (element.ownerDocument.execCommand("insertText", false, value)) {
          element.dispatchEvent(new Event("change", { bubbles: true }));
          return "done";
        }
      }
      write(element, value);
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
      if (hasTyped(element)) return { masked: true };
      return cut(textOf(element), given[1]);
    case "attribute": {
      if (isTyped(element)) return { masked: true };
      const value = element.getAttribute(given[0]);
      return value === null ? null : cut(value, given[1]);
    }
    case "markup": {
      if (isTyped(element)) return { masked: true };
      const copy = element.cloneNode(true);
      const copies = [...copy.querySelectorAll("*")];
      for (const [i, one] of [...element.querySelectorAll("*")].entries()) {
        if (!typed.has(one)) continue;
        copies[i].replaceChildren();
        for (const { name } of [...copies[i].attributes]) if (!/^(id|name|type|class)$/.test(name)) copies[i].removeAttribute(name);
      }
      for (const one of copy.querySelectorAll("script, noscript, iframe, frame, frameset, object, embed, template")) one.remove();
      for (const one of [copy, ...copy.querySelectorAll("*")])
        for (const { name, value } of [...one.attributes])
          if (/^on/i.test(name) || name === "srcdoc" || /^[\s\u0000-\u001f]*(javascript|vbscript|data):/i.test(value.replace(/[\t\n\r]/g, "")))
            one.removeAttribute(name);
      return /^(SCRIPT|IFRAME|FRAME|FRAMESET|OBJECT|EMBED|TEMPLATE)$/.test(copy.tagName) ? "" : cut(copy.outerHTML, given[1]);
    }
    case "rows": {
      const [names, most, bytes, from = 0] = given;
      if (elements.some(hasTyped)) return { masked: true };
      const rows = [];
      let left = bytes - 2;
      for (const one of elements.slice(from, from + most)) {
        const row = { text: textOf(one), attributes: Object.fromEntries(names.map((name) => [name, one.getAttribute(name)])) };
        left -= new TextEncoder().encode(JSON.stringify(row)).length + 1;
        if (left < 0) break;
        rows.push(row);
      }
      return { rows, cut: from + rows.length < elements.length };
    }
  }
}`;
