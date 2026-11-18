/* uni-bot — live bridge adapter (loaded after app.js by the integration slice).
   Calls the loopback server's /api/* endpoints and translates its response
   shapes into the frozen window.UniBotBridge shapes that app.js consumes.
   No credentials live in browser code. Network errors never throw uncaught. */
(function () {
  "use strict";

  var mock = window.UniBotBridge; // the mock installed by app.js — kept for fallback
  var BASE = String(window.UNIBOT_API_BASE || "").replace(/\/+$/, "");

  async function post(path, body) {
    var options = {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store"
    };
    if (body !== undefined) options.body = JSON.stringify(body);
    var response = await fetch(BASE + path, options);
    if (!response.ok) {
      var detail = "";
      try { detail = (await response.json()).error || ""; } catch (ignored) { /* noop */ }
      throw new Error("api " + path + " -> " + response.status + (detail ? ": " + detail : ""));
    }
    return response.json();
  }

  function citeLabel(citation) {
    var path = String((citation && citation.path) || "").trim();
    var locator = String((citation && citation.locator) || "").trim();
    if (/^\d{1,2}:\d{2}$/.test(locator)) return "[" + locator + "]";
    if (path && locator) return "[" + path + ":" + locator + "]";
    return "[" + (path || locator) + "]";
  }

  function askFromServer(data) {
    var citations = Array.isArray(data.citations) ? data.citations : [];
    var leads = citations.map(function (citation) {
      var path = String((citation && citation.path) || "");
      var locator = citation && citation.locator ? ":" + citation.locator : "";
      return { label: citeLabel(citation), source: path + locator };
    });
    return {
      answer: String(data.answer || ""),
      leads: leads,
      fallback: !data.grounded
    };
  }

  function failed(message) {
    return { answer: message, leads: [], fallback: true, error: message };
  }

  var live = {
    // -> { answer, leads: [{label, source}], fallback }
    async ask(question) {
      try {
        return askFromServer(await post("/api/ask", { question: String(question || "") }));
      } catch (error) {
        return failed("uni bot backend unavailable — " + error.message);
      }
    },

    // -> { fetchedAt, status: "fresh" | "stale", actions: [{due, course, title, source}] }
    async brief() {
      try {
        var data = await post("/api/brief", {});
        var status = String(data.status || "").toLowerCase();
        if (status !== "fresh" && status !== "stale") status = "stale";
        return {
          fetchedAt: String(data.fetchedAt || "--:--"),
          status: status,
          actions: Array.isArray(data.actions) ? data.actions : []
        };
      } catch (error) {
        return {
          fetchedAt: "--:--",
          status: "stale",
          actions: [],
          error: "uni bot backend unavailable — " + error.message
        };
      }
    },

    // -> { ok, auth: "ok" | "expired", canvas: "read-only", checks: string[] }
    async doctor() {
      try {
        var data = await post("/api/doctor", {});
        var checks = (Array.isArray(data.checks) ? data.checks : []).map(function (check) {
          return String((check && check.name) || "check") + (check && check.ok ? "" : " (failed)");
        });
        return {
          ok: String(data.status || "").toUpperCase() === "OK",
          auth: data.authOk ? "ok" : "expired",
          canvas: "read-only",
          checks: checks
        };
      } catch (error) {
        return {
          ok: false,
          auth: "expired",
          canvas: "read-only",
          checks: ["bridge unavailable"],
          error: "uni bot backend unavailable — " + error.message
        };
      }
    }
  };

  window.UniBotBridge = live;
  window.UniBotBridge.mock = mock;
})();
