/* uni-bot — plain browser UI + mock bridge.
   Slice 1: all data is local and deterministic. Swap window.UniBotBridge in
   slice 2 without touching any rendering code below. No credentials live here. */
(function () {
  "use strict";

  /* ── bot definitions (exact order, colour, role, activity) ──────── */
  const BOTS = [
    {
      id: "conductor",
      name: "Conductor",
      color: "#e17c51",
      role: "Briefs & Course Lead",
      time: "7:30 AM",
      activity: "07:30 brief ready. 5 deadlines inside 7d, 1 flagged…"
    },
    {
      id: "frontend",
      name: "Frontend",
      color: "#62a5ea",
      role: "Zoom & Slide Ingest",
      time: "7:12 AM",
      activity: "wk07 lecture keyframes ocr'd. 14 slides filed to 48521…"
    },
    {
      id: "copy",
      name: "Copy",
      color: "#dd6b95",
      role: "Q&A & Study Notes",
      time: "6:48 AM",
      activity: "drafted 48521 cornell sheet. 12 source quotes linked…"
    },
    {
      id: "tests",
      name: "Tests",
      color: "#6fcbbf",
      role: "Grounding & Doctor",
      time: "6:30 AM",
      activity: "verified 18/18 citations. doctor green, canvas auth ok."
    }
  ];

  /* Deterministic, due-date ordered brief. At most five actions. */
  const BRIEF_ACTIONS = [
    { due: "2026-11-20", course: "48521", title: "week 07 problem sheet", source: "inbox/2026-11-19-brief.md:12" },
    { due: "2026-11-21", course: "48521", title: "thevenin lab prep", source: "inbox/2026-11-19-brief.md:15" },
    { due: "2026-11-22", course: "38321", title: "assignment 2 draft", source: "inbox/2026-11-19-brief.md:18" },
    { due: "2026-11-24", course: "48521", title: "wk07 lecture keyframes", source: "inbox/2026-11-19-brief.md:21" },
    { due: "2026-11-25", course: "12131", title: "cornell sheet review", source: "inbox/2026-11-19-brief.md:24", stale: true }
  ];

  /* Citation chips are always [path:line] or [MM:SS]. */
  const CITE_RE = /\[[^\]\n]+:\d+\]|\[\d{1,2}:\d{2}\]/;

  const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return HTML_ESCAPES[c];
    });
  }

  function citeChip(label, source) {
    return '<button type="button" class="chip chip--cite" data-source="' +
      escapeHtml(source || "") + '">' + escapeHtml(label) + "</button>";
  }

  function briefHtml(brief) {
    const label = brief.status === "stale"
      ? "cached brief from " + escapeHtml(brief.fetchedAt) + " — not a complete live brief."
      : "07:30 brief ready. " + brief.actions.length + " deadlines inside 7d, 1 flagged.";
    const items = brief.actions.map(function (a) {
      return "<li><strong>" + escapeHtml(a.course + " · " + a.due) + "</strong> — " +
        escapeHtml(a.title) + " " +
        citeChip("[" + a.source + "]", a.source + " — " + a.title + " (due " + a.due + ")") +
        (a.stale ? ' <span class="chip chip--stale">STALE · cached</span>' : "") +
        "</li>";
    }).join("");
    const tail = brief.status === "stale"
      ? '<p><span class="chip chip--stale">STALE · fetched ' + escapeHtml(brief.fetchedAt) + "</span></p>"
      : "";
    return "<p>" + label + "</p><ul>" + items + "</ul>" + tail;
  }

  const NOTE_WK07 = "48521_Electrical/markdown/wk07.md:84 — R_th = 4.2 Ω";
  const NOTE_TRANSCRIPT = "48521_Electrical/markdown/wk07-transcript.md [14:22] — slide 9 keyframe";

  /* ── seed threads ───────────────────────────────────────────────── */
  const SEEDS = {
    conductor: [
      { t: "sep", text: "Today 7:30 AM · Australia/Sydney" },
      {
        t: "assistant",
        html: briefHtml({ status: "fresh", fetchedAt: "07:30", actions: BRIEF_ACTIONS }) +
          "<p>i only read canvas. nothing was submitted or written back.</p>"
      }
    ],
    frontend: [
      { t: "sep", text: "Today 7:12 AM · Australia/Sydney" },
      {
        t: "assistant",
        html: "<p>wk07 keyframes ocr'd. 14 slides filed under 48521, transcript first — no full video.</p>" +
          "<p>slide 9 reads R_th = 4.2 Ω " + citeChip("[48521_Electrical/markdown/wk07.md:84]", NOTE_WK07) +
          "; the same point lands at " + citeChip("[14:22]", NOTE_TRANSCRIPT) + ".</p>"
      }
    ],
    copy: [
      { t: "sep", text: "Today 6:48 AM · Australia/Sydney" },
      {
        t: "assistant",
        html: "<p>drafted the 48521 cornell sheet. 12 source quotes linked, each checked against its file.</p>" +
          "<p>key line: R_th = 4.2 Ω " + citeChip("[48521_Electrical/markdown/wk07.md:84]", NOTE_WK07) + ".</p>"
      }
    ],
    tests: [
      { t: "sep", text: "Today 6:30 AM · Australia/Sydney" },
      {
        t: "assistant",
        html: "<p>verified 18/18 citations. doctor green, canvas auth ok. sources read-only, output confined to inbox and course folders.</p>" +
          '<p><span class="chip chip--ok">18/18 CITED</span> <span class="chip chip--ro">CANVAS RO</span></p>'
      }
    ]
  };

  /* Deterministic local run history — seeded only, never fetched or written. */
  const RUN_HISTORY = [
    { date: "Nov 6", time: "7:00 AM", summary: "Archived 38 newsletters, drafted 4 replies, summarised 2 deadlines inside 7 days." },
    { date: "Nov 5", time: "7:00 AM", summary: "Archived 31 newsletters, drafted 3 replies, flagged 1 deadline inside 7 days." },
    { date: "Nov 4", time: "7:00 AM", summary: "Archived 42 newsletters, drafted 6 replies, summarised 3 deadlines inside 7 days." }
  ];

  /* ── runtime state ──────────────────────────────────────────────── */
  const state = {
    activeBot: "conductor",
    doctor: { ok: true, auth: "ok", canvas: "read-only" },
    staleBrief: false,
    messages: [],
    routine: {
      active: true,
      name: "Morning sweep",
      instruction: "Archive yesterday's newsletters, draft replies for anything urgent, and summarise any deadlines inside 7 days.",
      triggers: [{ days: "weekdays", time: "07:00 AM" }]
    }
  };

  const settle = function () {
    return new Promise(function (resolve) { setTimeout(resolve, 60); });
  };

  /* ── the swappable bridge (async mocks) ─────────────────────────── */
  const UniBotBridge = {
    async ask(question) {
      await settle();
      const q = String(question || "").toLowerCase();
      if (/thevenin|r_th|rth|4\.2|resistance/.test(q)) {
        return {
          answer: "lecture 7 gives R_th = 4.2 Ω — matches the local note. no Canvas write.",
          leads: [{ label: "[48521_Electrical/markdown/wk07.md:84]", source: NOTE_WK07 }],
          fallback: false
        };
      }
      if (/zoom|keyframe|slide|recording|lecture 7/.test(q)) {
        return {
          answer: "wk07 transcript resolves at 14:22; slide keyframes ocr'd, full video not fetched.",
          leads: [{ label: "[14:22]", source: NOTE_TRANSCRIPT }],
          fallback: false
        };
      }
      if (/cornell|quote|sheet|study note/.test(q)) {
        return {
          answer: "cornell sheet links 12 verified quotes; the R_th line is cited to wk07.",
          leads: [{ label: "[48521_Electrical/markdown/wk07.md:84]", source: NOTE_WK07 }],
          fallback: false
        };
      }
      return {
        answer: "no local evidence found — check Canvas?",
        leads: [],
        fallback: true
      };
    },

    async brief() {
      await settle();
      return {
        fetchedAt: "07:30",
        status: state.staleBrief ? "stale" : "fresh",
        actions: BRIEF_ACTIONS.slice(0, 5)
      };
    },

    async doctor() {
      await settle();
      return {
        ok: state.doctor.auth === "ok",
        auth: state.doctor.auth,
        canvas: "read-only",
        checks: ["course map", "cli availability", "inbox access", "canvas auth", "timer freshness"]
      };
    }
  };

  /* ── rendering ──────────────────────────────────────────────────── */
  function scrollBottom() {
    const stream = document.getElementById("stream");
    if (stream) stream.scrollTop = stream.scrollHeight;
  }

  function renderThread() {
    const root = document.getElementById("thread");
    if (!root) return;
    root.textContent = "";
    state.messages.forEach(function (m) {
      if (m.t === "sep") {
        const sep = document.createElement("div");
        sep.className = "date-sep";
        sep.textContent = m.text;
        root.appendChild(sep);
        return;
      }
      const row = document.createElement("div");
      row.className = "msg msg--" + (m.t === "user" ? "user" : "assistant");
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      bubble.innerHTML = m.t === "user"
        ? "<p>" + escapeHtml(m.text).replace(/\n/g, "<br>") + "</p>"
        : m.html;
      row.appendChild(bubble);
      root.appendChild(row);
    });
    scrollBottom();
  }

  function answerHtml(result) {
    let html = "<p>" + escapeHtml(result.answer) + "</p>";
    const leads = (result.leads || []).filter(function (l) { return CITE_RE.test(l.label); });
    if (leads.length) {
      html += "<p>" + leads.map(function (l) {
        return citeChip(l.label, l.source);
      }).join("") + "</p>";
    }
    if (result.fallback) {
      html += '<p><span class="chip chip--ro">CANVAS RO</span></p>';
    }
    return html;
  }

  function doctorHtml(result) {
    if (result.auth === "expired") {
      return "<p>doctor stopped: canvas auth expired. no writes attempted.</p>" +
        '<p><span class="chip chip--err">AUTH_EXPIRED</span> <span class="chip chip--ro">CANVAS RO</span></p>';
    }
    return "<p>doctor green. course map, cli, inbox and canvas auth ok. read-only enforced.</p>" +
      '<p><span class="chip chip--ok">DOCTOR OK</span> <span class="chip chip--ro">CANVAS RO</span></p>';
  }

  function activeCanvases() {
    const row = document.querySelector('.bot-row[data-bot="' + state.activeBot + '"] canvas[data-sprite]');
    const header = document.querySelector('.header-pill__sprite[data-header-bot="' + state.activeBot + '"]');
    return [row, header].filter(Boolean);
  }

  function setMood(mood) {
    if (!window.Pixels) return;
    activeCanvases().forEach(function (canvas) {
      window.Pixels.setMood(canvas, mood || "");
    });
  }

  function updateHealth(result) {
    const chip = document.getElementById("doctorChip");
    const testsRow = document.querySelector('.bot-row[data-bot="tests"]');
    const expired = result.auth === "expired";
    if (chip) {
      chip.className = expired ? "chip chip--err" : "chip chip--ok";
      chip.textContent = expired ? "AUTH_EXPIRED" : "DOCTOR OK";
    }
    if (testsRow) {
      testsRow.classList.toggle("bot-row--alert", expired);
    }
  }

  /* ── interactions ───────────────────────────────────────────────── */
  function closeDrawer() {
    const rail = document.getElementById("rail");
    const backdrop = document.getElementById("railBackdrop");
    if (rail) rail.classList.remove("is-open");
    if (backdrop) backdrop.classList.remove("is-open");
  }

  function switchBot(id) {
    const bot = BOTS.find(function (b) { return b.id === id; });
    if (!bot) return;
    state.activeBot = id;
    document.querySelectorAll(".bot-row").forEach(function (row) {
      row.classList.toggle("is-active", row.dataset.bot === id);
    });
    document.querySelectorAll(".header-pill__sprite").forEach(function (canvas) {
      canvas.hidden = canvas.dataset.headerBot !== id;
    });
    const name = document.getElementById("headerName");
    const role = document.getElementById("headerRole");
    const input = document.getElementById("composerInput");
    if (name) name.textContent = bot.name;
    if (role) role.textContent = bot.role;
    if (input) input.placeholder = "Message " + bot.name + "...";
    state.messages = (SEEDS[id] || []).map(function (m) { return Object.assign({}, m); });
    renderThread();
    closeDrawer();
  }

  async function sendMessage(text) {
    const question = String(text || "").trim();
    if (!question) return;
    state.messages.push({ t: "user", text: question });
    renderThread();
    setMood("thinking");
    const result = await UniBotBridge.ask(question);
    setMood("outputting");
    state.messages.push({ t: "assistant", html: answerHtml(result) });
    renderThread();
    setTimeout(function () { setMood(""); }, 480);
  }

  function openSource(source) {
    const code = document.getElementById("sourceCode");
    const preview = document.getElementById("sourcePreview");
    if (code) code.textContent = source || "(no source payload)";
    if (preview) preview.classList.add("is-open");
  }

  function closeOverlays() {
    const preview = document.getElementById("sourcePreview");
    const menu = document.getElementById("quickMenu");
    if (preview) preview.classList.remove("is-open");
    if (menu) menu.classList.remove("is-open");
    const toggle = document.getElementById("quickToggle");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
    closeDrawer();
  }

  async function setDemoState(next) {
    if (next === "stale") {
      state.staleBrief = true;
      const brief = await UniBotBridge.brief();
      state.messages.push({ t: "assistant", html: briefHtml(brief) });
    } else if (next === "auth-expired") {
      state.doctor.auth = "expired";
      const result = await UniBotBridge.doctor();
      updateHealth(result);
      state.messages.push({ t: "assistant", html: doctorHtml(result) });
    } else {
      state.staleBrief = false;
      state.doctor.auth = "ok";
      updateHealth({ auth: "ok" });
    }
    renderThread();
  }

  function submitComposer() {
    const input = document.getElementById("composerInput");
    if (!input) return;
    const value = input.value;
    if (!value.trim()) return;
    input.value = "";
    input.style.height = "auto";
    autoGrow(input);
    syncSend();
    sendMessage(value);
  }

  function autoGrow(input) {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  }

  function syncSend() {
    const input = document.getElementById("composerInput");
    const send = document.getElementById("sendBtn");
    if (input && send) send.classList.toggle("is-active", Boolean(input.value.trim()));
  }

  function bind() {
    document.querySelectorAll(".bot-row").forEach(function (row) {
      row.addEventListener("click", function () { switchBot(row.dataset.bot); });
    });

    const form = document.getElementById("composerForm");
    const input = document.getElementById("composerInput");
    const quickToggle = document.getElementById("quickToggle");
    const quickMenu = document.getElementById("quickMenu");
    const preview = document.getElementById("sourcePreview");
    const previewClose = document.getElementById("sourceClose");
    const thread = document.getElementById("thread");
    const drawerToggle = document.getElementById("drawerToggle");
    const backdrop = document.getElementById("railBackdrop");

    if (form) form.addEventListener("submit", function (event) {
      event.preventDefault();
      submitComposer();
    });

    if (input) {
      input.addEventListener("input", function () { autoGrow(input); syncSend(); });
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          submitComposer();
        }
      });
    }

    if (quickToggle && quickMenu) {
      quickToggle.addEventListener("click", function () {
        const open = quickMenu.classList.toggle("is-open");
        quickToggle.setAttribute("aria-expanded", String(open));
      });
    }

    if (quickMenu) quickMenu.addEventListener("click", async function (event) {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      quickMenu.classList.remove("is-open");
      if (quickToggle) quickToggle.setAttribute("aria-expanded", "false");
      if (button.dataset.action === "brief") {
        const brief = await UniBotBridge.brief();
        state.messages.push({ t: "assistant", html: briefHtml(brief) });
        renderThread();
      } else if (button.dataset.action === "doctor") {
        const result = await UniBotBridge.doctor();
        updateHealth(result);
        state.messages.push({ t: "assistant", html: doctorHtml(result) });
        renderThread();
      } else if (button.dataset.action === "zoom") {
        state.messages.push({
          t: "assistant",
          html: "<p>paste the canvas-linked zoom url here. the passcode stays in canvas-cli — never in chat, a brief or a log.</p>"
        });
        renderThread();
        if (input) input.focus();
      }
    });

    if (thread) thread.addEventListener("click", function (event) {
      const chip = event.target.closest(".chip--cite");
      if (chip) openSource(chip.dataset.source);
    });

    if (previewClose) previewClose.addEventListener("click", function () {
      if (preview) preview.classList.remove("is-open");
    });
    if (preview) preview.addEventListener("click", function (event) {
      if (event.target === preview) preview.classList.remove("is-open");
    });

    if (drawerToggle) drawerToggle.addEventListener("click", function () {
      const rail = document.getElementById("rail");
      if (rail) rail.classList.add("is-open");
      if (backdrop) backdrop.classList.add("is-open");
    });
    if (backdrop) backdrop.addEventListener("click", closeDrawer);

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeOverlays();
    });
  }

  /* ── routine pane: a local control surface, never a write path ──── */
  let routineNoteTimer = null;

  function showSavedLocally() {
    const note = document.getElementById("routineNote");
    if (!note) return;
    note.textContent = "saved locally";
    if (routineNoteTimer) clearTimeout(routineNoteTimer);
    routineNoteTimer = setTimeout(function () {
      note.textContent = "";
      routineNoteTimer = null;
    }, 2400);
  }

  function setRoutineOpen(open) {
    const pane = document.getElementById("routine");
    const backdrop = document.getElementById("routineBackdrop");
    const toggle = document.getElementById("routineToggle");
    if (pane) pane.classList.toggle("is-open", Boolean(open));
    if (backdrop) backdrop.classList.toggle("is-open", Boolean(open));
    if (toggle) toggle.setAttribute("aria-expanded", String(Boolean(open)));
    if (open) {
      const close = document.getElementById("routineClose");
      if (close) close.focus();
    }
  }

  function closeRoutine() { setRoutineOpen(false); }

  function selectRun(index) {
    const entry = RUN_HISTORY[index];
    const detail = document.getElementById("runDetail");
    if (!entry || !detail) return;
    detail.textContent = entry.date + ", " + entry.time + " — " + entry.summary;
    document.querySelectorAll(".run-row").forEach(function (row) {
      row.classList.toggle("is-selected", Number(row.dataset.run) === index);
    });
  }

  function collectRoutineForm() {
    const name = document.getElementById("routineName");
    const instruction = document.getElementById("routineInstruction");
    const active = document.getElementById("routineActive");
    if (name) state.routine.name = name.value;
    if (instruction) state.routine.instruction = instruction.value;
    if (active) state.routine.active = Boolean(active.checked);
    state.routine.triggers = Array.prototype.map.call(
      document.querySelectorAll("#triggerList .trigger"),
      function (card) {
        const selects = card.querySelectorAll("select");
        return {
          days: selects[0] ? selects[0].value : "weekdays",
          time: selects[1] ? selects[1].value : "07:00 AM"
        };
      }
    );
  }

  function triggerCardHtml() {
    return '<div class="trigger">' +
      '<div class="trigger__row">' +
        '<span class="trigger__text">Weekdays at 07:00 AM</span>' +
        '<button type="button" class="trigger__remove" aria-label="Remove trigger">&times;</button>' +
      '</div>' +
      '<div class="trigger__controls">' +
        '<select class="field__input trigger__select" aria-label="Days">' +
          '<option value="weekdays" selected>Weekdays</option>' +
          '<option value="daily">Every day</option>' +
          '<option value="monday">Monday</option>' +
          '<option value="friday">Friday</option>' +
        '</select>' +
        '<select class="field__input trigger__select" aria-label="Time">' +
          '<option value="07:00 AM" selected>07:00 AM</option>' +
          '<option value="08:00 AM">08:00 AM</option>' +
          '<option value="06:30 AM">06:30 AM</option>' +
        '</select>' +
      '</div>' +
    '</div>';
  }

  async function runTest() {
    const button = document.getElementById("routineTest");
    if (button) button.disabled = true;
    try {
      const brief = await window.UniBotBridge.brief();
      state.messages.push({ t: "sep", text: "Routine test run · " + state.routine.name });
      state.messages.push({ t: "assistant", html: briefHtml(brief) });
      renderThread();
    } catch (error) {
      state.messages.push({
        t: "assistant",
        html: "<p>test run failed — nothing was saved or scheduled.</p>" +
          '<p><span class="chip chip--ro">LOCAL ONLY</span></p>'
      });
      renderThread();
    } finally {
      if (button) button.disabled = false;
    }
  }

  function bindRoutine() {
    const active = document.getElementById("routineActive");
    const del = document.getElementById("routineDelete");
    const save = document.getElementById("routineSave");
    const test = document.getElementById("routineTest");
    const close = document.getElementById("routineClose");
    const toggle = document.getElementById("routineToggle");
    const backdrop = document.getElementById("routineBackdrop");
    const list = document.getElementById("triggerList");
    const add = document.getElementById("addTrigger");

    if (active) active.addEventListener("change", function () {
      state.routine.active = Boolean(active.checked);
      showSavedLocally();
    });
    if (del) del.addEventListener("click", showSavedLocally);
    if (save) save.addEventListener("click", function () {
      collectRoutineForm();
      showSavedLocally();
    });
    if (test) test.addEventListener("click", function () { runTest(); });

    if (close) close.addEventListener("click", closeRoutine);
    if (toggle) toggle.addEventListener("click", function () {
      const pane = document.getElementById("routine");
      setRoutineOpen(!(pane && pane.classList.contains("is-open")));
    });
    if (backdrop) backdrop.addEventListener("click", closeRoutine);

    if (list) list.addEventListener("click", function (event) {
      const remove = event.target.closest(".trigger__remove");
      if (!remove) return;
      const card = remove.closest(".trigger");
      if (card) card.remove();
      showSavedLocally();
    });
    if (add && list) add.addEventListener("click", function () {
      list.insertAdjacentHTML("beforeend", triggerCardHtml());
      showSavedLocally();
    });

    document.querySelectorAll(".run-row").forEach(function (row) {
      row.addEventListener("click", function () { selectRun(Number(row.dataset.run)); });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeRoutine();
    });
  }

  /* ── public render API (UI stays untouched when bridge is swapped) ─ */
  window.UniBotBridge = UniBotBridge;
  window.UniBot = {
    render: renderThread,
    renderThread: renderThread,
    send: sendMessage,
    switchBot: switchBot,
    setDemoState: setDemoState,
    setHealth: function (auth) {
      state.doctor.auth = auth;
      updateHealth({ auth: auth });
      renderThread();
    },
    bots: BOTS,
    briefActions: BRIEF_ACTIONS,
    citeChip: citeChip,
    escapeHtml: escapeHtml,
    get state() { return state; }
  };

  /* ── init ───────────────────────────────────────────────────────── */
  state.messages = (SEEDS[state.activeBot] || []).map(function (m) { return Object.assign({}, m); });
  renderThread();
  bind();
  bindRoutine();
  syncSend();
})();
