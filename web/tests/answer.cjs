/**
 * Answers the app's own short questions (src/ui/ask.tsx) as soon as they appear.
 * fn(text, typed) returns what to type, false to cancel or anything else for "yes".
 */
module.exports = async function answer(p, fn = () => true) {
  await p.exposeFunction("__answer", (text, typed) => fn(text, typed) ?? true);
  const watch = () => {
    let busy = false;
    setInterval(async () => {
      const q = document.querySelector(".question");
      if (!q || busy) return;
      busy = true;
      const input = q.querySelector("input");
      const a = await window.__answer([q.querySelector("h2")?.textContent, q.querySelector("p")?.textContent].join("\n"), !!input);
      if (input && typeof a === "string") {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, a);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 30));
      }
      const buttons = q.querySelectorAll("button");
      (a === false ? buttons[0] : buttons[buttons.length - 1]).click();
      for (let i = 0; i < 40 && q.isConnected; i++) await new Promise((r) => setTimeout(r, 10));
      busy = false;
    }, 40);
  };
  await p.addInitScript(watch);
  await p.evaluate(watch);
};
