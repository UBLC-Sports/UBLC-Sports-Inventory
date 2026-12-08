// ---------- DATA ----------
window.onerror = (m, src, line) => alert("Script error: " + m + " (line " + line + ")");
const get = k => { try { const v = JSON.parse(localStorage.getItem("ubs_" + k)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const set = (k, v) => localStorage.setItem("ubs_" + k, JSON.stringify(v));
let users = [], items = [], borrows = [], messages = [];
let useServer = false, ver = 0, saveChain = Promise.resolve();
let me = null, tab = "";

// Loads data from the Node server (shared by all devices). If no server is running
// (e.g. plain Live Server), it falls back to this browser's localStorage.
async function loadData() {
  try {
    const r = await fetch("/api/data", { cache: "no-store" });
    if (!r.ok) throw new Error("no api");
    const d = await r.json();
    useServer = true; ver = d._v || 0;
    users = d.users || []; items = d.items || []; borrows = d.borrows || []; messages = d.messages || [];
  } catch (e) {
    useServer = false;
    users = get("users"); items = get("items"); borrows = get("borrows"); messages = get("messages");
  }
  if (!users.find(u => u.email === "admin@ub.edu.ph")) {
    users.push({ id: 1, username: "admin", password: "admin123", name: "Administrator", email: "admin@ub.edu.ph", phone: "", role: "admin" });
    saveAll();
  }
  messages.forEach(m => { if (m.fromId === undefined) { m.fromId = (users.find(u => u.role === "admin") || {}).id || 1; m.toId = m.toUserId; m.read = true; } });
  if (me) me = users.find(u => u.id === me.id) || null;
}
function saveAll() {
  if (!useServer) { set("users", users); set("items", items); set("borrows", borrows); set("messages", messages); return; }
  saveChain = saveChain.then(async () => {
    try {
      const r = await fetch("/api/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ _v: ver, users, items, borrows, messages }) });
      if (r.status === 409) { alert("Someone else just updated the data. Your screen was refreshed, please try again."); await loadData(); setTimeout(() => me && go(tab), 0); }
      else if (r.ok) ver = (await r.json())._v;
      else alert("Save failed (server error).");
    } catch (e) { alert("Cannot reach the server. Check your Wi-Fi connection."); }
  });
}

const today = () => new Date().toISOString().slice(0, 10);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = id => document.getElementById(id);
const uname = id => (users.find(u => u.id === id) || {}).name || "?";
const iname = id => (items.find(i => i.id === id) || {}).name || "(deleted)";
const isActive = b => b.status === "approved" || b.status === "returning";
const isUB = e => /^[^\s@]+@ub\.edu\.ph$/i.test(e);
const BORROW_HOURS = 24; // each borrow lasts 24 hours from approval
const dueAt = b => b.dueAt || (b.dueDate ? new Date(b.dueDate + "T23:59:59").getTime() : null);
const isOverdue = b => b.status === "approved" && dueAt(b) !== null && dueAt(b) < Date.now();
const available = it => it.qty - borrows.filter(b => b.itemId === it.id && isActive(b)).reduce((s, b) => s + b.qty, 0);

const dueText = b => dueAt(b) ? new Date(dueAt(b)).toLocaleString() : "-";
const fmtDur = ms => { const s = Math.floor(Math.abs(ms) / 1000); return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(n => String(n).padStart(2, "0")).join(":"); };
const timerCell = b => (b.status === "approved" && dueAt(b)) ? `<span class="timer" data-due="${dueAt(b)}"></span>` : "-";
function tick() {
  document.querySelectorAll(".timer").forEach(el => {
    const left = +el.dataset.due - Date.now();
    el.textContent = left >= 0 ? fmtDur(left) + " left" : "OVERDUE by " + fmtDur(left);
    el.className = "timer " + (left < 0 ? "t-over" : left < 3600000 ? "t-warn" : "t-ok");
  });
}
setInterval(() => { tick(); checkExpired(); }, 1000);

// When the 24 hours end: automatically notify the user to return the item
function updateBadge() {
  const btn = [...document.querySelectorAll("#nav button")].find(x => x.getAttribute("onclick") === "go('inbox')");
  if (btn && me) { const un = unreadFor(me.id); btn.textContent = "Messages" + (un ? ` (${un})` : ""); }
}
function checkExpired() {
  if (!me) return;
  const adm = adminUser(); if (!adm) return;
  let changed = false;
  borrows.forEach(b => {
    if (b.status === "approved" && !b.notified && isOverdue(b) && (me.role === "admin" || b.userId === me.id)) {
      b.notified = true; changed = true;
      messages.push({ id: Date.now() + Math.floor(Math.random() * 1000), fromId: adm.id, toId: b.userId, auto: true, read: false, date: new Date().toLocaleString(),
        text: `Time's up! Your 24-hour borrowing time for "${iname(b.itemId)}" (qty ${b.qty}) has ended. Please return it now: go to My Borrowings and click Return Item.` });
    }
  });
  if (changed) { saveAll(); updateBadge(); }
  if (me.role === "user" && $("modal").classList.contains("hidden")) {
    const due = borrows.find(b => b.userId === me.id && b.status === "approved" && isOverdue(b) && !sessionStorage.getItem("seen_" + b.id));
    if (due) {
      sessionStorage.setItem("seen_" + due.id, "1");
      openModal(`<h3>&#9200; Time's up!</h3><p>Your 24-hour borrowing time for <b>${esc(iname(due.itemId))}</b> (qty ${due.qty}) has ended.</p><br><p>Please return the item now.</p>
        <div class="acts"><button class="btn yes" onclick="userReturn(${due.id})">Return Item now</button><button class="btn light" onclick="closeModal()">Later</button></div>`);
    }
  }
}
const adminUser = () => users.find(u => u.role === "admin");
const convo = (a, b) => messages.filter(m => (m.fromId === a && m.toId === b) || (m.fromId === b && m.toId === a));
const unreadFor = (uid, fromId) => messages.filter(m => m.toId === uid && !m.read && (fromId == null || m.fromId === fromId)).length;

// ---------- AUTH ----------
function showAuth(w) {
  $("loginForm").classList.toggle("hidden", w !== "login");
  $("regForm").classList.toggle("hidden", w !== "register");
  $("tabLogin").classList.toggle("active", w === "login");
  $("tabReg").classList.toggle("active", w === "register");
}
$("loginForm").onsubmit = e => {
  e.preventDefault();
  const u = users.find(x => x.email.toLowerCase() === $("lUser").value.trim().toLowerCase() && x.password === $("lPass").value);
  if (!u) return alert("Wrong UB email or password.");
  sessionStorage.setItem("me", u.id); start();
};
$("regForm").onsubmit = e => {
  e.preventDefault();
  const email = $("rEmail").value.trim().toLowerCase();
  if (!isUB(email)) return alert("Please use your @ub.edu.ph email.");
  if (users.find(u => u.email.toLowerCase() === email)) return alert("This email is already registered.");
  users.push({ id: Date.now(), username: email, password: $("rPass").value, name: $("rName").value, email, phone: $("rPhone").value, role: "user" });
  saveAll(); alert("Account created! You can now log in."); e.target.reset(); showAuth("login");
};
function logout() { sessionStorage.removeItem("me"); location.reload(); }
function start() {
  me = users.find(u => u.id == sessionStorage.getItem("me"));
  if (!me) return;
  $("front").classList.add("hidden"); $("app").classList.remove("hidden");
  $("who").textContent = `${me.name} (${me.role})`; setHeaderAvatar();
  go(me.role === "admin" ? "dashboard" : "browse");
}

// ---------- NAV ----------
async function go(t) {
  await saveChain;
  if (useServer) { await loadData(); if (!me) return logout(); setHeaderAvatar(); }
  tab = t;
  const tabs = me.role === "admin"
    ? [["dashboard", "Dashboard"], ["items", "Manage Items"], ["requests", "Requests"], ["borrowed", "Borrowed / Overdue"], ["history", "Borrow History"], ["inbox", "Messages"], ["users", "Users"], ["profile", "Profile"]]
    : [["browse", "Borrow Items"], ["mine", "My Borrowings"], ["history", "Borrow History"], ["inbox", "Messages"], ["profile", "My Profile"]];
  const un = unreadFor(me.id);
  $("nav").innerHTML = tabs.map(([k, l]) => `<button class="${k === t ? "active" : ""}" onclick="go('${k}')">${k === "inbox" && un ? `${l} (${un})` : l}</button>`).join("");
  ({ dashboard, items: itemsView, requests, borrowed, history, users: usersView, profile, browse, mine, inbox }[t])();
}
const openModal = h => { $("modal").innerHTML = `<div class="mbox">${h}</div>`; $("modal").classList.remove("hidden"); };
const closeModal = () => $("modal").classList.add("hidden");
const fmt = d => d ? new Date(d).toLocaleDateString() : "-";
const condText = c => c === "Good" ? "<span class='cond-yes'>Yes (Good)</span>" : c === "Damaged" ? "<span class='cond-no'>No (Damaged)</span>" : "-";
const initials = n => String(n).split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase();
const avatar = (u, cls = "") => u.photo ? `<img class="avatar ${cls}" src="${u.photo}">` : `<span class="avatar ${cls}">${esc(initials(u.name))}</span>`;
const setHeaderAvatar = () => $("hAvatar").innerHTML = avatar(me);
const view = h => { $("view").innerHTML = h; tick(); };

// ---------- ADMIN ----------
function dashboard() {
  view(`<h3>Dashboard</h3><div class="stats">
    <div class="stat"><b>${items.length}</b>Item Types</div>
    <div class="stat"><b>${borrows.filter(b => b.status === "pending").length}</b>Pending Requests</div>
    <div class="stat"><b>${borrows.filter(isActive).length}</b>Currently Borrowed</div>
    <div class="stat"><b>${borrows.filter(isOverdue).length}</b>Overdue</div>
    <div class="stat"><b>${users.filter(u => u.role === "user").length}</b>Users</div></div>
    ${requestTables()}`);
}

function itemsView() {
  view(`<h3>Manage Items</h3>
  <div class="card"><form id="itemForm"><div class="row">
    <input id="iName" placeholder="Item name" required>
    <select id="iCat"><option>Balls</option><option>Apparel</option><option>Equipment</option><option>Accessories</option></select>
    <input id="iQty" type="number" min="0" placeholder="Quantity" required></div>
    <label>Item photo: <input id="iPhoto" type="file" accept="image/*"></label>
    <button class="btn">Add Item</button></form></div><br>
  <div class="grid">${items.map(i => `<div class="item">
    ${i.photo ? `<img src="${i.photo}">` : `<div class="noimg">No photo</div>`}
    <div class="body"><b>${esc(i.name)}</b><br>${esc(i.category)}<br>Total: ${i.qty} | Available: ${available(i)}<br>
    <button class="btn sm" onclick="editItem(${i.id})">Edit Qty</button>
    <button class="btn sm light" onclick="changePhoto(${i.id})">Photo</button>
    <button class="btn sm no" onclick="delItem(${i.id})">Delete</button></div></div>`).join("") || "<p>No items yet.</p>"}</div>
  <input type="file" id="photoChange" accept="image/*" class="hidden">`);
  $("itemForm").onsubmit = async e => {
    e.preventDefault();
    const f = $("iPhoto").files[0];
    items.push({ id: Date.now(), name: $("iName").value, category: $("iCat").value, qty: parseInt($("iQty").value), photo: f ? await toImg(f) : "" });
    saveAll(); itemsView();
  };
}
// resize photo so localStorage doesn't fill up
function toImg(file) {
  return new Promise(res => {
    const r = new FileReader();
    r.onload = () => { const im = new Image(); im.onload = () => {
      const s = Math.min(1, 400 / im.width), c = document.createElement("canvas");
      c.width = im.width * s; c.height = im.height * s;
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      res(c.toDataURL("image/jpeg", 0.7)); }; im.src = r.result; };
    r.readAsDataURL(file);
  });
}
function changePhoto(id) {
  const inp = $("photoChange"); inp.onchange = async () => {
    items.find(i => i.id === id).photo = await toImg(inp.files[0]); saveAll(); itemsView(); };
  inp.click();
}
function editItem(id) {
  const it = items.find(i => i.id === id), q = prompt("New total quantity:", it.qty);
  if (q !== null && !isNaN(q) && q >= 0) { it.qty = parseInt(q); saveAll(); itemsView(); }
}
function delItem(id) { if (confirm("Delete this item?")) { items = items.filter(i => i.id !== id); saveAll(); itemsView(); } }

function requestTables() {
  const p = borrows.filter(b => b.status === "pending"), r = borrows.filter(b => b.status === "returning");
  return `<h3>Borrow Requests</h3><div class="tw"><table><tr><th>User</th><th>Item</th><th>Qty</th><th>Time allowed</th><th>Purpose</th><th>Approve?</th></tr>
  ${p.map(b => `<tr><td>${esc(uname(b.userId))}</td><td>${esc(iname(b.itemId))}</td><td>${b.qty}</td><td>${BORROW_HOURS} hours</td><td>${esc(b.purpose || "")}</td>
  <td><button class="btn sm yes" onclick="decide(${b.id},true)">Yes</button><button class="btn sm no" onclick="decide(${b.id},false)">No</button></td></tr>`).join("") || `<tr><td colspan="6">No pending requests.</td></tr>`}</table></div><br>
  <h3>Return Requests (from users)</h3><div class="tw"><table><tr><th>User</th><th>Item</th><th>Qty</th><th>Return requested</th><th>User's note</th><th>Receive</th></tr>
  ${r.map(b => `<tr><td>${esc(uname(b.userId))}</td><td>${esc(iname(b.itemId))}</td><td>${b.qty}</td><td>${fmt(b.returnRequestedAt)}</td><td>${esc(b.returnNote || "")}</td>
  <td><button class="btn sm yes" onclick="returned(${b.id})">Receive &amp; check</button></td></tr>`).join("") || `<tr><td colspan="6">No return requests.</td></tr>`}</table></div>`;
}
function requests() { view(requestTables()); }
function decide(id, yes) {
  const b = borrows.find(x => x.id === id), it = items.find(i => i.id === b.itemId);
  if (yes && (!it || available(it) < b.qty)) return alert("Not enough stock available.");
    b.status = yes ? "approved" : "declined"; b.approvedAt = new Date().toISOString(); if (yes) b.dueAt = Date.now() + BORROW_HOURS * 3600000; saveAll(); tab === "dashboard" ? dashboard() : requests();
}

function borrowed() {
  const a = borrows.filter(isActive);
  view(`<h3>Borrowed Items</h3><div class="tw"><table><tr><th>User</th><th>Item</th><th>Qty</th><th>Time left</th><th>Status</th><th>Returned?</th><th>Message</th></tr>
  ${a.map(b => `<tr class="${isOverdue(b) ? "overdue" : ""}"><td>${esc(uname(b.userId))}</td><td>${esc(iname(b.itemId))}</td><td>${b.qty}</td><td>${timerCell(b)}</td>
  <td>${b.status === "returning" ? "<b style='color:#7c3aed'>Return requested</b>" : isOverdue(b) ? "<b style='color:#b91c1c'>OVERDUE</b>" : "On time"}</td>
  <td><button class="btn sm yes" onclick="returned(${b.id})">Yes</button></td>
  <td><button class="btn sm" onclick="msgTo(${b.userId}, ${b.id})">Message</button></td></tr>`).join("") || `<tr><td colspan="7">Nothing borrowed.</td></tr>`}</table></div>`);
}
function returned(id) {
  const b = borrows.find(x => x.id === id);
  openModal(`<h3>Return: ${esc(iname(b.itemId))}</h3><p>Borrower: ${esc(uname(b.userId))}</p><br>
    <label>Is the item in good condition?</label>
    <textarea id="remarks" rows="3" placeholder="Remarks (optional, e.g. torn, deflated, missing parts)"></textarea>
    <div class="acts"><button class="btn yes" onclick="finishReturn(${id}, true)">Yes (Good)</button>
    <button class="btn no" onclick="finishReturn(${id}, false)">No (Damaged)</button></div>
    <div class="acts"><button class="btn light" onclick="closeModal()">Cancel</button></div>`);
}
function finishReturn(id, good) {
  const b = borrows.find(x => x.id === id);
  Object.assign(b, { status: "returned", returnedAt: new Date().toISOString(), condition: good ? "Good" : "Damaged", remarks: $("remarks").value });
  saveAll(); closeModal(); borrowed();
}
let chatWith = null, chatDraft = "";
function openChat(id, draft) { chatWith = id; chatDraft = draft || ""; go("inbox"); }
function delMsg(id) {
  const m = messages.find(x => x.id === id);
  if (!m || (m.fromId !== me.id && m.toId !== me.id)) return;
  if (confirm("Delete this message? It will be removed for both of you.")) { messages = messages.filter(x => x.id !== id); saveAll(); inbox(); updateBadge(); }
}
function clearChat(otherId) {
  const n = convo(me.id, otherId).length;
  if (n && confirm(`Delete all ${n} messages in this chat? They will be removed for both of you.`)) {
    messages = messages.filter(m => !((m.fromId === me.id && m.toId === otherId) || (m.fromId === otherId && m.toId === me.id)));
    saveAll(); inbox(); updateBadge();
  }
}
function msgTo(userId, borrowId) {
  const bw = borrowId ? borrows.find(x => x.id === borrowId) : null;
  const def = bw ? (isOverdue(bw) ? `Your borrowed item "${iname(bw.itemId)}" is overdue (it was due ${dueText(bw)}). Please return it as soon as possible.` : `Regarding your borrowed item "${iname(bw.itemId)}": `) : "";
  openChat(userId, def);
}

function history() {
  const admin = me.role === "admin";
  const h = borrows.filter(b => admin || b.userId === me.id).slice().reverse();
  view(`<h3>Borrow History</h3><div class="tw"><table><tr>${admin ? "<th>User</th>" : ""}<th>Item</th><th>Qty</th><th>Requested</th><th>Due</th><th>Returned</th><th>Good condition?</th><th>Remarks</th><th>Status</th>${admin ? "<th>Action</th>" : ""}</tr>
  ${h.map(b => `<tr class="${isOverdue(b) ? "overdue" : ""}">${admin ? `<td>${esc(uname(b.userId))}</td>` : ""}<td>${esc(iname(b.itemId))}</td><td>${b.qty}</td>
  <td>${fmt(b.requestedAt || b.id)}</td><td>${dueText(b)}</td><td>${fmt(b.returnedAt)}</td><td>${condText(b.condition)}</td><td>${esc(b.remarks || "")}</td>
  <td><span class="badge b-${b.status}">${isOverdue(b) ? "overdue" : b.status}</span></td>
  ${admin ? `<td>${b.status === "returned" || b.status === "declined" ? `<button class="btn sm no" onclick="delHistory(${b.id})">Delete</button>` : "-"}</td>` : ""}</tr>`).join("") || `<tr><td colspan="10">No history yet.</td></tr>`}</table></div>
  ${admin && h.some(b => b.status === "returned" || b.status === "declined") ? `<br><button class="btn no" onclick="clearHistory()">Delete all completed history</button><p class="hint">Only returned and declined records can be deleted. Active and pending requests are kept.</p>` : ""}`);
}

function delHistory(id) {
  if (me.role !== "admin") return;
  const b = borrows.find(x => x.id === id);
  if (!b || !(b.status === "returned" || b.status === "declined")) return alert("Only returned or declined records can be deleted.");
  if (confirm("Delete this history record? This cannot be undone.")) { borrows = borrows.filter(x => x.id !== id); saveAll(); history(); }
}
function clearHistory() {
  if (me.role !== "admin") return;
  const n = borrows.filter(b => b.status === "returned" || b.status === "declined").length;
  if (n && confirm(`Delete all ${n} completed history records? This cannot be undone.`)) {
    borrows = borrows.filter(b => !(b.status === "returned" || b.status === "declined")); saveAll(); history();
  }
}

function usersView() {
  view(`<h3>Users</h3><div class="tw"><table><tr><th>Name</th><th>UB Email</th><th>Phone</th><th>Role</th><th></th></tr>
  ${users.map(u => `<tr><td>${avatar(u, "xs")}${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.phone)}</td><td>${u.role}</td>
  <td>${u.role === "user" ? `<button class="btn sm" onclick="msgTo(${u.id})">Message</button><button class="btn sm no" onclick="delUser(${u.id})">Delete</button>` : ""}</td></tr>`).join("")}</table></div>`);
}
function delUser(id) { if (confirm("Delete this user?")) { users = users.filter(u => u.id !== id); saveAll(); usersView(); } }

// ---------- USER ----------
function browse() {
  view(`<h3>Available Items</h3><div class="grid">${items.map(i => `<div class="item">
    ${i.photo ? `<img src="${i.photo}">` : `<div class="noimg">No photo</div>`}
    <div class="body"><b>${esc(i.name)}</b><br>${esc(i.category)}<br>Available: ${available(i)}<br>
    <button class="btn sm" ${available(i) < 1 ? "disabled" : ""} onclick="request(${i.id})">Borrow</button></div></div>`).join("") || "<p>No items yet.</p>"}</div>`);
}
function request(id) {
  const it = items.find(i => i.id === id), max = available(it);
  openModal(`<h3>Borrow Item</h3>${it.photo ? `<img src="${it.photo}">` : ""}
    <p><b>${esc(it.name)}</b> (${esc(it.category)}), available: ${max}</p><br>
    <form id="bf">
      <label>Quantity<input id="bQty" type="number" min="1" max="${max}" value="1" required></label>
      <p class="hint" style="text-align:left">&#9201; Borrowing time: <b>${BORROW_HOURS} hours</b>, starting when the admin approves. Late returns are marked overdue.</p>
      <label>Purpose / Activity<input id="bPurpose" placeholder="e.g. PE class, intramurals" required></label>
      <p><b>Confirm this borrow request?</b></p>
      <div class="acts"><button class="btn yes">Yes</button><button type="button" class="btn no" onclick="closeModal()">No</button></div>
    </form>`);
  $("bf").onsubmit = e => {
    e.preventDefault();
    const q = parseInt($("bQty").value);
    if (q < 1 || q > available(it)) return alert("Not enough available.");
    borrows.push({ id: Date.now(), userId: me.id, itemId: id, qty: q, purpose: $("bPurpose").value, status: "pending", requestedAt: new Date().toISOString() });
    saveAll(); closeModal(); alert("Request sent. Wait for admin approval."); go("mine");
  };
}
function mine() {
  const m = borrows.filter(b => b.userId === me.id && b.status !== "returned" && b.status !== "declined");
  view(`<h3>My Borrowings</h3>${m.some(isOverdue) ? `<div class="alert">&#9200; Time is up for ${m.filter(isOverdue).length} item(s). Please return them now using the Return Item button.</div>` : ""}<div class="tw"><table><tr><th>Item</th><th>Qty</th><th>Time left</th><th>Status</th><th>Action</th></tr>
  ${m.map(b => `<tr class="${isOverdue(b) ? "overdue" : ""}"><td>${esc(iname(b.itemId))}</td><td>${b.qty}</td><td>${timerCell(b)}</td>
  <td><span class="badge b-${b.status}">${isOverdue(b) ? "overdue" : b.status === "returning" ? "return pending" : b.status}</span></td>
  <td>${b.status === "approved" ? `<button class="btn sm" onclick="userReturn(${b.id})">Return Item</button>` : b.status === "returning" ? "Waiting for admin" : "-"}</td></tr>`).join("") || `<tr><td colspan="5">No active borrowings. See Borrow History for past records.</td></tr>`}</table></div>`);
}
function userReturn(id) {
  const b = borrows.find(x => x.id === id);
  openModal(`<h3>Return: ${esc(iname(b.itemId))}</h3><p>Qty: ${b.qty} | Due: ${dueText(b)}</p><br>
    <label>Note for admin (optional)</label>
    <textarea id="rnote" rows="3" placeholder="e.g. returned to the PE office"></textarea>
    <p><b>Submit return of this item?</b></p>
    <div class="acts"><button class="btn yes" onclick="submitReturn(${id})">Yes</button><button class="btn no" onclick="closeModal()">No</button></div>`);
}
function submitReturn(id) {
  const b = borrows.find(x => x.id === id);
  Object.assign(b, { status: "returning", returnRequestedAt: new Date().toISOString(), returnNote: $("rnote").value });
  saveAll(); closeModal(); alert("Return submitted. Please hand the item to the admin to be checked."); mine();
}
function inbox() {
  const admin = me.role === "admin";
  const other = admin ? chatWith : (adminUser() || {}).id;
  if (admin && !other) {
    const us = users.filter(u => u.role === "user");
    view(`<h3>Messages</h3>${us.map(u => {
      const c = convo(me.id, u.id), last = c[c.length - 1], un = unreadFor(me.id, u.id);
      return `<div class="msg chatrow" onclick="openChat(${u.id})">${avatar(u, "xs")}<b>${esc(u.name)}</b> ${un ? `<span class="badge b-pending">${un} new</span>` : ""}<br><small>${last ? esc(last.text.slice(0, 70)) : "No messages yet. Click to start a chat."}</small></div>`;
    }).join("") || "<p>No users yet.</p>"}`);
    return;
  }
  const o = users.find(u => u.id === other);
  if (!o) { view("<h3>Messages</h3><p>No admin account found.</p>"); return; }
  let changed = false;
  messages.forEach(m => { if (m.toId === me.id && m.fromId === other && !m.read) { m.read = true; changed = true; } });
  if (changed) saveAll();
  const c = convo(me.id, other);
  view(`<h3>${admin ? `<button class="btn sm light" onclick="openChat(null)">&larr; All chats</button> ` : ""}Chat with ${esc(o.name)}${admin ? "" : " (Admin)"}</h3>
    ${c.length ? `<div style="text-align:right;margin-bottom:6px"><button class="btn sm no" onclick="clearChat(${other})">Clear chat</button></div>` : ""}
    <div class="chat" id="chatBox">${c.map(m => `<div class="bubble ${m.fromId === me.id ? "mine" : "theirs"}"><div>${m.auto ? "<b>&#9200; Automatic reminder</b><br>" : ""}${esc(m.text)}</div><small>${esc(m.date)} &middot; <a class="mdel" onclick="delMsg(${m.id})">Delete</a></small></div>`).join("") || "<p>No messages yet. Say hello!</p>"}</div>
    <form id="chatForm" class="chatform"><textarea id="chatText" rows="2" placeholder="Type a message...">${esc(chatDraft)}</textarea><button class="btn">Send</button></form>`);
  chatDraft = "";
  const box = $("chatBox"); box.scrollTop = box.scrollHeight;
  $("chatForm").onsubmit = e => {
    e.preventDefault();
    const t = $("chatText").value.trim(); if (!t) return;
    messages.push({ id: Date.now(), fromId: me.id, toId: other, text: t, date: new Date().toLocaleString(), read: false });
    saveAll(); inbox();
  };
}

// ---------- PROFILE (everyone) ----------
function profile() {
  let photo = me.photo || "";
  const draw = () => $("ppreview").innerHTML = avatar({ name: me.name, photo }, "lg");
  view(`<h3>Profile &amp; Account</h3><div class="card"><form id="pf">
    <div class="ph"><div id="ppreview"></div>
      <label>Profile photo<input id="pPhoto" type="file" accept="image/*"></label>
      <button type="button" class="btn sm no" id="pRemove">Remove photo</button></div>
    <label>Full name<input id="pName" value="${esc(me.name)}" required></label>
    <label>UB email (used to log in)<input id="pEmail" type="email" value="${esc(me.email)}" required></label>
    <label>Contact number<input id="pPhone" value="${esc(me.phone)}"></label>
    <label>New password (leave blank to keep)<input id="pPass" type="password"></label>
    <button class="btn">Save Changes</button></form></div>`);
  draw();
  $("pPhoto").onchange = async () => { const f = $("pPhoto").files[0]; if (f) { photo = await toImg(f); draw(); } };
  $("pRemove").onclick = () => { photo = ""; $("pPhoto").value = ""; draw(); };
  $("pf").onsubmit = e => {
    e.preventDefault();
    const em = $("pEmail").value.trim().toLowerCase();
    if (!isUB(em)) return alert("Email must end with @ub.edu.ph.");
    if (users.find(u => u.email.toLowerCase() === em && u.id !== me.id)) return alert("Email already used by another account.");
    Object.assign(me, { name: $("pName").value, email: em, username: em, phone: $("pPhone").value, photo });
    if ($("pPass").value) me.password = $("pPass").value;
    saveAll(); $("who").textContent = `${me.name} (${me.role})`; setHeaderAvatar(); alert("Profile updated!");
  };
}

loadData().then(() => { if (sessionStorage.getItem("me")) start(); });

// auto-refresh (every 5 seconds) so admin and users see each other's updates and messages
setInterval(async () => {
  if (!useServer || !me || !$("modal").classList.contains("hidden")) return;
  await saveChain; const old = ver; await loadData();
  if (!me) return logout();
  updateBadge();
  const typing = tab === "inbox" && $("chatText") && $("chatText").value;
  if (ver !== old && !typing && ["dashboard", "requests", "borrowed", "history", "mine", "inbox", "browse"].includes(tab)) go(tab);
}, 5000);