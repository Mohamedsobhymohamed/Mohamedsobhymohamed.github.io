/* ==========================================================================
   Portfolio chat widget
   Plain JavaScript, no build step, no dependencies.
   Drop chat-widget.css and chat-widget.js into the repo and add the two lines
   from snippet.html before </body>.
   ========================================================================== */

(function () {
  "use strict";

  /* ---------------------------------------------------------------------
     1. THE ONE THING TO EDIT: your Worker URL.
        It is the address Cloudflare printed when you deployed, plus /chat.
        Example: "https://portfolio-chat.mohamedsaker.workers.dev/chat"
     --------------------------------------------------------------------- */
  var WORKER_URL = "https://portfolio-chat.mohamedsaker162002.workers.dev/chat";

  /* The avatar mark used in the button and the header: an inline shield, so
     there is no image request and it stays crisp at both sizes. */
  var MARK =
    '<svg class="msc-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2 19 6v5.7c0 4-2.9 7.5-7 8.9-4.1-1.4-7-4.9-7-8.9V6l7-2.8z"/></svg>';

  /* --------------------------------------------------------------------- */

  var STORAGE_KEY = "ms-portfolio-chat-v1";
  var MAX_STORED = 40; // messages kept in localStorage
  var MAX_SENT = 10; // messages sent to the Worker per turn
  var EMAIL = "mohamedsaker162002@gmail.com";

  var GREETING =
    "Hi, I'm Mohamed's assistant. Ask me about his penetration testing work, projects, tools or background.";
  var STARTERS = [
    "What does Mohamed do?",
    "Tell me about the Deutsch Elite project",
    "Which tools does he use?"
  ];
  var FALLBACK_ERROR =
    "Something went wrong on my end. You can email Mohamed at " + EMAIL + ".";
  var NOT_CONNECTED =
    "This chat is not connected yet. Email Mohamed at " + EMAIL + " in the meantime.";

  var history = [];
  var busy = false;
  var open = false;

  /* ---------- DOM ---------- */
  var root = document.createElement("div");
  root.className = "msc-root";
  root.innerHTML = [
    '<button class="msc-launcher" type="button" aria-label="Ask about Mohamed" aria-expanded="false" aria-controls="msc-panel">',
    MARK,
    "</button>",
    '<span class="msc-hint" aria-hidden="true">Hey, I\'m Mohamed\'s AI assistant</span>',
    '<div class="msc-panel" id="msc-panel" role="dialog" aria-modal="false" aria-label="Chat about Mohamed" hidden>',
    '<div class="msc-header">',
    '<div class="msc-id">',
    '<span class="msc-avatar" aria-hidden="true">' + MARK + "</span>",
    '<span class="msc-id-text">',
    '<span class="msc-title">Ask about Mohamed</span>',
    '<span class="msc-sub">AI assistant</span>',
    "</span>",
    "</div>",
    '<div class="msc-actions">',
    '<button class="msc-icon" type="button" data-act="clear" aria-label="Clear conversation" title="Clear conversation">',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg>',
    "</button>",
    '<button class="msc-icon" type="button" data-act="close" aria-label="Close chat" title="Close">',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    "</button>",
    "</div>",
    "</div>",
    '<div class="msc-messages" id="msc-messages" role="log" aria-live="polite" aria-relevant="additions text" aria-label="Conversation"></div>',
    '<form class="msc-composer">',
    '<input class="msc-input" type="text" maxlength="500" placeholder="Ask about his work..." aria-label="Your message" autocomplete="off" />',
    '<button class="msc-send" type="submit" aria-label="Send message" disabled>',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>',
    "</button>",
    "</form>",
    '<p class="msc-note">AI assistant, may make mistakes. Email <a href="mailto:' + EMAIL + '">Mohamed</a> for anything official.</p>',
    "</div>"
  ].join("");

  document.body.appendChild(root);

  var launcher = root.querySelector(".msc-launcher");
  var panel = root.querySelector(".msc-panel");
  var messages = root.querySelector(".msc-messages");
  var form = root.querySelector(".msc-composer");
  var input = root.querySelector(".msc-input");
  var sendBtn = root.querySelector(".msc-send");
  var clearBtn = root.querySelector('[data-act="clear"]');
  var closeBtn = root.querySelector('[data-act="close"]');

  /* ---------- Storage ---------- */
  function loadHistory() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(function (m) {
        return m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string";
      });
    } catch (err) {
      return [];
    }
  }

  function saveHistory() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(-MAX_STORED)));
    } catch (err) {
      /* private mode or a full quota - the chat still works without storage */
    }
  }

  /* ---------- Plain text safety net ----------
     The prompt already forbids Markdown, but if a stray heading, bold marker,
     table row or bullet slips through it is stripped here rather than shown to
     a visitor. No Markdown renderer: everything is inserted as text. */
  function plain(text) {
    return String(text)
      .replace(/^[ \t]*[-\s:|]{3,}[ \t]*$/gm, "") // table separator rows
      .replace(/^[ \t]*#{1,6}[ \t]*/gm, "") // headings
      .replace(/\*\*|__/g, "") // bold
      .replace(/`{1,3}/g, "") // code ticks
      .replace(/^[ \t]*[-*+][ \t]+/gm, "") // bullets
      .replace(/\|/g, " ") // table pipes
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /* ---------- Rendering ---------- */
  function scrollToEnd() {
    messages.scrollTop = messages.scrollHeight;
  }

  function addBubble(role, text) {
    var el = document.createElement("div");
    el.className = "msc-msg msc-" + role;
    el.textContent = text;
    messages.appendChild(el);
    scrollToEnd();
    return el;
  }

  function addThinking() {
    var el = document.createElement("div");
    el.className = "msc-thinking";
    el.innerHTML = '<span class="msc-spinner" aria-hidden="true"></span><span>Thinking...</span>';
    messages.appendChild(el);
    scrollToEnd();
    return el;
  }

  function renderChips() {
    if (messages.querySelector(".msc-chips")) return;
    var wrap = document.createElement("div");
    wrap.className = "msc-chips";
    STARTERS.forEach(function (q) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "msc-chip";
      b.textContent = q;
      b.addEventListener("click", function () {
        if (busy) return;
        send(q);
      });
      wrap.appendChild(b);
    });
    messages.appendChild(wrap);
    scrollToEnd();
  }

  function showGreeting() {
    addBubble("assistant", GREETING);
    renderChips();
  }

  function renderHistory() {
    messages.innerHTML = "";
    if (!history.length) {
      showGreeting();
      return;
    }
    history.forEach(function (m) {
      addBubble(m.role, m.content);
    });
  }

  /* ---------- Panel ---------- */
  function setOpen(next) {
    open = next;
    panel.hidden = !next;
    launcher.setAttribute("aria-expanded", next ? "true" : "false");
    launcher.setAttribute("aria-label", next ? "Close chat about Mohamed" : "Ask about Mohamed");
    if (next) {
      scrollToEnd();
      window.setTimeout(function () {
        input.focus();
      }, 30);
    }
  }

  launcher.addEventListener("click", function () {
    setOpen(!open);
  });

  closeBtn.addEventListener("click", function () {
    setOpen(false);
    launcher.focus();
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && open) {
      setOpen(false);
      launcher.focus();
    }
  });

  clearBtn.addEventListener("click", function () {
    if (busy) return;
    history = [];
    saveHistory();
    messages.innerHTML = "";
    showGreeting();
    input.focus();
  });

  /* ---------- Composer ---------- */
  function syncSend() {
    sendBtn.disabled = busy || input.value.trim().length === 0;
  }

  input.addEventListener("input", syncSend);

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || busy) return;
    input.value = "";
    syncSend();
    send(text);
  });

  /* ---------- Talking to the Worker ---------- */
  function isConfigured() {
    return WORKER_URL.indexOf("YOUR-SUBDOMAIN") === -1 && /^https?:\/\//.test(WORKER_URL);
  }

  function send(text) {
    if (busy) return;
    busy = true;
    syncSend();

    var chips = messages.querySelector(".msc-chips");
    if (chips) chips.remove();

    history.push({ role: "user", content: text });
    addBubble("user", text);
    var thinking = addThinking();
    var bubble = null;
    var answer = "";

    function fail(message) {
      if (thinking && thinking.parentNode) thinking.remove();
      thinking = null;
      addBubble("assistant", message);
      busy = false;
      syncSend();
    }

    function write(chunk) {
      answer += chunk;
      var text = plain(answer);
      if (!text) return;
      if (!bubble) {
        if (thinking && thinking.parentNode) thinking.remove();
        thinking = null;
        bubble = addBubble("assistant", text);
      } else {
        bubble.textContent = text;
        scrollToEnd();
      }
    }

    function finish() {
      if (thinking && thinking.parentNode) thinking.remove();
      thinking = null;
      var text = plain(answer);
      if (!text) {
        if (bubble && bubble.parentNode) bubble.remove();
        fail(FALLBACK_ERROR);
        return;
      }
      if (!bubble) bubble = addBubble("assistant", text);
      else bubble.textContent = text;
      history.push({ role: "assistant", content: text });
      saveHistory();
      busy = false;
      syncSend();
    }

    if (!isConfigured()) {
      fail(NOT_CONNECTED);
      return;
    }

    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller
      ? window.setTimeout(function () {
          controller.abort();
        }, 30000)
      : null;

    fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history.slice(-MAX_SENT) }),
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) {
        var type = res.headers.get("content-type") || "";
        if (!res.ok) {
          return res
            .json()
            .catch(function () {
              return {};
            })
            .then(function (data) {
              throw new Error(data && data.message ? data.message : FALLBACK_ERROR);
            });
        }
        if (type.indexOf("text/event-stream") === -1 || !res.body || !res.body.getReader) {
          return res.json().then(function (data) {
            write(data.reply || "");
            finish();
          });
        }
        return readStream(res);
      })
      .catch(function (err) {
        var message = err && err.message ? err.message : FALLBACK_ERROR;
        if (err && err.name === "AbortError") message = FALLBACK_ERROR;
        fail(message);
      })
      .then(function () {
        if (timer) window.clearTimeout(timer);
      });

    function readStream(res) {
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buffer = "";

      function pump() {
        return reader.read().then(function (result) {
          if (result.done) {
            finish();
            return;
          }
          buffer += decoder.decode(result.value, { stream: true });
          var lines = buffer.split("\n");
          buffer = lines.pop() || "";
          lines.forEach(function (line) {
            if (line.indexOf("data:") !== 0) return;
            var payload = line.slice(5).trim();
            if (!payload) return;
            var event;
            try {
              event = JSON.parse(payload);
            } catch (err) {
              return;
            }
            if (event.delta) write(event.delta);
          });
          return pump();
        });
      }

      return pump();
    }
  }

  /* ---------- Start ---------- */
  history = loadHistory();
  renderHistory();
  syncSend();
})();
