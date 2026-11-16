/* Bet Lab — History view + the one Edit Ticket interface.
 *
 * History shows ALL slips in the app's store (newest first) and every
 * slip opens into the full Edit Ticket editor: book, selection, game,
 * sport, stake, payout, odds, placed date, note, wager type, Result
 * (Open/Won/Lost/Void/Partially Cashed Out), Bet Timing (Pregame /
 * Live / Unknown), partial cash-outs, and an edit history log.
 * Bet Tracker rows and Live Record cards route here via openById().
 *
 * Timing model: the canonical field is `timing` ('live' | 'pregame');
 * saving mirrors it to the legacy `betType` / `liveBet` fields every
 * dashboard/analytics consumer reads. A ticket with NO timing anywhere
 * is Unknown — it is never silently counted as pregame.
 *
 * Cash-out model: `cashOuts` is a list of {at, pct, stakePortion,
 * amount} — amount is the ACTUAL cash received for that portion (never
 * assumed from the percentage). Remaining potential scales with the
 * remaining stake portion. Money math lives in index.html's globals
 * (timingOf / cashOutInfo / receivedFor / settledNet); local fallbacks
 * below mirror them if the globals are unavailable.
 *
 * Every write goes through the app's OWN mechanisms — the same
 * in-memory `bets` array and the global persist() the Bet Tracker's
 * Result dropdown uses — so cloud-sync (which wraps persist) stamps
 * the edit, syncs it to Supabase, and every figure recalculates through
 * renderBets(). No parallel store is introduced.
 *
 * DELETE LIMITATION (known, from TASK-0051): cloud-sync's merge is
 * union / never-delete, so a cloud-backed ticket can return after a
 * local delete; marking it Void retires it for good.
 */
