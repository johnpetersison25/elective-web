/**
 * MIS Inventory Manager — client-side (localStorage + session login, no backend)
 */

(function () {
  "use strict";

  const ROLE_STAFF = "staff";
  const ROLE_COORD = "coordinator";

  let currentRole = null;
  let currentUsername = "";

  /** @type {Array<{id:string,name:string,quantity:number,workingStatus:string,brokenCount?:number,status?:string}>} */
  let inventory = [];

  /** @type {Array<{id:string,studentNo:string,student:string,item:string,inventoryId:string,qty:number,borrowed:string,due:string,status:string}>} */
  let activeBorrows = [];

  /** @type {Array<{id:string,studentNo:string,student:string,item:string,inventoryId:string,qty:number,borrowed:string,returned:string,status:string}>} */
  let borrowHistoryReport = [];

  /** @type {Array<{id:string,item:string,quantity:number,reason:string,requestedBy:string,requestedAt:string,status:string,decidedAt?:string,expectedDeliveryAt?:string,deliveredAt?:string}>} */
  let supplyRequests = [];

  /** @type {Array<{username:string,role:string,password:string}>} */
  let accounts = [];

  const STORAGE_KEY = "mis-inventory-app-v1";
  const STORAGE_USER_ROLE = "userRole";
  const STORAGE_USERNAME = "username";

  const DEFAULT_ACCOUNTS = [
    { username: "staff", role: "Staff", password: "staff123" },
    { username: "coordinator", role: "Coordinator", password: "coord123" },
  ];

  function migrateAccountRow(a) {
    const u = String(a.username || "").toLowerCase();
    const def = DEFAULT_ACCOUNTS.find((d) => d.username.toLowerCase() === u);
    const pw =
      a.password != null && String(a.password).length > 0 ? String(a.password) : def ? def.password : "changeme";
    return {
      username: a.username,
      role: a.role || "Staff",
      password: pw,
    };
  }

  function ensureDefaultAccounts() {
    const have = new Set(accounts.map((a) => String(a.username || "").toLowerCase()));
    DEFAULT_ACCOUNTS.forEach((def) => {
      const u = def.username.toLowerCase();
      if (!have.has(u)) {
        accounts.push({ username: def.username, role: def.role, password: def.password });
        have.add(u);
      }
    });
  }

  function normalizeLoadedAccounts() {
    accounts = accounts.map(migrateAccountRow);
  }

  function saveData() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          inventory,
          activeBorrows,
          borrowHistoryReport,
          supplyRequests,
          accounts,
        })
      );
    } catch (err) {
      console.warn("Could not save to localStorage.", err);
    }
  }

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
        return;
      }
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") {
        accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
        return;
      }
      if (Array.isArray(data.inventory)) inventory = data.inventory;
      if (Array.isArray(data.activeBorrows)) activeBorrows = data.activeBorrows;
      if (Array.isArray(data.borrowHistoryReport)) borrowHistoryReport = data.borrowHistoryReport;
      if (Array.isArray(data.supplyRequests)) supplyRequests = data.supplyRequests;
      if (Array.isArray(data.accounts)) accounts = data.accounts;
      else accounts = [];
      normalizeLoadedAccounts();
      ensureDefaultAccounts();
    } catch (err) {
      console.warn("Could not load from localStorage.", err);
      accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
    }
  }

  function findAccount(usernameLower) {
    return accounts.find((a) => String(a.username || "").toLowerCase() === usernameLower);
  }

  function verifyCredentials(usernameTrimmed, password) {
    const u = usernameTrimmed.trim().toLowerCase();
    const acc = findAccount(u);
    if (!acc) return null;
    if (String(acc.password) !== String(password)) return null;
    const roleStr = String(acc.role || "").toLowerCase();
    const role = roleStr === "coordinator" ? ROLE_COORD : ROLE_STAFF;
    return { role, displayName: (usernameTrimmed.trim() || acc.username).trim() };
  }

  /* ---------- DOM ---------- */
  const sectionLogin = document.getElementById("section-login");
  const sectionStaff = document.getElementById("section-staff");
  const sectionCoordinator = document.getElementById("section-coordinator");
  const loginForm = document.getElementById("login-form");
  const loginError = document.getElementById("login-error");
  const usernameInput = document.getElementById("username");
  const sidebarStaff = document.getElementById("sidebar-staff");
  const sidebarCoord = document.getElementById("sidebar-coordinator");
  const staffOverlay = document.getElementById("sidebar-overlay-staff");
  const coordOverlay = document.getElementById("sidebar-overlay-coordinator");
  const menuToggleStaff = document.getElementById("menu-toggle-staff");
  const menuToggleCoordinator = document.getElementById("menu-toggle-coordinator");

  function $(id) {
    return document.getElementById(id);
  }

  function formatBadge(status) {
    const s = String(status).toLowerCase().replace(/\s+/g, "-");
    return `<span class="badge badge-${s}">${escapeHtml(status)}</span>`;
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  function formatDateTimeShort(d) {
    return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  /** Pretty-print borrowed value (datetime-local ISO fragment or legacy date-only string). */
  function formatBorrowedForDisplay(s) {
    if (!s) return "";
    if (s.includes("T")) {
      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) return formatDateTimeShort(d);
    }
    return s;
  }

  function formatReturnedForDisplay(s) {
    if (!s) return "";
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return formatDateTimeShort(d);
    return s;
  }

  function toDatetimeLocalValue(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function borrowableQuantity(inv) {
    let bc = inv.brokenCount || 0;
    if (bc === 0 && (inv.status || "") === "Broken" && inv.quantity > 0) bc = inv.quantity;
    return Math.max(0, inv.quantity - bc);
  }

  function workingUnitsLabel(ws) {
    const w = ws || "Available";
    if (w === "Low Stock") return "low stock";
    if (w === "Out of Stock") return "out of stock";
    return "available";
  }

  function formatInventoryStatusCell(i) {
    let bc = i.brokenCount || 0;
    if (bc === 0 && (i.status || "") === "Broken" && i.quantity > 0) bc = i.quantity;
    if (bc > 0) {
      const good = Math.max(0, i.quantity - bc);
      const ws = workingUnitsLabel(i.workingStatus || "Available");
      return escapeHtml(`${bc} broken / ${good} ${ws}`);
    }
    return formatBadge(i.workingStatus || i.status || "Available");
  }

  /** Due date/time for new borrows: same calendar day as borrow, 9:00 PM local. */
  function dueTonightNinePm(fromDate) {
    const d = new Date(fromDate);
    d.setHours(21, 0, 0, 0);
    return d.toISOString();
  }

  function restoreInventoryForBorrow(row) {
    const inv = inventory.find((i) => i.id === row.inventoryId) || inventory.find((i) => i.name === row.item);
    if (inv) inv.quantity += row.qty;
  }

  function isSameLocalCalendarDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function countDeliveredToday() {
    const now = new Date();
    return supplyRequests.filter((r) => {
      if (r.status !== "Delivered" || !r.deliveredAt) return false;
      return isSameLocalCalendarDay(new Date(r.deliveredAt), now);
    }).length;
  }

  function formatSupplyRequestedAt(r) {
    const raw = r.requestedAt || r.date;
    if (!raw) return "—";
    return formatReturnedForDisplay(raw);
  }

  function formatExpectedDeliveryAt(r) {
    if (!r.expectedDeliveryAt) return "—";
    return formatReturnedForDisplay(r.expectedDeliveryAt);
  }

  function openApproveDeliveryModal(requestId) {
    $("ad-request-id").value = requestId;
    const def = new Date(Date.now() + 24 * 60 * 60 * 1000);
    def.setMinutes(0, 0, 0);
    $("ad-expected").value = toDatetimeLocalValue(def);
    $("modal-approve-delivery-backdrop").hidden = false;
  }

  function closeApproveDeliveryModal() {
    $("modal-approve-delivery-backdrop").hidden = true;
  }

  function markSupplyDelivered(r) {
    if (!r || r.status !== "On delivery") return;
    addApprovedSupplyToInventory(r);
    r.status = "Delivered";
    r.deliveredAt = new Date().toISOString();
  }

  /** Merge approved supply into inventory (by item name). */
  function addApprovedSupplyToInventory(r) {
    const name = r.item.trim();
    const q = r.quantity;
    const existing = inventory.find((i) => i.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.quantity += q;
      if (!existing.workingStatus) existing.workingStatus = existing.status || "Available";
      if (existing.brokenCount == null) existing.brokenCount = 0;
      delete existing.status;
    } else {
      inventory.push({
        id: "i" + Date.now(),
        name: r.item,
        quantity: q,
        workingStatus: "Available",
        brokenCount: 0,
      });
    }
  }

  function buildStaffActivities(max) {
    const n = max || 8;
    const items = [];
    const mine = (r) =>
      r.requestedBy === (currentUsername || "").toLowerCase() || r.requestedBy === "staff";

    borrowHistoryReport
      .slice()
      .sort((a, b) => new Date(b.returned) - new Date(a.returned))
      .slice(0, 4)
      .forEach((h) => {
        items.push({
          time: formatReturnedForDisplay(h.returned),
          text: `Returned ${h.item} — ${h.student}`,
        });
      });

    activeBorrows
      .slice()
      .sort((a, b) => new Date(b.borrowed) - new Date(a.borrowed))
      .slice(0, 3)
      .forEach((b) => {
        items.push({
          time: formatBorrowedForDisplay(b.borrowed),
          text: `Borrowing (pending): ${b.item} — ${b.student}`,
        });
      });

    supplyRequests
      .filter(mine)
      .slice()
      .sort((a, b) => new Date(b.requestedAt || 0) - new Date(a.requestedAt || 0))
      .slice(0, 3)
      .forEach((r) => {
        items.push({
          time: formatSupplyRequestedAt(r),
          text: `Supply request: ${r.item} (${r.status})`,
        });
      });

    return items.slice(0, n);
  }

  function buildStaffAlerts() {
    const list = [];
    const overdue = activeBorrows.filter((b) => b.status === "Pending" && new Date(b.due) < new Date());
    if (overdue.length) {
      list.push({
        text: `${overdue.length} pending borrowing(s) past due — check Borrowing.`,
        warn: true,
      });
    }
    const brokenItems = inventory.filter((i) => {
      const bc = i.brokenCount || 0;
      return bc > 0 || ((i.status || "") === "Broken" && i.quantity > 0);
    });
    if (brokenItems.length) {
      const names = brokenItems
        .map((i) => {
          let bc = i.brokenCount || 0;
          if (bc === 0 && (i.status || "") === "Broken" && i.quantity > 0) bc = i.quantity;
          return `${i.name} (${bc} broken)`;
        })
        .slice(0, 4)
        .join(", ");
      list.push({
        text: `${brokenItems.length} inventory line(s) include broken units${names ? `: ${names}` : ""}${brokenItems.length > 4 ? "…" : ""}.`,
        warn: true,
      });
    }
    const incoming = supplyRequests.filter(
      (r) =>
        r.status === "On delivery" &&
        (r.requestedBy === (currentUsername || "").toLowerCase() || r.requestedBy === "staff")
    );
    if (incoming.length) {
      list.push({
        text: `${incoming.length} supply order(s) on delivery — see Supply Requests for expected date and time.`,
        warn: false,
      });
    }
    const empty = inventory.filter((i) => {
      const g = borrowableQuantity(i);
      const ws = i.workingStatus || i.status || "Available";
      return g === 0 || ws === "Out of Stock";
    });
    if (empty.length) {
      const names = empty.map((i) => i.name).slice(0, 3).join(", ");
      list.push({
        text: `${empty.length} item(s) out of stock${names ? `: ${names}` : ""}${empty.length > 3 ? "…" : ""}.`,
        warn: true,
      });
    }
    const pend = countPending();
    if (pend) {
      list.push({
        text: `${pend} supply request(s) awaiting coordinator approval.`,
        warn: false,
      });
    }
    if (!list.length) {
      list.push({ text: "No alerts right now.", warn: false });
    }
    return list;
  }

  function syncBorrowToolbar() {
    const activeTab = sectionStaff.querySelector(".staff-borrow-tabs .tab.active");
    const tid = activeTab ? activeTab.getAttribute("data-tab") : "borrow-active";
    const isHistory = tid === "borrow-history";
    $("borrow-actions-active").hidden = isHistory;
    $("borrow-actions-history").hidden = !isHistory;
  }

  function setActiveSection(which) {
    sectionLogin.classList.toggle("is-active", which === "login");
    sectionStaff.classList.toggle("is-active", which === "staff");
    sectionCoordinator.classList.toggle("is-active", which === "coordinator");
    sectionLogin.setAttribute("aria-hidden", which === "login" ? "false" : "true");
    sectionStaff.setAttribute("aria-hidden", which === "staff" ? "false" : "true");
    sectionCoordinator.setAttribute("aria-hidden", which === "coordinator" ? "false" : "true");
  }

  function openSidebar() {
    if (currentRole === ROLE_COORD) {
      sidebarCoord.classList.add("open");
      coordOverlay.classList.add("visible");
      menuToggleCoordinator.setAttribute("aria-expanded", "true");
    } else {
      sidebarStaff.classList.add("open");
      staffOverlay.classList.add("visible");
      menuToggleStaff.setAttribute("aria-expanded", "true");
    }
  }

  function closeSidebar() {
    sidebarStaff.classList.remove("open");
    sidebarCoord.classList.remove("open");
    staffOverlay.classList.remove("visible");
    coordOverlay.classList.remove("visible");
    menuToggleStaff.setAttribute("aria-expanded", "false");
    menuToggleCoordinator.setAttribute("aria-expanded", "false");
  }

  function getOpenSidebar() {
    return currentRole === ROLE_COORD ? sidebarCoord : sidebarStaff;
  }

  /* ---------- Login ---------- */
  function showLoginError(msg) {
    loginError.textContent = msg;
    loginError.hidden = false;
  }

  function clearLoginError() {
    loginError.hidden = true;
    loginError.textContent = "";
  }

  function persistLoginSession() {
    try {
      if (currentRole === ROLE_STAFF || currentRole === ROLE_COORD) {
        sessionStorage.setItem(STORAGE_USER_ROLE, currentRole);
        sessionStorage.setItem(STORAGE_USERNAME, currentUsername || currentRole);
      }
    } catch (err) {
      console.warn("Could not save login session.", err);
    }
  }

  function clearLoginSession() {
    try {
      sessionStorage.removeItem(STORAGE_USER_ROLE);
      sessionStorage.removeItem(STORAGE_USERNAME);
    } catch (err) {
      console.warn("Could not clear login session.", err);
    }
  }

  function signOut() {
    clearLoginSession();
    currentRole = null;
    currentUsername = "";
    setActiveSection("login");
    usernameInput.value = "";
    $("password").value = "";
    clearLoginError();
    closeSidebar();
    $("modal-edit-item-backdrop").hidden = true;
    $("modal-borrow-backdrop").hidden = true;
    $("modal-approve-delivery-backdrop").hidden = true;
    const ma = $("modal-manage-account-backdrop");
    if (ma) ma.hidden = true;
  }

  function finishLoginUI() {
    clearLoginError();

    if (currentRole === ROLE_STAFF) {
      setActiveSection("staff");
      $("staff-role-pill").textContent = "Staff";
      $("staff-display-username").textContent = currentUsername;
    } else {
      setActiveSection("coordinator");
      $("coord-role-pill").textContent = "Coordinator";
      $("coord-display-username").textContent = currentUsername;
    }

    document.querySelectorAll(".sidebar .nav-item[data-page]").forEach((btn) => {
      btn.classList.toggle("active", false);
    });
    const firstPage = currentRole === ROLE_STAFF ? "staff-dashboard" : "coord-dashboard";
    const nav = currentRole === ROLE_STAFF ? sidebarStaff : sidebarCoord;
    const firstBtn = nav.querySelector(`.nav-item[data-page="${firstPage}"]`);
    if (firstBtn) firstBtn.classList.add("active");

    showPage(firstPage);
    refreshAll();
  }

  function tryRestoreSession() {
    try {
      const role = sessionStorage.getItem(STORAGE_USER_ROLE);
      if (role !== ROLE_STAFF && role !== ROLE_COORD) return false;
      currentRole = role;
      currentUsername = sessionStorage.getItem(STORAGE_USERNAME) || role;
      finishLoginUI();
      return true;
    } catch (err) {
      console.warn("Could not restore login session.", err);
      return false;
    }
  }

  loginForm.addEventListener("submit", function (e) {
    e.preventDefault();
    const u = usernameInput.value;
    const pw = $("password").value;
    if (!u.trim()) {
      showLoginError("Please enter a username.");
      return;
    }
    if (!pw || !String(pw).trim()) {
      alert("Please enter your password.");
      return;
    }
    const ok = verifyCredentials(u, pw);
    if (!ok) {
      alert("Incorrect username or password.");
      showLoginError("Incorrect username or password.");
      return;
    }
    currentRole = ok.role;
    currentUsername = ok.displayName;
    persistLoginSession();
    finishLoginUI();
  });

  window.addEventListener("storage", function (ev) {
    if (ev.key !== STORAGE_KEY) return;
    loadData();
    if (currentRole === ROLE_STAFF || currentRole === ROLE_COORD) {
      syncBorrowToolbar();
      refreshAll();
    }
  });

  /* ---------- Navigation ---------- */
  function showPage(pageId) {
    const root = currentRole === ROLE_STAFF ? sectionStaff : sectionCoordinator;
    root.querySelectorAll(".page").forEach((p) => {
      p.classList.toggle("active", p.id === pageId);
    });
    const el = document.getElementById(pageId);
    const pageTitleEl =
      currentRole === ROLE_STAFF ? $("staff-page-title") : $("coord-page-title");
    if (el && el.dataset.title) {
      pageTitleEl.textContent = el.dataset.title;
    }
    closeSidebar();
    if (pageId === "staff-dashboard") refreshStaffDashboard();
    if (pageId === "coord-dashboard") refreshCoordDashboard();
    if (pageId === "staff-borrowing") syncBorrowToolbar();
  }

  document.querySelectorAll(".sidebar .nav-item[data-page]").forEach((btn) => {
    btn.addEventListener("click", function () {
      const page = btn.getAttribute("data-page");
      const role = btn.getAttribute("data-role");
      if (role === ROLE_STAFF && currentRole !== ROLE_STAFF) return;
      if (role === ROLE_COORD && currentRole !== ROLE_COORD) return;
      btn.closest(".sidebar").querySelectorAll(".nav-item[data-page]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      showPage(page);
    });
  });

  document.querySelectorAll('.nav-item[data-action="signout"]').forEach((btn) => {
    btn.addEventListener("click", signOut);
  });

  function onMenuToggleClick() {
    const side = getOpenSidebar();
    if (side.classList.contains("open")) closeSidebar();
    else openSidebar();
  }
  menuToggleStaff.addEventListener("click", onMenuToggleClick);
  menuToggleCoordinator.addEventListener("click", onMenuToggleClick);
  staffOverlay.addEventListener("click", closeSidebar);
  coordOverlay.addEventListener("click", closeSidebar);
  document.getElementById("sidebar-close-staff").addEventListener("click", closeSidebar);
  document.getElementById("sidebar-close-coordinator").addEventListener("click", closeSidebar);

  /* ---------- Staff dashboard stats ---------- */
  function computeInventoryStats() {
    const total = inventory.reduce((s, i) => s + i.quantity, 0);
    const availableItems = inventory.filter((i) => {
      const g = borrowableQuantity(i);
      const ws = i.workingStatus || i.status || "Available";
      return g > 0 && ws !== "Out of Stock";
    }).length;
    const borrowedUnits = activeBorrows.filter((b) => b.status === "Pending").reduce((s, b) => s + b.qty, 0);
    const overdue = activeBorrows.filter((b) => b.status === "Pending" && new Date(b.due) < new Date()).length;
    return { total, availableItems, borrowedUnits, overdue };
  }

  function refreshStaffDashboard() {
    const st = computeInventoryStats();
    $("stat-total-items").textContent = String(st.total);
    $("stat-available").textContent = String(st.availableItems);
    $("stat-borrowed").textContent = String(st.borrowedUnits);
    $("stat-overdue").textContent = String(st.overdue);

    const actEl = $("staff-activity");
    const acts = buildStaffActivities(8);
    actEl.innerHTML = acts.length
      ? acts.map((a) => `<li><strong>${escapeHtml(a.time)}</strong> — ${escapeHtml(a.text)}</li>`).join("")
      : `<li style="color:var(--text-muted)">No recent activity yet.</li>`;

    const alEl = $("staff-alerts");
    const alertsLive = buildStaffAlerts();
    alEl.innerHTML = alertsLive
      .map((a) => `<li class="${a.warn ? "alert-warn" : ""}">${escapeHtml(a.text)}</li>`)
      .join("");

    const pending = activeBorrows.filter((b) => b.status === "Pending");
    const pb = $("staff-pending-borrow-tbody");
    pb.innerHTML = pending.length
      ? pending
          .map(
            (b) =>
              `<tr><td>${escapeHtml(b.studentNo || "—")}</td><td>${escapeHtml(b.student)}</td><td>${escapeHtml(b.item)}</td><td>${b.qty}</td><td>${escapeHtml(formatBorrowedForDisplay(b.borrowed))}</td><td>${escapeHtml(formatReturnedForDisplay(b.due))}</td><td>${formatBadge(b.status)}</td></tr>`
          )
          .join("")
      : `<tr><td colspan="7" style="color:var(--text-muted)">No pending borrowings.</td></tr>`;
  }

  /* ---------- Inventory ---------- */
  function refreshInventoryTable() {
    const q = ($("inventory-search").value || "").toLowerCase();
    const rows = inventory.filter((i) => !q || i.name.toLowerCase().includes(q));
    $("inventory-tbody").innerHTML = rows.length
      ? rows
          .map(
            (i) =>
              `<tr data-id="${escapeHtml(i.id)}"><td>${escapeHtml(i.name)}</td><td>${i.quantity}</td><td>${formatInventoryStatusCell(i)}</td><td class="table-actions"><button type="button" class="btn btn-sm btn-ghost btn-edit-inv" data-id="${escapeHtml(i.id)}">Edit</button><button type="button" class="btn btn-sm btn-danger btn-del-inv" data-id="${escapeHtml(i.id)}">Delete</button></td></tr>`
          )
          .join("")
      : `<tr><td colspan="4" style="color:var(--text-muted)">No inventory yet. Confirm supply deliveries or wait for coordinator approval.</td></tr>`;
  }

  $("inventory-search").addEventListener("input", refreshInventoryTable);

  function syncEditQtyForCondition() {
    const cond = $("ei-condition").value;
    const qtyEl = $("ei-qty");
    if (cond === "Out of Stock") {
      qtyEl.value = "0";
      qtyEl.disabled = true;
    } else {
      qtyEl.disabled = false;
    }
  }

  function updateEditBrokenUi() {
    syncEditQtyForCondition();
    const wrap = $("ei-broken-split-wrap");
    const qty = parseInt($("ei-qty").value, 10) || 0;
    const cond = $("ei-condition").value;
    const show = cond === "Broken" && qty >= 1;
    wrap.hidden = !show;
    if (show) {
      const inp = $("ei-broken-count");
      inp.setAttribute("max", String(Math.max(1, qty)));
      let bc = parseInt(inp.value, 10);
      if (Number.isNaN(bc) || bc < 1) bc = 1;
      if (bc > qty) bc = qty;
      inp.value = String(bc);
    }
  }

  function openEditItemModal(item) {
    $("ei-id").value = item.id;
    $("ei-name").value = item.name;
    const ws = item.workingStatus || item.status || "Available";
    let bc = item.brokenCount || 0;
    if (bc === 0 && (item.status || "") === "Broken" && item.quantity > 0) bc = item.quantity;
    if (bc > 0) {
      $("ei-condition").value = "Broken";
      $("ei-qty").value = String(item.quantity);
      $("ei-broken-count").value = String(Math.min(bc, item.quantity) || 1);
      $("ei-working-status").value = ["Available", "Low Stock"].includes(item.workingStatus)
        ? item.workingStatus
        : "Available";
    } else {
      const top = ["Available", "Low Stock", "Out of Stock"].includes(ws) ? ws : "Available";
      $("ei-condition").value = top;
      $("ei-qty").value = top === "Out of Stock" ? "0" : String(item.quantity);
      $("ei-broken-count").value = "1";
      $("ei-working-status").value = "Available";
    }
    $("modal-edit-item-backdrop").hidden = false;
    updateEditBrokenUi();
  }

  $("ei-condition").addEventListener("change", updateEditBrokenUi);
  $("ei-qty").addEventListener("input", updateEditBrokenUi);

  $("modal-edit-item-cancel").addEventListener("click", function () {
    $("modal-edit-item-backdrop").hidden = true;
  });
  $("modal-edit-item-backdrop").addEventListener("click", function (e) {
    if (e.target === $("modal-edit-item-backdrop")) $("modal-edit-item-backdrop").hidden = true;
  });

  $("form-edit-item").addEventListener("submit", function (e) {
    e.preventDefault();
    const id = $("ei-id").value;
    const item = inventory.find((i) => i.id === id);
    if (!item) return;
    item.name = $("ei-name").value.trim() || item.name;
    const cond = $("ei-condition").value;
    if (cond === "Out of Stock") {
      item.quantity = 0;
    } else {
      item.quantity = parseInt($("ei-qty").value, 10);
      if (Number.isNaN(item.quantity) || item.quantity < 0) item.quantity = 0;
    }
    delete item.status;
    item.brokenCount = 0;
    if (cond === "Broken") {
      if (item.quantity < 1) {
        alert("Quantity must be at least 1 when recording broken units. Choose another status or increase quantity.");
        return;
      }
      let bc = parseInt($("ei-broken-count").value, 10);
      if (Number.isNaN(bc) || bc < 1) bc = 1;
      if (bc > item.quantity) bc = item.quantity;
      item.brokenCount = bc;
      item.workingStatus = $("ei-working-status").value;
    } else {
      item.workingStatus = cond;
    }
    $("modal-edit-item-backdrop").hidden = true;
    refreshInventoryTable();
    refreshStaffDashboard();
    refreshCoordDashboard();
    saveData();
  });

  document.addEventListener("click", function (e) {
    const del = e.target.closest(".btn-del-inv");
    if (del) {
      const id = del.getAttribute("data-id");
      if (confirm("Remove this item from inventory?")) {
        inventory = inventory.filter((i) => i.id !== id);
        refreshInventoryTable();
        refreshStaffDashboard();
        refreshCoordDashboard();
        saveData();
      }
      return;
    }
    const ed = e.target.closest(".btn-edit-inv");
    if (ed) {
      const id = ed.getAttribute("data-id");
      const item = inventory.find((i) => i.id === id);
      if (!item) return;
      openEditItemModal(item);
    }
  });

  /* ---------- Borrowing ---------- */
  function fillBorrowItemSelect() {
    const sel = $("nb-inventory-item");
    sel.innerHTML = '<option value="">Select an item…</option>';
    inventory.forEach((i) => {
      const opt = document.createElement("option");
      opt.value = i.id;
      const borrowable = borrowableQuantity(i);
      opt.textContent = `${i.name} (${borrowable} borrowable of ${i.quantity})`;
      sel.appendChild(opt);
    });
    syncBorrowQtyMax();
  }

  function syncBorrowQtyMax() {
    const id = $("nb-inventory-item").value;
    const qtyInput = $("nb-qty");
    const inv = inventory.find((it) => it.id === id);
    if (!inv) {
      qtyInput.removeAttribute("max");
      return;
    }
    const maxB = borrowableQuantity(inv);
    if (maxB > 0) {
      qtyInput.max = maxB;
      let v = parseInt(qtyInput.value, 10) || 1;
      if (v > maxB) qtyInput.value = String(maxB);
      if (v < 1) qtyInput.value = "1";
    } else {
      qtyInput.removeAttribute("max");
      qtyInput.value = "1";
    }
  }

  $("nb-inventory-item").addEventListener("change", syncBorrowQtyMax);

  $("nb-student-no").addEventListener("input", function () {
    this.value = this.value.replace(/\D/g, "").slice(0, 8);
  });
  $("nb-student").addEventListener("input", function () {
    this.value = this.value.replace(/[0-9]/g, "");
  });

  function refreshBorrowTables() {
    const active = activeBorrows.filter((b) => b.status === "Pending");
    $("borrow-active-tbody").innerHTML = active.length
      ? active
          .map(
            (b) =>
              `<tr data-id="${escapeHtml(b.id)}"><td>${escapeHtml(b.studentNo || "—")}</td><td>${escapeHtml(b.student)}</td><td>${escapeHtml(b.item)}</td><td>${b.qty}</td><td>${escapeHtml(formatBorrowedForDisplay(b.borrowed))}</td><td>${escapeHtml(formatReturnedForDisplay(b.due))}</td><td>${formatBadge(b.status)}</td><td>${
                b.status === "Pending"
                  ? `<button type="button" class="btn btn-sm btn-primary btn-return" data-id="${escapeHtml(b.id)}">Return</button>`
                  : "—"
              }</td></tr>`
          )
          .join("")
      : `<tr><td colspan="8" style="color:var(--text-muted)">No active borrowings.</td></tr>`;

    $("borrow-history-tbody").innerHTML = borrowHistoryReport.length
      ? borrowHistoryReport
          .map(
            (h) =>
              `<tr><td>${escapeHtml(h.studentNo || "—")}</td><td>${escapeHtml(h.student)}</td><td>${escapeHtml(h.item)}</td><td>${h.qty}</td><td>${escapeHtml(formatBorrowedForDisplay(h.borrowed))}</td><td>${escapeHtml(formatReturnedForDisplay(h.returned))}</td><td>${formatBadge(h.status)}</td><td>—</td></tr>`
          )
          .join("")
      : `<tr><td colspan="8" style="color:var(--text-muted)">No history yet.</td></tr>`;
  }

  sectionStaff.querySelectorAll(".staff-borrow-tabs .tab").forEach((tab) => {
    tab.addEventListener("click", function () {
      const id = tab.getAttribute("data-tab");
      sectionStaff.querySelectorAll(".staff-borrow-tabs .tab").forEach((t) => {
        t.classList.toggle("active", t === tab);
        t.setAttribute("aria-selected", t === tab ? "true" : "false");
      });
      $("panel-borrow-active").hidden = id !== "borrow-active";
      $("panel-borrow-history").hidden = id !== "borrow-history";
      syncBorrowToolbar();
    });
  });

  $("btn-new-borrow").addEventListener("click", function () {
    $("form-new-borrow").reset();
    fillBorrowItemSelect();
    $("modal-borrow-backdrop").hidden = false;
  });

  $("btn-clear-borrow-history").addEventListener("click", function () {
    if (!borrowHistoryReport.length) return;
    if (!confirm("Clear all borrow history? This cannot be undone.")) return;
    borrowHistoryReport = [];
    refreshBorrowTables();
    refreshReports();
    refreshStaffDashboard();
    saveData();
  });
  $("modal-borrow-cancel").addEventListener("click", function () {
    $("modal-borrow-backdrop").hidden = true;
  });
  $("modal-borrow-backdrop").addEventListener("click", function (e) {
    if (e.target === $("modal-borrow-backdrop")) $("modal-borrow-backdrop").hidden = true;
  });

  $("form-new-borrow").addEventListener("submit", function (e) {
    e.preventDefault();
    const studentNo = $("nb-student-no").value.trim();
    const student = $("nb-student").value.trim();
    if (!/^\d{8}$/.test(studentNo)) {
      alert("Student No. must be exactly 8 digits (numbers only).");
      return;
    }
    const nameLetters = /^[\p{L}\s'.-]+$/u;
    if (!student || !nameLetters.test(student) || !/\p{L}/u.test(student)) {
      alert("Student name must use letters only (no numbers). Spaces, hyphens, and apostrophes are allowed.");
      return;
    }
    const invId = $("nb-inventory-item").value;
    const inv = inventory.find((it) => it.id === invId);
    if (!inv) {
      alert("Please select an inventory item.");
      return;
    }
    const qty = parseInt($("nb-qty").value, 10) || 1;
    const maxB = borrowableQuantity(inv);
    if (maxB <= 0) {
      alert("This item has no borrowable units (all broken or out of stock).");
      return;
    }
    if (qty > maxB) {
      alert(`Quantity cannot exceed borrowable stock (${maxB}).`);
      return;
    }
    if (qty < 1) return;
    const now = new Date();
    const borrowed = now.toISOString();
    const due = dueTonightNinePm(now);
    inv.quantity -= qty;
    activeBorrows.push({
      id: "b" + Date.now(),
      studentNo,
      student,
      item: inv.name,
      inventoryId: inv.id,
      qty,
      borrowed,
      due,
      status: "Pending",
    });
    $("modal-borrow-backdrop").hidden = true;
    refreshInventoryTable();
    refreshBorrowTables();
    refreshStaffDashboard();
    refreshCoordDashboard();
    saveData();
  });

  document.addEventListener("click", function (e) {
    const ret = e.target.closest(".btn-return");
    if (!ret) return;
    const id = ret.getAttribute("data-id");
    const row = activeBorrows.find((b) => b.id === id);
    if (!row) return;
    restoreInventoryForBorrow(row);
    borrowHistoryReport.unshift({
      id: "h" + Date.now(),
      studentNo: row.studentNo || "",
      student: row.student,
      item: row.item,
      inventoryId: row.inventoryId,
      qty: row.qty,
      borrowed: row.borrowed,
      returned: new Date().toISOString(),
      status: "Returned",
    });
    activeBorrows = activeBorrows.filter((b) => b.id !== id);
    refreshInventoryTable();
    refreshBorrowTables();
    refreshStaffDashboard();
    refreshCoordDashboard();
    refreshReports();
    saveData();
  });

  /* ---------- Supply requests (staff) ---------- */
  function refreshSupplyStaffTable() {
    const mine = supplyRequests.filter((r) => r.requestedBy === currentUsername.toLowerCase() || r.requestedBy === "staff");
    $("supply-tbody").innerHTML = mine.length
      ? mine
          .map((r) => {
            const parts = [];
            if (r.status === "Pending") {
              parts.push(
                `<button type="button" class="btn btn-sm btn-secondary btn-supply-cancel" data-id="${escapeHtml(r.id)}">Cancel Request</button>`
              );
            }
            if (r.status === "On delivery") {
              parts.push(
                `<button type="button" class="btn btn-sm btn-primary btn-supply-delivered" data-id="${escapeHtml(r.id)}">Mark delivered</button>`
              );
            }
            if (r.status === "Cancelled" || r.status === "Rejected" || r.status === "Delivered") {
              parts.push(
                `<button type="button" class="btn btn-sm btn-danger btn-supply-delete" data-id="${escapeHtml(r.id)}">Delete Request</button>`
              );
            }
            const action = parts.length ? `<span class="table-actions-inline">${parts.join(" ")}</span>` : "—";
            return `<tr><td>${escapeHtml(r.item)}</td><td>${r.quantity}</td><td>${formatBadge(r.status)}</td><td>${escapeHtml(formatSupplyRequestedAt(r))}</td><td>${escapeHtml(formatExpectedDeliveryAt(r))}</td><td>${action}</td></tr>`;
          })
          .join("")
      : `<tr><td colspan="6" style="color:var(--text-muted)">No supply requests yet.</td></tr>`;
  }

  $("form-supply").addEventListener("submit", function (e) {
    e.preventDefault();
    const item = $("sr-name").value.trim();
    const quantity = parseInt($("sr-qty").value, 10) || 1;
    const reason = $("sr-reason").value.trim();
    const requestedAt = new Date().toISOString();
    supplyRequests.unshift({
      id: "r" + Date.now(),
      item,
      quantity,
      reason,
      requestedBy: currentUsername.toLowerCase() || "staff",
      requestedAt,
      status: "Pending",
    });
    $("form-supply").reset();
    $("sr-qty").value = "1";
    refreshSupplyStaffTable();
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshStaffDashboard();
    saveData();
  });

  /* ---------- Coordinator ---------- */
  function countPending() {
    return supplyRequests.filter((r) => r.status === "Pending").length;
  }

  function refreshCoordDashboard() {
    const pending = countPending();
    $("coord-stat-pending").textContent = String(pending);
    $("coord-stat-delivered").textContent = String(countDeliveredToday());
    $("coord-stat-rejected").textContent = String(
      supplyRequests.filter((r) => r.status === "Rejected").length
    );
    $("coord-stat-inventory").textContent = String(inventory.reduce((s, i) => s + i.quantity, 0));

    const pendRows = supplyRequests.filter((r) => r.status === "Pending");
    const html = (rows) =>
      rows.length
        ? rows
            .map(
              (r) =>
                `<tr data-req="${escapeHtml(r.id)}"><td>${escapeHtml(r.item)}</td><td>${escapeHtml(r.requestedBy)}</td><td>${r.quantity}</td><td>${escapeHtml(formatSupplyRequestedAt(r))}</td><td>${formatBadge(r.status)}</td><td>${escapeHtml(formatExpectedDeliveryAt(r))}</td><td class="table-actions"><button type="button" class="btn btn-sm btn-approve btn-appr" data-id="${escapeHtml(r.id)}">Approve</button><button type="button" class="btn btn-sm btn-reject btn-rej" data-id="${escapeHtml(r.id)}">Reject</button></td></tr>`
            )
            .join("")
        : `<tr><td colspan="7" style="color:var(--text-muted)">No pending requests.</td></tr>`;

    $("coord-pending-tbody").innerHTML = html(pendRows);
  }

  function refreshCoordApprovals() {
    $("coord-approvals-tbody").innerHTML = supplyRequests.length
      ? supplyRequests
          .map(
            (r) =>
              `<tr><td>${escapeHtml(r.item)}</td><td>${escapeHtml(r.requestedBy)}</td><td>${r.quantity}</td><td>${escapeHtml(formatSupplyRequestedAt(r))}</td><td>${formatBadge(r.status)}</td><td>${escapeHtml(formatExpectedDeliveryAt(r))}</td><td class="table-actions">${
                r.status === "Pending"
                  ? `<button type="button" class="btn btn-sm btn-approve btn-appr" data-id="${escapeHtml(r.id)}">Approve</button><button type="button" class="btn btn-sm btn-reject btn-rej" data-id="${escapeHtml(r.id)}">Reject</button>`
                  : "—"
              }</td></tr>`
          )
          .join("")
      : `<tr><td colspan="7" style="color:var(--text-muted)">No supply requests yet.</td></tr>`;
  }

  document.addEventListener("click", function (e) {
    const appr = e.target.closest(".btn-appr");
    const rej = e.target.closest(".btn-rej");
    const id = (appr || rej)?.getAttribute("data-id");
    if (!id) return;
    const r = supplyRequests.find((x) => x.id === id);
    if (!r || r.status !== "Pending") return;
    const decidedAt = new Date().toISOString();
    if (appr) {
      openApproveDeliveryModal(id);
      return;
    }
    r.status = "Rejected";
    r.decidedAt = decidedAt;
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshSupplyStaffTable();
    refreshInventoryTable();
    refreshStaffDashboard();
    saveData();
  });

  $("modal-ad-cancel").addEventListener("click", closeApproveDeliveryModal);
  $("modal-approve-delivery-backdrop").addEventListener("click", function (e) {
    if (e.target === $("modal-approve-delivery-backdrop")) closeApproveDeliveryModal();
  });

  $("form-approve-delivery").addEventListener("submit", function (e) {
    e.preventDefault();
    const id = $("ad-request-id").value;
    const r = supplyRequests.find((x) => x.id === id);
    if (!r || r.status !== "Pending") {
      closeApproveDeliveryModal();
      return;
    }
    const raw = $("ad-expected").value;
    if (!raw) return;
    const when = new Date(raw);
    if (Number.isNaN(when.getTime())) {
      alert("Please choose a valid expected delivery date and time.");
      return;
    }
    r.status = "On delivery";
    r.decidedAt = new Date().toISOString();
    r.expectedDeliveryAt = when.toISOString();
    closeApproveDeliveryModal();
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshSupplyStaffTable();
    refreshStaffDashboard();
    saveData();
  });

  document.addEventListener("click", function (e) {
    const btn = e.target.closest(".btn-supply-delivered");
    if (!btn) return;
    const id = btn.getAttribute("data-id");
    const r = supplyRequests.find((x) => x.id === id);
    if (!r || r.status !== "On delivery") return;
    markSupplyDelivered(r);
    refreshSupplyStaffTable();
    refreshInventoryTable();
    refreshStaffDashboard();
    refreshCoordDashboard();
    refreshCoordApprovals();
    saveData();
  });

  document.addEventListener("click", function (e) {
    const cancel = e.target.closest(".btn-supply-cancel");
    if (!cancel) return;
    const id = cancel.getAttribute("data-id");
    const r = supplyRequests.find((x) => x.id === id);
    if (!r || r.status !== "Pending") return;
    r.status = "Cancelled";
    r.decidedAt = new Date().toISOString();
    refreshSupplyStaffTable();
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshStaffDashboard();
    saveData();
  });

  document.addEventListener("click", function (e) {
    const del = e.target.closest(".btn-supply-delete");
    if (!del) return;
    const id = del.getAttribute("data-id");
    const r = supplyRequests.find((x) => x.id === id);
    if (!r) return;
    if (!["Cancelled", "Rejected", "Delivered"].includes(r.status)) return;
    if (!confirm("Delete this request from the list?")) return;
    supplyRequests = supplyRequests.filter((x) => x.id !== id);
    refreshSupplyStaffTable();
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshStaffDashboard();
    saveData();
  });

  $("btn-clear-all-requests").addEventListener("click", function () {
    if (!confirm("Clear ALL supply requests? This cannot be undone.")) return;
    supplyRequests = [];
    saveData();
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshSupplyStaffTable();
    refreshStaffDashboard();
  });

  $("btn-clear-reports").addEventListener("click", function () {
    if (!confirm("Clear all borrow history report data? This cannot be undone.")) return;
    borrowHistoryReport = [];
    saveData();
    refreshReports();
    refreshStaffDashboard();
  });

  function topBorrowedItems() {
    const counts = {};
    [...activeBorrows, ...borrowHistoryReport.map((h) => ({ item: h.item }))].forEach((row) => {
      const k = row.item || "";
      if (!k) return;
      counts[k] = (counts[k] || 0) + 1;
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }

  function refreshReports() {
    const top = topBorrowedItems();
    $("report-top-items").innerHTML = top.length
      ? top.map(([name, n]) => `<li><strong>${escapeHtml(name)}</strong> — ${n} borrow record(s)</li>`).join("")
      : `<li>No data yet.</li>`;

    $("report-history-tbody").innerHTML = borrowHistoryReport.length
      ? borrowHistoryReport
          .map(
            (h) =>
              `<tr><td>${escapeHtml(h.studentNo || "—")}</td><td>${escapeHtml(h.student)}</td><td>${escapeHtml(h.item)}</td><td>${h.qty}</td><td>${escapeHtml(formatBorrowedForDisplay(h.borrowed))}</td><td>${escapeHtml(formatReturnedForDisplay(h.returned))}</td><td>${formatBadge(h.status)}</td></tr>`
          )
          .join("")
      : `<tr><td colspan="7" style="color:var(--text-muted)">No history yet.</td></tr>`;
  }

  function openManageAccountModal(originalUsername) {
    const acc = findAccount(String(originalUsername || "").toLowerCase());
    if (!acc) return;
    $("ma-original-user").value = acc.username;
    $("ma-username").value = acc.username;
    $("ma-password").value = acc.password;
    $("ma-role").value = acc.role === "Coordinator" ? "coordinator" : "staff";
    $("modal-manage-account-backdrop").hidden = false;
  }

  function refreshAccounts() {
    $("accounts-tbody").innerHTML = accounts
      .map(
        (a) =>
          `<tr><td>${escapeHtml(a.username)}</td><td>${escapeHtml(a.role)}</td><td><button type="button" class="btn btn-sm btn-ghost btn-manage-account" data-user="${escapeHtml(a.username)}">Manage Account</button></td></tr>`
      )
      .join("");
  }

  $("form-account").addEventListener("submit", function (e) {
    e.preventDefault();
    const u = $("acc-user").value.trim().toLowerCase();
    const pw = $("acc-pass").value;
    const roleSel = $("acc-role").value;
    if (!u || !String(pw).trim()) {
      alert("Username and password are required.");
      return;
    }
    if (accounts.some((a) => a.username.toLowerCase() === u)) {
      alert("That username already exists.");
      return;
    }
    accounts.push({
      username: u,
      role: roleSel === "coordinator" ? "Coordinator" : "Staff",
      password: String(pw),
    });
    $("form-account").reset();
    refreshAccounts();
    saveData();
  });

  $("form-manage-account").addEventListener("submit", function (e) {
    e.preventDefault();
    const orig = String($("ma-original-user").value || "").toLowerCase();
    const newU = $("ma-username").value.trim();
    const pw = $("ma-password").value;
    const roleSel = $("ma-role").value;
    if (!newU || !String(pw).trim()) {
      alert("Username and password are required.");
      return;
    }
    const idx = accounts.findIndex((a) => String(a.username || "").toLowerCase() === orig);
    if (idx === -1) return;
    if (
      accounts.some(
        (a, i) => i !== idx && String(a.username || "").toLowerCase() === newU.toLowerCase()
      )
    ) {
      alert("That username is already taken.");
      return;
    }
    accounts[idx] = {
      username: newU,
      password: String(pw),
      role: roleSel === "coordinator" ? "Coordinator" : "Staff",
    };
    if (currentUsername && String(currentUsername).toLowerCase() === orig) {
      currentUsername = newU;
      persistLoginSession();
      if ($("staff-display-username")) $("staff-display-username").textContent = currentUsername;
      if ($("coord-display-username")) $("coord-display-username").textContent = currentUsername;
    }
    $("modal-manage-account-backdrop").hidden = true;
    refreshAccounts();
    saveData();
  });

  $("modal-ma-cancel").addEventListener("click", function () {
    $("modal-manage-account-backdrop").hidden = true;
  });
  $("modal-manage-account-backdrop").addEventListener("click", function (e) {
    if (e.target === $("modal-manage-account-backdrop")) $("modal-manage-account-backdrop").hidden = true;
  });

  document.addEventListener("click", function (e) {
    const ma = e.target.closest(".btn-manage-account");
    if (!ma) return;
    const u = ma.getAttribute("data-user");
    if (u) openManageAccountModal(u);
  });

  function refreshAll() {
    refreshStaffDashboard();
    refreshInventoryTable();
    refreshBorrowTables();
    refreshSupplyStaffTable();
    refreshCoordDashboard();
    refreshCoordApprovals();
    refreshReports();
    refreshAccounts();
  }

  /* ---------- Initial ---------- */
  loadData();
  syncBorrowToolbar();
  if (!tryRestoreSession()) {
    refreshAll();
  }
})();
