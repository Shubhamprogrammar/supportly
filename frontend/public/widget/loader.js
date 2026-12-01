/*
 * Supportly chat widget loader. Paste on your site:
 *   <script src="https://YOUR-APP/widget/loader.js" data-key="pk_..." async></script>
 * Optional, before it (signed-in customers, verified at once):
 *   <script>window.SupportWidget = { identity: { email, name, hash } }</script>
 *   where hash = HMAC-SHA256(identitySecret, email), computed on your server.
 * After a customer signs out, so the chat forgets their session (the next person on this
 * computer starts fresh), either render once:
 *   <script>window.SupportWidget = { reset: true }</script>
 * or, more robust, render on every page until the next sign-in a value that is new per sign-out:
 *   <script>window.SupportWidget = { reset: "<id of this sign-out>" }</script>
 *   (each new value resets once; repeating it does nothing).
 */
(function () {
  if (window.__supportlyLoaded) return;
  window.__supportlyLoaded = true;
  var script = document.currentScript || document.querySelector('script[data-key][src*="/widget/loader.js"]');
  if (!script) return;
  var key = script.getAttribute("data-key");
  var origin = new URL(script.src).origin;
  if (!key) return console.warn("[supportly] data-key is missing on the loader script");

  // A sign-out is remembered on this site until the chat next opens (it may be pages later).
  var settings = window.SupportWidget || {};
  var resetKey = "supportly:reset:" + key;
  function storage(fn) { try { return fn(window.localStorage); } catch { return null; } }
  var seenKey = "supportly:reset-seen:" + key;
  if (settings.reset === true) {
    storage(function (s) { s.setItem(resetKey, "1"); });
  } else if (typeof settings.reset === "string" && settings.reset) {
    storage(function (s) {
      if (s.getItem(seenKey) !== settings.reset) {
        s.setItem(seenKey, settings.reset);
        s.setItem(resetKey, "1");
      }
    });
  } else if (settings.identity) {
    storage(function (s) { s.removeItem(resetKey); });
  }

  fetch(origin + "/api/v1/widget/config?key=" + encodeURIComponent(key))
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(start)
    .catch(function (e) { console.warn("[supportly] widget not loaded", e); });

  function start(cfg) {
    var w = cfg.widget || {};
    var color = /^#[0-9a-f]{6}$/i.test(w.color) ? w.color : "#4f46e5";
    var side = w.position === "left" ? "left" : "right";

    var launcher = document.createElement("button");
    launcher.type = "button";
    launcher.setAttribute("aria-label", w.launcherText || "Chat with us");
    launcher.style.cssText = "position:fixed;bottom:20px;" + side + ":20px;z-index:2147483646;display:flex;align-items:center;gap:8px;padding:12px 18px;border:0;border-radius:999px;background:" + color + ";color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.18);cursor:pointer";
    launcher.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    launcher.appendChild(document.createTextNode(w.launcherText || "Chat with us"));

    var frame = document.createElement("iframe");
    frame.title = (cfg.assistantName || "Support") + " chat";
    frame.allow = "microphone";
    frame.style.cssText = "position:fixed;bottom:84px;" + side + ":20px;z-index:2147483647;width:380px;height:600px;max-height:calc(100vh - 110px);max-width:calc(100vw - 40px);border:0;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.22);background:#fff;display:none";

    var open = false;
    var loaded = false;
    function toggle(next) {
      open = typeof next === "boolean" ? next : !open;
      if (open && !loaded) {
        frame.src = origin + "/widget/" + encodeURIComponent(key);
        loaded = true;
      }
      frame.style.display = open ? "block" : "none";
    }
    launcher.addEventListener("click", function () { toggle(); });

    window.addEventListener("message", function (event) {
      if (event.source !== frame.contentWindow || event.origin !== origin) return;
      var data = event.data || {};
      if (data.type === "supportly:ready") {
        var identity = (window.SupportWidget && window.SupportWidget.identity) || null;
        var reset = storage(function (s) { return s.getItem(resetKey) === "1"; }) === true;
        frame.contentWindow.postMessage({ type: "supportly:config", identity: identity, reset: reset }, origin);
        if (reset) storage(function (s) { s.removeItem(resetKey); });
      } else if (data.type === "supportly:close") {
        toggle(false);
      }
    });

    window.SupportWidget = Object.assign(window.SupportWidget || {}, {
      open: function () { toggle(true); },
      close: function () { toggle(false); },
    });
    document.body.appendChild(frame);
    document.body.appendChild(launcher);
  }
})();
