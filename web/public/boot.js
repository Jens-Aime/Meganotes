// Runs before the app itself. If the app doesn't arrive (bad Wi-Fi, Safari dropping a request
// while it reloads), the page would stay white for good: load once more, then offer a button.
(function () {
  var KEY = "meganotes.boot";
  var done = false;
  function empty() {
    var root = document.getElementById("root");
    return !!root && !root.firstChild;
  }
  function rescue(slow) {
    if (done || !empty()) return;
    done = true;
    if (slow === true) return offer("Das dauert länger als sonst.");
    var last = 0;
    try {
      last = Number(sessionStorage.getItem(KEY)) || 0;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch (e) {
      last = Date.now(); // without a memory of it this could go on forever
    }
    if (Date.now() - last > 30000) return void setTimeout(function () { location.reload(); }, 700);
    offer(navigator.onLine ? "Meganotes konnte nicht geladen werden." : "Keine Verbindung.");
  }
  function offer(why) {
    var box = document.createElement("div");
    box.className = "boot-failed";
    var text = document.createElement("p");
    text.textContent = why;
    var button = document.createElement("button");
    button.textContent = "Neu laden";
    button.onclick = function () { location.reload(); };
    box.append(text, button);
    box.setAttribute("style", "display:grid;gap:16px;justify-items:center;margin-top:30vh;font:17px -apple-system,sans-serif");
    button.setAttribute("style", "padding:12px 22px;border:0;border-radius:12px;background:#4a5bd4;color:#fff;font:inherit");
    document.getElementById("root").append(box);
  }
  // only the app itself counts; errors of files don't bubble
  addEventListener("error", function (e) {
    var t = e.target;
    if (t && t.tagName === "SCRIPT" && t.type === "module") document.readyState === "loading" ? addEventListener("DOMContentLoaded", function () { rescue(); }) : rescue();
  }, true);
  // … or it is still on its way: loading goes on behind the button, and the app takes its place
  setTimeout(function () { rescue(true); }, 15000);
})();
