/* Bet Lab — Live vs Pregame analytics breakdown (Nov 15, 2026).
 *
 * Adds one panel to the Analytics view: a metric table comparing
 * Pregame vs Live (Total Bets, Wins, Losses, Win Rate, Total Wagered,
 * Net Profit, ROI) with All / Pregame Only / Live Only filters.
 * Classification comes from the app's timingOf() — a ticket with no
 * timing recorded is UNKNOWN and is never folded into Pregame; when
 * unclassified tickets exist, an Unknown column appears so nothing
 * silently vanishes. Net profit uses the app's settledNet(), which is
 * cash-out aware (actual payouts, never potential winnings).
 */
(function () {
  "use strict";
  var scope = "all"; // all | pregame | live
  var lastSig = "";

  function $(id) { return document.getElementById(id); }
  function store() { try { return Array.isArray(bets) ? bets : []; } catch (e) { return []; } }
  function moneyFmt(n) {
    try { return money(n); } catch (e) {
      return "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
  }
  function timingOfLocal(b) {
    try { if (typeof timingOf === "function") return timingOf(b); } catch (e) {}
    if (b.timing === "live" || b.timing === "pregame") return b.timing;
    if (b.liveBet === true || String(b.betType || "").toLowerCase() === "live") return "live";
    if (b.liveBet === false || String(b.betType || "").toLowerCase() === "pregame") return "pregame";
    return "unknown";
  }
  function netOf(b) {
    try { if (typeof settledNet === "function") return settledNet(b); } catch (e) {}
    var stake = Number(b.stake) || 0;
    if (b.status === "Won") { var p = Number(b.payout) || 0; return p - stake; }
    if (b.status === "Lost") return -stake;
    return 0;
  }
  function groupStats(arr) {
    var wins = arr.filter(function (b) { return b.status === "Won"; });
    var losses = arr.filter(function (b) { return b.status === "Lost"; });
    var settled = wins.concat(losses);
    var wagered = arr.filter(function (b) { return b.status !== "Void"; }).reduce(function (s, b) { return s + (Number(b.stake) || 0); }, 0);
    var settledStake = settled.reduce(function (s, b) { return s + (Number(b.stake) || 0); }, 0);
    var net = settled.reduce(function (s, b) { return s + netOf(b); }, 0);
    return {
      total: arr.length, wins: wins.length, losses: losses.length,
      winRate: settled.length ? (100 * wins.length / settled.length) : null,
      wagered: wagered, net: net,
      roi: settledStake ? (100 * net / settledStake) : null
    };
  }
  function signature() {
    return store().map(function (b) {
      return [b.id, b.status, timingOfLocal(b), b.stake, b.payout, Array.isArray(b.cashOuts) ? b.cashOuts.length : 0].join(":");
    }).join("|") + "#" + scope;
  }

  function ensurePanel() {
    var page = $("analyticsPage");
    if (!page) return null;
    var panel = $("blTimingPanel");
    if (panel) return panel;
    panel = document.createElement("div");
    panel.className = "panel";
    panel.id = "blTimingPanel";
    panel.style.cssText = "padding:15px;margin:12px 0";
    var booksPanel = null;
    var books = $("analyticsBooks");
    if (books) { var p = books.parentElement; while (p && p !== page && !(p.classList && p.classList.contains("panel"))) p = p.parentElement; if (p && p !== page) booksPanel = p; }
    if (booksPanel && booksPanel.parentElement === page) page.insertBefore(panel, booksPanel);
    else page.append(panel);
    return panel;
  }

  function render() {
    var panel = ensurePanel();
    if (!panel) return;
    var all = store();
    var groups = {
      pregame: groupStats(all.filter(function (b) { return timingOfLocal(b) === "pregame"; })),
      live: groupStats(all.filter(function (b) { return timingOfLocal(b) === "live"; })),
      unknown: groupStats(all.filter(function (b) { return timingOfLocal(b) === "unknown"; }))
    };
    var cols = [];
    if (scope === "all" || scope === "pregame") cols.push(["pregame", "Pregame"]);
    if (scope === "all" || scope === "live") cols.push(["live", "Live"]);
    if (scope === "all" && groups.unknown.total > 0) cols.push(["unknown", "Unknown"]);

    panel.replaceChildren();
    var h = document.createElement("h3"); h.textContent = "Live vs Pregame — full breakdown";
    panel.append(h);
    var filters = document.createElement("div"); filters.className = "bl-timing-filters";
    [["all", "All Bets"], ["pregame", "Pregame Only"], ["live", "Live Only"]].forEach(function (pair) {
      var btn = document.createElement("button");
      btn.type = "button"; btn.textContent = pair[1];
      btn.className = "bl-timing-filter" + (scope === pair[0] ? " active" : "");
      btn.dataset.scope = pair[0];
      btn.addEventListener("click", function () { scope = pair[0]; lastSig = ""; render(); });
      filters.append(btn);
    });
    panel.append(filters);

    var table = document.createElement("table"); table.className = "bl-timing-table"; table.id = "blTimingTable";
    var thead = document.createElement("thead");
    var hr = document.createElement("tr");
    var th0 = document.createElement("th"); th0.textContent = "Metric"; hr.append(th0);
    cols.forEach(function (c) { var th = document.createElement("th"); th.textContent = c[1]; hr.append(th); });
    thead.append(hr); table.append(thead);
    var tbody = document.createElement("tbody");
    function fmtPct(v) { return v == null ? "—" : v.toFixed(1) + "%"; }
    var rows = [
      ["Total Bets", function (g) { return String(g.total); }],
      ["Wins", function (g) { return String(g.wins); }],
      ["Losses", function (g) { return String(g.losses); }],
      ["Win Rate", function (g) { return fmtPct(g.winRate); }],
      ["Total Wagered", function (g) { return moneyFmt(g.wagered); }],
      ["Net Profit", function (g) { return moneyFmt(g.net); }],
      ["ROI", function (g) { return fmtPct(g.roi); }]
    ];
    rows.forEach(function (r) {
      var tr = document.createElement("tr");
      var td = document.createElement("td"); td.textContent = r[0]; tr.append(td);
      cols.forEach(function (c) { var cell = document.createElement("td"); cell.textContent = r[1](groups[c[0]]); tr.append(cell); });
      tbody.append(tr);
    });
    table.append(tbody);
    panel.append(table);
    if (groups.unknown.total > 0) {
      var note = document.createElement("p"); note.className = "bl-timing-note";
      note.textContent = groups.unknown.total + " ticket" + (groups.unknown.total === 1 ? " is" : "s are") + " unclassified (Unknown timing) — open a ticket's Edit screen and set Pregame or Live to classify it. Unclassified tickets are never counted as pregame.";
      panel.append(note);
    }
    lastSig = signature();
  }

  function tick() {
    var page = $("analyticsPage");
    if (!page || page.hidden) return;
    if (signature() !== lastSig) render();
  }
  function init() {
    document.addEventListener("betlab-board-rendered", tick);
    window.setInterval(tick, 1500);
  }
  window.BetLabTiming = { render: render, timingOf: timingOfLocal, groupStats: groupStats };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