(function () {
  "use strict";
  var STATUSES = ["Open", "Won", "Lost", "Void"];
  var BOOKS = ["DraftKings", "Novig", "FanDuel", "Kalshi", "Polymarket", "Other"];
  var editingId = null;
  var coList = []; // working copy of the open editor's cash-outs

  function $(id) { return document.getElementById(id); }
  function store() { try { return Array.isArray(bets) ? bets : []; } catch (e) { return []; } }
  function moneyFmt(n) {
    try { return money(n); } catch (e) {
      return "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
  }
  function payoutFmt(b) {
    try { var p = payoutFor(b); return p ? moneyFmt(p) : "Not entered"; } catch (e) {
      return b.payout ? moneyFmt(b.payout) : "Not entered";
    }
  }
  function timingOfLocal(b) {
    try { if (typeof timingOf === "function") return timingOf(b); } catch (e) {}
    if (b.timing === "live" || b.timing === "pregame") return b.timing;
    if (b.liveBet === true || String(b.betType || "").toLowerCase() === "live") return "live";
    if (b.liveBet === false || String(b.betType || "").toLowerCase() === "pregame") return "pregame";
    return "unknown";
  }
  function timingLabel(t) { return t === "live" ? "Live" : t === "pregame" ? "Pregame" : "Unknown"; }
  function cashInfo(b, listOverride) {
    var list = listOverride || (Array.isArray(b.cashOuts) ? b.cashOuts : []);
    var stake = Number(b.stake) || 0;
    var portion = 0, received = 0;
    list.forEach(function (c) { portion += Number(c && c.stakePortion) || 0; received += Number(c && c.amount) || 0; });
    var remStake = Math.max(0, stake - portion);
    var remPayout = stake > 0 ? (Number(b.payout) || 0) * remStake / stake : 0;
    return { list: list, portion: portion, received: received, remStake: remStake, remPayout: remPayout, has: list.length > 0 };
  }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function placedRaw(b) { return String(b.placedAt || b.importedAt || ""); }
  function placedLabel(b) {
    var raw = placedRaw(b);
    var d = raw ? new Date(raw) : null;
    if (d && !isNaN(d.getTime())) {
      return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
    }
    return raw || "Date unknown";
  }
  function sortedBets() {
    return store().map(function (b, i) { return { b: b, i: i }; }).sort(function (x, y) {
      var tx = Date.parse(placedRaw(x.b)) || 0, ty = Date.parse(placedRaw(y.b)) || 0;
      if (ty !== tx) return ty - tx;
      return y.i - x.i;
    }).map(function (x) { return x.b; });
  }

  /* ---------------- list ---------------- */
  function render() {
    var list = $("histList"), empty = $("histEmpty"), sub = $("histSub");
    if (!list) return;
    var rows = sortedBets();
    if (sub) sub.textContent = "All saved slips · " + rows.length + (rows.length === 1 ? " slip" : " slips") + " · newest first · tap a slip to view or edit it";
    list.replaceChildren();
    if (empty) empty.hidden = rows.length > 0;
    rows.forEach(function (b) {
      var row = document.createElement("button");
      row.type = "button";
      row.className = "hist-row";
      row.dataset.histId = String(b.id || "");
      var top = document.createElement("div"); top.className = "hist-row-top";
      var sel = document.createElement("span"); sel.className = "hist-row-sel";
      sel.textContent = b.selection || (Array.isArray(b.legs) && b.legs.length ? b.legs.join(" | ") : "Ticket");
      var chip = document.createElement("span");
      var ci = cashInfo(b);
      var st = STATUSES.indexOf(b.status) >= 0 ? b.status : "Open";
      var partial = ci.has && st === "Open";
      chip.className = "hist-chip hist-chip-" + (partial ? "partial" : st.toLowerCase());
      chip.textContent = partial ? "PARTIAL CASH-OUT" : st.toUpperCase();
      top.append(sel, chip);
      var meta = document.createElement("div"); meta.className = "hist-row-meta";
      var t = timingOfLocal(b);
      meta.textContent = [placedLabel(b), b.book || "Other", b.game || "", "Stake " + moneyFmt(b.stake) + " · Payout " + payoutFmt(b), "Timing: " + timingLabel(t) + (t === "unknown" ? " (not classified)" : "")].filter(Boolean).join(" · ");
      row.append(top, meta);
      row.addEventListener("click", function () { openEditor(b); });
      list.append(row);
    });
    var ed = $("histEditor");
    if (ed && !ed.hidden && editingId && !store().some(function (b) { return String(b.id) === editingId; })) closeEditor();
  }

  /* ---------------- editor ---------------- */
  function field(labelText, id, value, attrs) {
    var label = document.createElement("label");
    label.textContent = labelText;
    var input = document.createElement("input");
    input.id = id;
    input.value = value == null ? "" : String(value);
    if (attrs) for (var k in attrs) input.setAttribute(k, attrs[k]);
    label.append(input);
    return label;
  }
  function selectField(labelText, id, options, current) {
    var label = document.createElement("label");
    label.textContent = labelText;
    var select = document.createElement("select");
    select.id = id;
    options.forEach(function (pair) {
      var o = document.createElement("option");
      o.value = pair[0]; o.textContent = pair[1];
      if (pair[0] === current) o.selected = true;
      select.append(o);
    });
    label.append(select);
    return { label: label, select: select };
  }
  function closeEditor() {
    editingId = null;
    coList = [];
    var ed = $("histEditor");
    if (ed) { ed.hidden = true; ed.replaceChildren(); }
  }

  function openEditor(b) {
    var ed = $("histEditor");
    if (!ed) return;
    editingId = String(b.id || "");
    coList = (Array.isArray(b.cashOuts) ? b.cashOuts : []).map(function (c) {
      return { id: c.id, at: c.at, pct: c.pct == null ? null : Number(c.pct), stakePortion: Number(c.stakePortion) || 0, amount: Number(c.amount) || 0 };
    });
    ed.replaceChildren();
    ed.hidden = false;
    var h = document.createElement("h4"); h.textContent = "EDIT TICKET";
    var fields = document.createElement("div"); fields.className = "hist-fields";

    var bookOpts = BOOKS.slice();
    if (b.book && bookOpts.indexOf(b.book) < 0) bookOpts.unshift(b.book);
    var bookSel = selectField("Sportsbook", "histFBook", bookOpts.map(function (x) { return [x, x]; }), b.book || "Other");

    var wagerCurrent = b.wagerType === "straight" ? "straight" : (b.wagerType ? "parlay" : (Array.isArray(b.legs) && b.legs.length > 1 ? "parlay" : "straight"));
    var wagerSel = selectField("Bet Type", "histFWager", [["straight", "Straight"], ["parlay", "Parlay"]], wagerCurrent);

    var timingSel = selectField("Bet Timing", "histFTiming",
      [["pregame", "Pregame"], ["live", "Live (In-Game)"], ["unknown", "Unknown — not classified"]],
      timingOfLocal(b));
    timingSel.label.className = "hist-timing-field";

    var statusCurrent = (cashInfo(b).has && b.status === "Open") ? "Partial" : (STATUSES.indexOf(b.status) >= 0 ? b.status : "Open");
    var statusSel = selectField("Status", "histFStatus",
      [["Open", "Open"], ["Won", "Won"], ["Lost", "Lost"], ["Void", "Void"], ["Partial", "Partially Cashed Out"]],
      statusCurrent);

    fields.append(
      field("Selection", "histFSelection", b.selection || ""),
      field("Game / Matchup", "histFGame", b.game || ""),
      bookSel.label,
      field("Stake ($) — original", "histFStake", b.stake == null ? "" : b.stake, { type: "number", step: "0.01", min: "0" }),
      field("Potential Payout ($)", "histFPayout", b.payout == null ? "" : b.payout, { type: "number", step: "0.01", min: "0" }),
      field("Odds (American)", "histFOdds", b.odds == null ? "" : b.odds, { type: "number", step: "1" }),
      field("Sport", "histFSport", b.sport || ""),
      field("Placed (ISO date/time)", "histFPlaced", placedRaw(b)),
      wagerSel.label,
      statusSel.label,
      timingSel.label
    );
    var noteLabel = document.createElement("label");
    noteLabel.textContent = "Note";
    var note = document.createElement("textarea");
    note.id = "histFNote"; note.rows = 2; note.value = b.note || "";
    noteLabel.append(note);
    fields.append(noteLabel);
    ed.append(h, fields);

    /* ---- actual payout readout ---- */
    var actual = document.createElement("p"); actual.className = "hist-actual"; actual.id = "histFActual";
    ed.append(actual);

    /* ---- partial cash-out panel ---- */
    var coPanel = document.createElement("div"); coPanel.className = "hist-cashout";
    var coH = document.createElement("h5"); coH.textContent = "PARTIAL CASH-OUT";
    var coSummary = document.createElement("div"); coSummary.id = "histCOSummary"; coSummary.className = "hist-co-summary";
    var coEntries = document.createElement("div"); coEntries.id = "histCOEntries"; coEntries.className = "hist-co-entries";
    var coControls = document.createElement("div"); coControls.className = "hist-co-controls";
    var pctBtns = document.createElement("div"); pctBtns.className = "hist-co-pcts";
    [25, 50, 75].forEach(function (p) {
      var btn = document.createElement("button"); btn.type = "button"; btn.className = "hist-btn hist-co-pct"; btn.textContent = p + "%";
      btn.dataset.pct = String(p);
      btn.addEventListener("click", function () { var i = $("histCOPct"); if (i) { i.value = String(p); refreshCO(b); } });
      pctBtns.append(btn);
    });
    var pctField = field("Cash out % of remaining", "histCOPct", "", { type: "number", step: "1", min: "0", max: "100" });
    var portionField = field("…or stake portion ($)", "histCOPortion", "", { type: "number", step: "0.01", min: "0" });
    var amountField = field("Cash received ($) — actual", "histCOAmount", "", { type: "number", step: "0.01", min: "0" });
    var addBtn = document.createElement("button"); addBtn.type = "button"; addBtn.className = "hist-btn hist-btn-save"; addBtn.id = "histCOAdd"; addBtn.textContent = "Add cash-out";
    addBtn.addEventListener("click", function () { addCashOut(b); });
    var coError = document.createElement("p"); coError.id = "histCOError"; coError.className = "hist-co-error";
    coControls.append(pctBtns, pctField, portionField, amountField, addBtn);
    coPanel.append(coH, coSummary, coEntries, coControls, coError);
    ed.append(coPanel);
    if (b.cashOut === true) {
      var legacy = document.createElement("p"); legacy.className = "hist-note";
      legacy.textContent = "This ticket is marked as cashed out (early exit) — its payout above is already the actual amount received.";
      ed.append(legacy);
    }

    /* ---- edit history ---- */
    var logWrap = document.createElement("div"); logWrap.className = "hist-log";
    var logH = document.createElement("h5"); logH.textContent = "EDIT HISTORY";
    logWrap.append(logH);
    var logList = document.createElement("div"); logList.id = "histLogList";
    var log = Array.isArray(b.editLog) ? b.editLog.slice().reverse() : [];
    if (!log.length) {
      var none = document.createElement("p"); none.className = "hist-note"; none.textContent = "No edits recorded yet.";
      logList.append(none);
    }
    log.forEach(function (entry) {
      var p = document.createElement("p"); p.className = "hist-log-entry";
      var when = entry && entry.at ? new Date(entry.at) : null;
      p.textContent = (when && !isNaN(when.getTime()) ? when.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Earlier") + " — " + (entry && entry.changes ? entry.changes : "");
      logList.append(p);
    });
    logWrap.append(logList);
    ed.append(logWrap);

    var actions = document.createElement("div"); actions.className = "hist-actions";
    var save = document.createElement("button"); save.type = "button"; save.className = "hist-btn hist-btn-save"; save.textContent = "Save changes";
    save.addEventListener("click", function () { saveEditor(b); });
    var del = document.createElement("button"); del.type = "button"; del.className = "hist-btn hist-btn-delete"; del.textContent = "Delete ticket";
    del.addEventListener("click", function () { deleteFromEditor(b); });
    var close = document.createElement("button"); close.type = "button"; close.className = "hist-btn hist-btn-close"; close.textContent = "Cancel";
    close.addEventListener("click", closeEditor);
    actions.append(save, del, close);
    var note2 = document.createElement("p"); note2.className = "hist-note";
    note2.textContent = "Saving updates this ticket everywhere and syncs it to your cloud backup when you're signed in. Deleting removes the slip from this device; a slip that is in your cloud backup can return on the next sync — mark it Void to retire a synced slip for good.";
    ed.append(actions, note2);

    ["histFStake", "histFPayout", "histFStatus"].forEach(function (id) {
      var n = $(id); if (n) n.addEventListener("input", function () { refreshCO(b); });
      if (n) n.addEventListener("change", function () { refreshCO(b); });
    });
    refreshCO(b);
    if (ed.scrollIntoView) ed.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function workingTicket(b) {
    var stakeN = $("histFStake"), payoutN = $("histFPayout"), statusN = $("histFStatus");
    var t = {
      stake: stakeN ? (Number(stakeN.value) || 0) : (Number(b.stake) || 0),
      payout: payoutN ? (Number(payoutN.value) || 0) : (Number(b.payout) || 0),
      status: statusN ? (statusN.value === "Partial" ? "Open" : statusN.value) : b.status
    };
    return t;
  }
  function refreshCO(b) {
    var sum = $("histCOSummary"), entries = $("histCOEntries"), actual = $("histFActual");
    if (!sum) return;
    var w = workingTicket(b);
    var ci = cashInfo({ stake: w.stake, payout: w.payout }, coList);
    var lines = [
      ["Original stake", moneyFmt(w.stake)],
      ["Cashed-out stake portion", moneyFmt(ci.portion)],
      ["Cash received", moneyFmt(ci.received)],
      ["Remaining stake", moneyFmt(ci.remStake)],
      ["Remaining potential payout", moneyFmt(ci.remPayout)]
    ];
    if (w.status === "Won") lines.push(["Actual payout received", moneyFmt(ci.has ? ci.received + ci.remPayout : w.payout)], ["Net profit", moneyFmt((ci.has ? ci.received + ci.remPayout : w.payout) - w.stake)]);
    else if (w.status === "Lost") lines.push(["Actual payout received", moneyFmt(ci.received)], ["Net profit", moneyFmt(ci.received - w.stake)]);
    else if (w.status === "Void") lines.push(["Actual payout received", moneyFmt(ci.received)]);
    else lines.push(["Cash received so far", moneyFmt(ci.received)]);
    sum.replaceChildren();
    lines.forEach(function (pair) {
      var row = document.createElement("div"); row.className = "hist-co-line";
      var a = document.createElement("span"); a.textContent = pair[0];
      var v = document.createElement("strong"); v.textContent = pair[1];
      row.append(a, v); sum.append(row);
    });
    if (actual) {
      actual.textContent = w.status === "Won"
        ? "Actual payout received: " + moneyFmt(ci.has ? ci.received + ci.remPayout : w.payout)
        : w.status === "Lost"
          ? "Actual payout received: " + moneyFmt(ci.received) + " (cash-outs kept; remaining stake lost)"
          : "Actual payout so far: " + moneyFmt(ci.received) + (ci.has ? " · still open on " + moneyFmt(ci.remStake) + " for up to " + moneyFmt(ci.remPayout) : "");
    }
    if (entries) {
      entries.replaceChildren();
      coList.forEach(function (c, idx) {
        var row = document.createElement("div"); row.className = "hist-co-entry";
        var txt = document.createElement("span");
        var when = c.at ? new Date(c.at) : null;
        txt.textContent = (when && !isNaN(when.getTime()) ? when.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Cash-out") +
          " · " + (c.pct != null ? c.pct + "% · " : "") + "portion " + moneyFmt(c.stakePortion) + " → received " + moneyFmt(c.amount);
        var rm = document.createElement("button"); rm.type = "button"; rm.className = "hist-btn hist-btn-delete"; rm.textContent = "Remove";
        rm.addEventListener("click", function () { coList.splice(idx, 1); refreshCO(b); });
        row.append(txt, rm); entries.append(row);
      });
    }
  }
  function addCashOut(b) {
    var err = $("histCOError");
    var w = workingTicket(b);
    var ci = cashInfo({ stake: w.stake, payout: w.payout }, coList);
    var pctVal = $("histCOPct") ? $("histCOPct").value.trim() : "";
    var portionVal = $("histCOPortion") ? $("histCOPortion").value.trim() : "";
    var amountVal = $("histCOAmount") ? $("histCOAmount").value.trim() : "";
    var amount = Number(amountVal);
    var portion = null, pct = null;
    if (pctVal !== "") {
      pct = Number(pctVal);
      if (!isFinite(pct) || pct <= 0 || pct > 100) { if (err) err.textContent = "Enter a cash-out percentage between 1 and 100."; return; }
      portion = round2(ci.remStake * pct / 100);
    } else if (portionVal !== "") {
      portion = round2(Number(portionVal));
    }
    if (portion == null || !isFinite(portion) || portion <= 0) { if (err) err.textContent = "Enter a percentage or a stake portion to cash out."; return; }
    if (portion > ci.remStake + 0.001) { if (err) err.textContent = "That portion is more than the remaining stake (" + moneyFmt(ci.remStake) + ")."; return; }
    if (amountVal === "" || !isFinite(amount) || amount < 0) { if (err) err.textContent = "Enter the actual cash amount you received."; return; }
    if (err) err.textContent = "";
    coList.push({ id: "co-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), at: new Date().toISOString(), pct: pct, stakePortion: portion, amount: round2(amount) });
    if ($("histCOPct")) $("histCOPct").value = "";
    if ($("histCOPortion")) $("histCOPortion").value = "";
    if ($("histCOAmount")) $("histCOAmount").value = "";
    refreshCO(b);
  }

  function saveEditor(b) {
    var F = function (id) { var n = $(id); return n ? n.value : ""; };
    var KEYS = ["selection", "game", "book", "stake", "payout", "odds", "sport", "placedAt", "note", "status", "timing", "betType", "liveBet", "wagerType", "cashOuts", "editLog"];
    var prior = {}, had = {};
    KEYS.forEach(function (k) { had[k] = Object.prototype.hasOwnProperty.call(b, k); prior[k] = Array.isArray(b[k]) ? b[k].slice() : b[k]; });

    var newTiming = F("histFTiming") || "unknown";
    var statusVal = F("histFStatus") || b.status;
    var newStatus = statusVal === "Partial" ? "Open" : statusVal;
    var oldTiming = timingOfLocal(b);
    var oldStatusLabel = (cashInfo(b).has && b.status === "Open") ? "Partially Cashed Out" : b.status;
    var changes = [];
    function diff(label, oldV, newV, fmt) {
      var o = fmt ? fmt(oldV) : String(oldV == null ? "" : oldV);
      var n = fmt ? fmt(newV) : String(newV == null ? "" : newV);
      if (o !== n) changes.push(label + " " + o + " → " + n);
    }
    diff("book", b.book || "", F("histFBook").trim());
    diff("selection", b.selection || "", F("histFSelection").trim());
    diff("game", b.game || "", F("histFGame").trim());
    diff("stake", Number(b.stake) || 0, Number(F("histFStake")) || 0, moneyFmt);
    diff("payout", Number(b.payout) || 0, Number(F("histFPayout")) || 0, moneyFmt);
    diff("odds", Number(b.odds) || 0, Number(F("histFOdds")) || 0);
    diff("timing", timingLabel(oldTiming), timingLabel(newTiming));
    diff("status", oldStatusLabel, statusVal === "Partial" ? "Partially Cashed Out" : newStatus);
    var oldWager = b.wagerType === "straight" ? "Straight" : (b.wagerType ? "Parlay" : (Array.isArray(b.legs) && b.legs.length > 1 ? "Parlay" : "Straight"));
    diff("type", oldWager, F("histFWager") === "straight" ? "Straight" : "Parlay");
    var oldCO = cashInfo(b), newCO = cashInfo({ stake: Number(F("histFStake")) || 0, payout: Number(F("histFPayout")) || 0 }, coList);
    if (oldCO.list.length !== newCO.list.length || oldCO.received !== newCO.received || oldCO.portion !== newCO.portion) {
      changes.push("cash-outs " + oldCO.list.length + " (" + moneyFmt(oldCO.received) + " received) → " + newCO.list.length + " (" + moneyFmt(newCO.received) + " received)");
    }
    if ((b.note || "") !== F("histFNote")) changes.push("note edited");
    if ((placedRaw(b) || "") !== F("histFPlaced").trim() && F("histFPlaced").trim()) changes.push("placed date edited");

    b.selection = F("histFSelection").trim();
    b.game = F("histFGame").trim();
    b.book = F("histFBook").trim() || b.book;
    b.stake = Number(F("histFStake")) || 0;
    b.payout = Number(F("histFPayout")) || 0;
    b.odds = Number(F("histFOdds")) || 0;
    b.sport = F("histFSport").trim() || b.sport;
    var placed = F("histFPlaced").trim();
    if (placed) b.placedAt = placed;
    b.note = F("histFNote");
    b.status = newStatus;
    b.wagerType = F("histFWager") === "parlay" ? "parlay" : "straight";
    if (newTiming === "live" || newTiming === "pregame") {
      b.timing = newTiming; b.betType = newTiming; b.liveBet = newTiming === "live";
    } else {
      delete b.timing; delete b.betType; delete b.liveBet;
    }
    if (coList.length) b.cashOuts = coList.map(function (c) { return { id: c.id, at: c.at, pct: c.pct, stakePortion: c.stakePortion, amount: c.amount }; });
    else delete b.cashOuts;
    if (changes.length) {
      var log = Array.isArray(b.editLog) ? b.editLog.slice() : [];
      log.push({ at: new Date().toISOString(), changes: changes.join("; ") });
      b.editLog = log.slice(-25);
    }
    if (!persist()) {
      KEYS.forEach(function (k) { if (had[k]) b[k] = prior[k]; else delete b[k]; });
      alert("Saving failed — your changes were not saved. Check browser storage and try again.");
      return;
    }
    renderBets(); // app-wide refresh: dashboard, tracker, analytics figures
    closeEditor();
    render();
  }
  function deleteFromEditor(b) {
    if (!confirm("Delete this ticket?\n\nCloud note: if this ticket is in your cloud backup it can return on the next sync. To retire a synced ticket for good, mark it Void instead.")) return;
    var arr = store();
    var index = arr.findIndex(function (x) { return x === b; });
    if (index < 0) index = arr.findIndex(function (x) { return String(x.id) === String(b.id); });
    if (index < 0) return;
    arr.splice(index, 1);
    if (!persist()) { arr.splice(index, 0, b); return; } // mirror Bet Tracker delete
    renderBets();
    closeEditor();
    render();
  }

  /* ---------------- entry links ----------------
   * Mirrors arena-live.js placeLiveRecordLink(): one discreet
   * Arena-styled text link at the top of the Bet Tracker view, placed
   * NEXT TO the Live Record link in the same row, plus a matching link
   * under the Dashboard's Recent Wager Ledger. Re-asserted on a timer
   * because Arena re-renders its panels. The banner's six artwork
   * hotspots and the mini-nav are NOT touched. */
  var LINK_CLASSES = "text-xs font-mono text-slate-400 hover:text-amber-300 underline decoration-purple-500/60 hover:decoration-amber-400 underline-offset-4 transition-colors cursor-pointer bg-transparent border-0 p-0";
  function makeLink(id, text) {
    var btn = document.createElement("button");
    btn.type = "button"; btn.id = id; btn.dataset.go = "History";
    btn.className = LINK_CLASSES; btn.textContent = text;
    return btn;
  }
  function placeLinks() {
    var live = $("arnLiveRecordLink");
    if (live && live.parentElement && !$("arnHistoryLink")) {
      var link = makeLink("arnHistoryLink", "History ›");
      link.style.marginLeft = "16px";
      live.parentElement.append(link);
    }
    var ledger = document.querySelector('[data-purpose="recent-wager-ledger-panel"]');
    if (ledger && !$("arnHistoryLinkDash")) {
      var wrap = document.createElement("div");
      wrap.className = "flex justify-end pt-2";
      wrap.append(makeLink("arnHistoryLinkDash", "Full History ›"));
      ledger.append(wrap);
    }
  }

  function init() {
    placeLinks();
    window.setInterval(placeLinks, 1500);
    document.addEventListener("betlab-board-rendered", function () {
      var page = $("historyPage");
      if (page && !page.hidden) render();
    });
  }
  function openById(id) {
    var link = document.querySelector('[data-go="History"]');
    if (link) link.click();
    render();
    var b = store().find(function (x) { return String(x.id) === String(id); });
    if (b) openEditor(b);
  }
  window.BetLabHistory = { render: render, openById: openById, openEditor: openEditor };
  window.BetLabTicketEdit = { openById: openById, openEditor: openEditor };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
