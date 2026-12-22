"use strict";
const { invoke } = window.__TAURI__.core;
// Liquid Glass layer (glass/islands.tsx). Undefined if it failed to load: plain controls take over.
const glass = window.WLGlass;

const LONG_TIMER_HOURS = 10; // a timer running longer than this was probably forgotten
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "BRL"];
const COLORS = ["#8a8f98", "#c08a5b", "#6f8f7a", "#7d7aa8", "#b06b6b", "#5f8ea8", "#b9a35c"]; // muted: the brand is monochrome

let data = { profile: {}, clients: [], entries: [], timer: null };
let view = "timer";
let selClientId = null;
const periodSel = {}; // clientId -> period number chosen in Horas/Invoice

/* ---------------- helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const uid = () => crypto.randomUUID();
const pad = (n) => String(n).padStart(2, "0");
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => dateStr(new Date());
const parseDate = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (s, n) => {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateStr(d);
};
const fmtClock = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};
const fmtH = (h) => (Math.round(h * 100) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const fmtHM = (sec) => `${Math.floor(sec / 3600)}h ${pad(Math.round((sec % 3600) / 60))}m`;
const money = (n, cur = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(n || 0);
const dayLabel = (s) => parseDate(s).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
const shortRange = (a, b) =>
  `${parseDate(a).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })} – ${parseDate(b).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" })}`;
const usDate = (s) => parseDate(s).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
const usRange = (a, b) =>
  `${parseDate(a).toLocaleDateString("en-US", { month: "short", day: "numeric" })} to ${parseDate(b).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;

/** Accepts "1.5", "1,5", "1:30" or "1h30". Returns hours or NaN. */
function parseHours(str) {
  const s = String(str).trim().toLowerCase().replace(",", ".");
  const m = s.match(/^(\d+)\s*[:h]\s*(\d{1,2})?\s*m?$/);
  if (m) return Number(m[1]) + Number(m[2] || 0) / 60;
  return s === "" ? NaN : Number(s);
}

const clients = () => data.clients.filter((c) => !c.archived);
const clientById = (id) => data.clients.find((c) => c.id === id);
const elapsed = () => (data.timer ? (Date.now() - data.timer.started_at) / 1000 : 0);

function toast(msg, isError = false) {
  if (glass) return glass.toast(msg, isError);
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("error", isError);
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), isError ? 6000 : 2600);
}

async function persist(next) {
  try {
    const updated_at = await invoke("save", { data: next });
    data = { ...next, updated_at };
    return true;
  } catch (e) {
    toast(`Não foi possível salvar: ${e}`, true);
    return false;
  }
}

async function currentPeriod(clientId) {
  if (periodSel[clientId]) return periodSel[clientId];
  const p = await invoke("current_period", { clientId, today: todayStr() });
  // Invoice defaults to the last completed period (same rule as the spreadsheet); Horas to the running one.
  return view === "invoice" ? Math.max(1, p - 1) : p;
}

const clientOptions = (selected, list = clients()) =>
  list.map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? "selected" : ""}>${esc(c.name)}</option>`).join("");

function ensureSelected() {
  if (!clientById(selClientId) || clientById(selClientId).archived) selClientId = clients()[0]?.id ?? null;
}

/* ---------------- navigation ---------------- */
async function go(next) {
  view = next;
  Object.keys(periodSel).forEach((k) => delete periodSel[k]); // each view opens on its default period
  document.querySelectorAll(".nav-item:not(.glass-nav)").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  glass?.refresh($("#nav"));
  await render();
}

let shownView = null;
async function render() {
  ensureSelected();
  const el = $("#view");
  const target = view;
  try {
    const html = await { timer: viewTimer, hours: viewHours, invoice: viewInvoice, clients: viewClients, profile: viewProfile }[view]();
    if (target !== view) return; // the user moved on while this view was loading
    if (glass && shownView === view) glass.update(el, html);
    else if (glass) glass.replace(el, html);
    else el.innerHTML = html;
  } catch (e) {
    el.innerHTML = `<div class="card glass empty">Algo deu errado: ${esc(e)}</div>`;
  }
  if (shownView !== view) {
    el.classList.remove("view-enter");
    void el.offsetWidth;
    el.classList.add("view-enter");
    shownView = view;
  }
  renderSidebarTimer();
}

function noClients() {
  return `<h1>Bem-vindo</h1>
  <div class="card glass empty stack" style="align-items:center">
    <p>Cadastre a primeira empresa para começar a registrar horas.</p>
    <span data-island="button"><button class="btn primary" data-action="new-client">Adicionar empresa</button></span>
  </div>`;
}

/* ---------------- Timer view ---------------- */
async function viewTimer() {
  if (!clients().length) return noClients();
  const t = data.timer;
  const timerClient = t ? clientById(t.client_id) : null;
  const c = clientById(t ? t.client_id : selClientId) || clients()[0];
  const today = todayStr();
  const period = await invoke("current_period", { clientId: c.id, today });
  const inv = await invoke("build_invoice", { clientId: c.id, period });
  const week = inv.lines.find((l) => l.start <= today && today <= l.end) || inv.lines[0];
  const pct = c.weekly_min > 0 ? Math.min(1, week.hours_worked / c.weekly_min) : 1;

  const logged = new Set(data.entries.filter((e) => e.client_id === c.id).map((e) => e.date));
  const missing = [];
  for (let d = inv.start; d < today && d <= inv.end; d = addDays(d, 1)) {
    const wd = parseDate(d).getDay();
    if (wd !== 0 && wd !== 6 && !logged.has(d)) missing.push(d);
  }

  const todays = data.entries.filter((e) => e.date === today);
  const todaySecs = todays.reduce((a, e) => a + e.seconds, 0);
  const longRun = t && elapsed() / 3600 > LONG_TIMER_HOURS;

  return `
  <h1>${t ? "Trabalhando" : "Timer"}</h1>
  ${longRun ? `<div class="banner" style="margin-bottom:17px">O timer está ligado há mais de ${LONG_TIMER_HOURS}h. Esqueceu de parar? Ao parar, você poderá ajustar as horas.</div>` : ""}
  <div class="grid two">
    <section class="glass timer-card">
      ${
        t
          ? `<div class="row between"><div class="row"><span class="dot" style="background:${esc(timerClient?.color)}"></span><strong>${esc(timerClient?.name ?? "Empresa removida")}</strong></div>
             <span class="muted">desde ${new Date(t.started_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span></div>`
          : `<div class="field" data-key="t-client-field" data-island="select" data-label="Empresa"><select id="t-client" aria-label="Empresa">${clientOptions(c.id)}</select></div>`
      }
      <div class="clock ${t ? "running" : ""}" data-clock>${fmtClock(elapsed())}</div>
      <div class="timer-meta muted">${t ? '<span class="pulse"></span>Gravando' : "Pronto para começar"}</div>
      <label class="field">No que você está trabalhando?
        <input id="t-notes" placeholder="Ex.: Editing 5 new clips" value="${esc(t?.notes ?? "")}" maxlength="300" />
      </label>
      <div class="row" style="justify-content:center">
        ${
          t
            ? `<span data-key="stop" data-island="slide" data-label="Deslize para parar" data-pending="Salvando" data-success="Registrado" data-error="Ainda rodando"><button class="btn stop big" data-action="stop">Parar</button></span>`
            : `<span data-key="start" data-island="button"><button class="btn go big" data-action="start">Iniciar</button></span>`
        }
      </div>
      <div class="row" style="justify-content:center">
        <button class="btn ghost" data-action="add-entry">+ Adicionar horas manualmente</button>
      </div>
    </section>

    <div class="stack">
      <section class="glass card tight">
        <h3>Esta semana · ${esc(c.name)}</h3>
        <div class="stat-value">${fmtH(week.hours_worked)}h <span class="muted">/ ${fmtH(c.weekly_min)}h mín.</span></div>
        <div class="meter"><span style="transform:scaleX(${pct})"></span></div>
        <div class="stat-sub">${week.hours_worked < c.weekly_min ? `Faltam ${fmtH(c.weekly_min - week.hours_worked)}h para o mínimo (cobrado mesmo assim)` : "Mínimo semanal atingido"}</div>
      </section>
      <section class="glass card tight">
        <h3>Período ${inv.number} · ${shortRange(inv.start, inv.end)}</h3>
        <div class="stat-value">${money(inv.total, c.currency)}</div>
        <div class="stat-sub">${fmtH(inv.hours_worked)}h trabalhadas · invoice em ${dayLabel(inv.date)}</div>
      </section>
      ${
        missing.length
          ? `<section class="glass card tight stack">
              <h3>Dias úteis sem registro</h3>
              <div class="row wrap">${missing.map((d) => `<button class="chip" data-action="add-entry" data-date="${d}" data-client="${esc(c.id)}">${dayLabel(d)}</button>`).join("")}</div>
              <div class="stat-sub">Esqueceu de marcar? Clique no dia para lançar.</div>
            </section>`
          : ""
      }
    </div>
  </div>

  <section class="glass card" style="margin-top:17px">
    <div class="row between"><h2 style="margin:0">Hoje</h2><span class="muted num">${fmtHM(todaySecs)}</span></div>
    ${entryList(todays, false)}
  </section>`;
}

function entryList(entries, groupByDay = true) {
  if (!entries.length) return `<div class="empty">Nenhum registro.</div>`;
  const sorted = [...entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let html = "";
  let last = null;
  for (const e of sorted) {
    if (groupByDay && e.date !== last) {
      const daySecs = sorted.filter((x) => x.date === e.date).reduce((a, x) => a + x.seconds, 0);
      html += `<div class="day-head"><span>${dayLabel(e.date)}</span><span class="num">${fmtHM(daySecs)}</span></div>`;
      last = e.date;
    }
    const c = clientById(e.client_id);
    html += `<div class="list-row">
      <span class="row"><span class="dot" style="background:${esc(c?.color ?? "#999")}"></span>${esc(c?.name ?? "—")}</span>
      <span class="num">${fmtH(e.seconds / 3600)}h</span>
      <span class="notes">${esc(e.notes) || '<span class="muted">sem descrição</span>'}</span>
      <span class="actions"><button class="btn small" data-action="edit-entry" data-id="${esc(e.id)}">Editar</button></span>
    </div>`;
  }
  return `<div class="list">${html}</div>`;
}

/* ---------------- Hours view ---------------- */
function periodNav(inv) {
  return `<div class="row" data-key="period-nav" data-island="group" data-label="Período">
    <button class="btn icon-btn" data-action="period" data-delta="-1" ${inv.period <= 1 ? "disabled" : ""} aria-label="Período anterior">‹</button>
    <span class="num" style="min-width:190px;text-align:center">${shortRange(inv.start, inv.end)}</span>
    <button class="btn icon-btn" data-action="period" data-delta="1" aria-label="Próximo período">›</button>
  </div>`;
}

async function viewHours() {
  if (!clients().length) return noClients();
  const c = clientById(selClientId);
  const period = await currentPeriod(c.id);
  const inv = await invoke("build_invoice", { clientId: c.id, period });
  const weeks = inv.lines
    .map(
      (l) => `<div class="glass card tight"><h3>${shortRange(l.start, l.end)}</h3>
        <div class="stat-value">${fmtH(l.hours_worked)}h</div>
        <div class="stat-sub">cobradas ${fmtH(l.hours_billed)}h · ${money(l.amount, c.currency)}</div></div>`,
    )
    .join("");
  return `
  <h1>Horas</h1>
  <div class="row wrap no-print" style="margin-bottom:17px">
    <div style="width:220px" data-key="sel-client-field" data-island="select" data-label="Empresa" data-hide-label><select id="sel-client" aria-label="Empresa">${clientOptions(c.id)}</select></div>
    ${periodNav(inv)}
    <span class="spacer"></span>
    <span data-island="button"><button class="btn primary" data-action="add-entry" data-client="${esc(c.id)}">+ Lançar horas</button></span>
  </div>
  <div class="grid three" style="margin-bottom:17px">
    ${weeks}
    <div class="glass card tight"><h3>Total do período</h3><div class="stat-value">${money(inv.total, c.currency)}</div>
      <div class="stat-sub">${fmtH(inv.hours_worked)}h trabalhadas · ${esc(inv.number)}</div></div>
  </div>
  <section class="glass card">${entryList(inv.entries)}</section>`;
}

/* ---------------- Invoice view ---------------- */
async function viewInvoice() {
  if (!clients().length) return noClients();
  const c = clientById(selClientId);
  const p = data.profile;
  const period = await currentPeriod(c.id);
  const inv = await invoke("build_invoice", { clientId: c.id, period });
  const cur = c.currency;
  const missingProfile = !p.name || !p.payment_details;
  return `
  <div class="no-print">
    <h1>Invoice</h1>
    <div class="row wrap" style="margin-bottom:17px">
      <div style="width:220px" data-key="sel-client-field" data-island="select" data-label="Empresa" data-hide-label><select id="sel-client" aria-label="Empresa">${clientOptions(c.id)}</select></div>
      ${periodNav(inv)}
      <span class="spacer"></span>
      <span data-island="button"><button class="btn" data-action="csv">Exportar CSV</button></span>
      <span data-island="button"><button class="btn primary" data-action="print">Imprimir / PDF</button></span>
    </div>
    ${missingProfile ? `<div class="banner" style="margin-bottom:17px">Complete seu Perfil (nome e dados de pagamento) para que apareçam no invoice. <button class="btn small" data-action="nav" data-view="profile">Abrir Perfil</button></div>` : ""}
  </div>
  <article class="paper">
    <h1>Invoice <span class="quiet">${esc(inv.number)}</span></h1>
    <div class="hdr">
      <div>
        <strong>${esc(p.name)}</strong><br>${esc(p.location)}<br>${esc(p.email)}
      </div>
      <div class="kv">
        <span>Invoice #</span><strong>${esc(inv.number)}</strong>
        <span>Invoice date</span><span>${usDate(inv.date)}</span>
        <span>Due date</span><span>${usDate(inv.due)}</span>
        <span>Period</span><span>${usRange(inv.start, inv.end)}</span>
      </div>
    </div>
    <div class="label">Bill to</div>
    <div><strong>${esc(c.name)}</strong>${c.contact ? `<br>${esc(c.contact)}` : ""}${c.address ? `<br>${esc(c.address)}` : ""}</div>
    <table>
      <thead><tr><th>Description</th><th class="r">Hours worked</th><th class="r">Hours billed</th><th class="r">Rate (${esc(cur)})</th><th class="r">Amount (${esc(cur)})</th></tr></thead>
      <tbody>${inv.lines
        .map(
          (l) => `<tr><td>${esc(l.description)}</td><td class="r">${l.hours_worked.toFixed(2)}</td><td class="r">${l.hours_billed.toFixed(2)}</td><td class="r">${money(l.rate, cur)}</td><td class="r">${money(l.amount, cur)}</td></tr>`,
        )
        .join("")}</tbody>
    </table>
    ${c.weekly_min > 0 ? `<div class="fine">Includes a weekly minimum of ${fmtH(c.weekly_min).replace(",", ".")} billable hours.</div>` : ""}
    <div class="total"><span>Total (${esc(cur)})</span><span class="num">${money(inv.total, cur)}</span></div>
    ${p.payment_method || p.payment_details ? `<div class="label">Payment</div><div>${esc(p.payment_method)}</div><div>${esc(p.payment_details)}</div>` : ""}
    <div class="label">Time log</div>
    <table class="log">
      <thead><tr><th>Date</th><th class="r">Hours</th><th>Client / project</th><th>Notes</th></tr></thead>
      <tbody>${
        inv.entries.length
          ? inv.entries.map((e) => `<tr><td>${usDate(e.date)}</td><td class="r">${(e.seconds / 3600).toFixed(2)}</td><td>${esc(c.name)}</td><td>${esc(e.notes)}</td></tr>`).join("")
          : `<tr><td colspan="4">No hours logged in this period.</td></tr>`
      }</tbody>
    </table>
  </article>`;
}

/* ---------------- Clients view ---------------- */
async function viewClients() {
  const cards = data.clients
    .map((c) => {
      const secs = data.entries.filter((e) => e.client_id === c.id).reduce((a, e) => a + e.seconds, 0);
      return `<div class="glass client-card" data-action="edit-client" data-id="${esc(c.id)}" tabindex="0" role="button">
        <span class="dot" style="background:${esc(c.color)}"></span>
        <div style="flex:1"><strong>${esc(c.name)}</strong>${c.archived ? ' <span class="muted">(arquivada)</span>' : ""}
          <div class="muted">${money(c.rate, c.currency)}/h · mín. ${fmtH(c.weekly_min)}h/semana · ${c.period_days === 7 ? "semanal" : "quinzenal"}</div></div>
        <span class="muted num">${fmtH(secs / 3600)}h no total</span>
      </div>`;
    })
    .join("");
  return `
  <div class="row between"><h1>Empresas</h1><span data-island="button"><button class="btn primary" data-action="new-client">+ Nova empresa</button></span></div>
  <div class="stack">${cards || `<div class="glass card empty">Nenhuma empresa ainda.</div>`}</div>`;
}

function thisMonday() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dateStr(d);
}

function clientForm(c) {
  const f = (k, label, type = "text", extra = "") =>
    `<label class="field ${extra}">${label}<input name="${k}" type="${type}" value="${esc(c[k])}" ${type === "number" ? 'step="any" min="0"' : ""} /></label>`;
  return `<form id="client-form" autocomplete="off" class="stack">
    <h2>${c.id ? "Editar empresa" : "Nova empresa"}</h2>
    <div class="form-grid">
      ${f("name", "Nome da empresa *", "text", "full")}
      ${f("contact", "Contato")}
      ${f("address", "Endereço")}
      <label class="field">Moeda<select name="currency">${CURRENCIES.map((x) => `<option ${x === c.currency ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      ${f("rate", "Valor por hora *", "number")}
      ${f("weekly_min", "Mínimo semanal (horas)", "number")}
      <label class="field">Ciclo de cobrança<select name="period_days">
        <option value="14" ${c.period_days !== 7 ? "selected" : ""}>Quinzenal (2 semanas)</option>
        <option value="7" ${c.period_days === 7 ? "selected" : ""}>Semanal</option></select></label>
      ${f("anchor", "Início do 1º período (segunda)", "date")}
      ${f("first_invoice_number", "Nº do 1º invoice", "number")}
      ${f("prefix", "Prefixo do invoice")}
      ${f("due_days", "Dias até o vencimento", "number")}
      ${f("description", "Descrição no invoice", "text", "full")}
      <label class="field full">Cor<div class="row">${COLORS.map((x) => `<label style="cursor:pointer"><input type="radio" name="color" value="${x}" ${x === c.color ? "checked" : ""} style="display:none"><span class="dot" style="width:24px;height:24px;background:${x};outline:${x === c.color ? "2px solid var(--text)" : "none"};outline-offset:2px"></span></label>`).join("")}</div></label>
    </div>
    <div class="row">
      ${c.id ? `<button type="button" class="btn ghost danger-text" data-action="archive-client" data-id="${esc(c.id)}">${c.archived ? "Desarquivar" : "Arquivar"}</button>` : ""}
      <span class="spacer"></span>
      <button type="button" class="btn" data-action="close-modal">Cancelar</button>
      <button type="submit" class="btn primary">Salvar</button>
    </div>
  </form>`;
}

function openClientModal(id) {
  const c = id
    ? { ...clientById(id) }
    : {
        id: "", name: "", contact: "", address: "", currency: "USD", rate: 0, weekly_min: 0, period_days: 14,
        anchor: thisMonday(), first_invoice_number: 1, prefix: "INV-", due_days: 2, description: "Services",
        color: COLORS[data.clients.length % COLORS.length], archived: false,
      };
  openModal(clientForm(c), (form) => saveClient(c, form));
}

async function saveClient(orig, form) {
  const v = Object.fromEntries(new FormData(form));
  const num = (k) => Number(v[k]);
  const errors = [];
  if (!v.name.trim()) errors.push("name");
  if (!(num("rate") >= 0)) errors.push("rate");
  if (!(num("weekly_min") >= 0)) errors.push("weekly_min");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.anchor)) errors.push("anchor");
  if (!(Number.isInteger(num("first_invoice_number")) && num("first_invoice_number") >= 1)) errors.push("first_invoice_number");
  if (!(Number.isInteger(num("due_days")) && num("due_days") >= 0)) errors.push("due_days");
  form.querySelectorAll("input").forEach((i) => i.classList.toggle("invalid", errors.includes(i.name)));
  if (errors.length) return toast("Confira os campos destacados.", true);

  const client = {
    ...orig,
    id: orig.id || uid(),
    name: v.name.trim(), contact: v.contact.trim(), address: v.address.trim(), currency: v.currency,
    rate: num("rate"), weekly_min: num("weekly_min"), period_days: Number(v.period_days), anchor: v.anchor,
    first_invoice_number: num("first_invoice_number"), prefix: v.prefix, due_days: num("due_days"),
    description: v.description.trim() || "Services", color: v.color || orig.color,
  };
  const list = orig.id ? data.clients.map((c) => (c.id === orig.id ? client : c)) : [...data.clients, client];
  if (await persist({ ...data, clients: list })) {
    delete periodSel[client.id];
    selClientId = client.id;
    closeModal();
    toast("Empresa salva");
    render();
  }
}

/* ---------------- Google Sheets sync ---------------- */
let syncCfg = { url: "", token: "" };

function setSyncStatus(ok, message) {
  const el = $("#sync-status");
  el.hidden = !syncCfg.url;
  el.innerHTML = `<span class="dot" style="background:${ok ? "var(--ok)" : ok === null ? "var(--warn)" : "var(--danger)"}"></span>${esc(message)}`;
}

/** Resolves to whether the sheet and the app are in step. */
async function syncNow(quiet = false) {
  if (!syncCfg.url) return false;
  setSyncStatus(null, "Sincronizando…");
  try {
    data = await invoke("sync_now");
    await render();
    if (!quiet) toast("Planilha sincronizada");
    return true;
  } catch (e) {
    toast(`Sincronização falhou: ${e}`, true);
    return false;
  }
}

async function copyScript() {
  const token = $("#sync-token").value.trim();
  if (token.length < 16) return toast("Token muito curto (mínimo 16 caracteres).", true);
  try {
    await invoke("set_sync", { url: syncCfg.url, token });
    syncCfg = { ...syncCfg, token };
    const src = (await (await fetch("apps-script.gs")).text()).replace("__TOKEN__", token);
    try {
      await navigator.clipboard.writeText(src);
      toast("Script copiado. Cole no Apps Script da planilha.");
    } catch {
      openModal(`<form class="stack"><h2>Script</h2><textarea rows="14" readonly>${esc(src)}</textarea>
        <div class="row"><span class="spacer"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div></form>`);
    }
  } catch (e) {
    toast(String(e), true);
  }
}

async function connectSheet() {
  const url = $("#sync-url").value.trim();
  const token = $("#sync-token").value.trim();
  try {
    await invoke("set_sync", { url, token });
    syncCfg = { url, token };
    if (!url) {
      toast("Sem URL, a planilha fica desconectada. Cole a URL do App da Web para conectar.", true);
      return false;
    }
    return await syncNow(Boolean(glass)); // the glass button shows its own success
  } catch (e) {
    toast(String(e), true);
    return false;
  }
}

function syncCard() {
  const token = syncCfg.token || crypto.randomUUID().replaceAll("-", "");
  return `<section class="glass card stack" style="max-width:720px;margin-top:17px">
    <div class="row between"><h2 style="margin:0">Google Sheets</h2>
      ${syncCfg.url ? '<span class="row muted"><span class="dot" style="background:var(--ok)"></span>Conectado</span>' : ""}</div>
    <p class="muted" style="margin:0">Guarda tudo numa planilha sua no Google Drive (abas Hours, Clients, Profile e Meta). Você pode editar a planilha à mão; o app pega a versão mais recente ao abrir ou ao clicar em sincronizar.</p>
    <ol class="muted" style="margin:0;padding-left:18px;line-height:1.7">
      <li>Clique em <strong>Copiar script</strong>.</li>
      <li>Na planilha: Extensões &gt; Apps Script. Apague o conteúdo, cole e salve.</li>
      <li>Implantar &gt; Nova implantação &gt; tipo <strong>App da Web</strong>. Executar como: <strong>Eu</strong>. Quem pode acessar: <strong>Qualquer pessoa</strong>. Autorize.</li>
      <li>Cole a URL do App da Web abaixo e clique em <strong>Conectar</strong>.</li>
    </ol>
    <div class="form-grid">
      <label class="field full">Token (fica no script e no app; não compartilhe. No segundo computador, cole aqui o mesmo token)<input id="sync-token" value="${esc(token)}" spellcheck="false" /></label>
      <label class="field full">URL do App da Web<input id="sync-url" value="${esc(syncCfg.url)}" placeholder="https://script.google.com/macros/s/…/exec" /></label>
    </div>
    <div class="row">
      ${syncCfg.url ? '<button type="button" class="btn ghost danger-text" data-action="sync-disconnect">Desconectar</button>' : ""}
      <span class="spacer"></span>
      <span data-island="button"><button type="button" class="btn" data-action="sync-copy">Copiar script</button></span>
      <span data-key="sync-connect" data-island="action" data-pending="Sincronizando" data-success="Sincronizado" data-error="Tentar de novo"><button type="button" class="btn primary" data-action="sync-connect">${syncCfg.url ? "Salvar e sincronizar" : "Conectar"}</button></span>
    </div>
  </section>`;
}

/* ---------------- theme ---------------- */
const THEMES = ["system", "light", "dark"];
const themePref = () => (THEMES.includes(localStorage.getItem("theme")) ? localStorage.getItem("theme") : "system");
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function applyTheme() {
  const pref = themePref();
  const resolved = pref === "system" ? (darkQuery.matches ? "dark" : "light") : pref;
  document.documentElement.dataset.theme = resolved;
  // Also tints the native title bar and Mica/vibrancy to match.
  window.__TAURI__.window?.getCurrentWindow().setTheme(pref === "system" ? null : pref).catch(() => {});
}
function setTheme(pref) {
  localStorage.setItem("theme", pref);
  applyTheme();
  // Only this card: a full render would wipe profile fields not saved yet.
  const card = $("#theme-card");
  if (!card) return;
  if (glass) glass.update(card, themeOptions());
  else card.innerHTML = themeOptions();
}
darkQuery.addEventListener("change", applyTheme);
applyTheme();

function themeCard() {
  return `<section id="theme-card" class="glass card stack" style="max-width:720px;margin-top:17px">${themeOptions()}</section>`;
}

function themeOptions() {
  const labels = { system: "Sistema", light: "Claro", dark: "Escuro" };
  return `<h2 style="margin:0">Aparência</h2>
    <div class="segmented" data-key="theme" data-island="tabs" data-label="Tema">${THEMES.map(
      (t) => `<button type="button" role="radio" aria-checked="${themePref() === t}" class="${themePref() === t ? "on" : ""}" data-action="theme" data-value="${t}">${labels[t]}</button>`,
    ).join("")}</div>`;
}

/* ---------------- Profile view ---------------- */
async function viewProfile() {
  const p = data.profile;
  const f = (k, label, extra = "") => `<label class="field ${extra}">${label}<input name="${k}" value="${esc(p[k])}" /></label>`;
  return `<h1>Perfil</h1>
  <form id="profile-form" autocomplete="off" class="glass card stack" style="max-width:720px">
    <p class="muted" style="margin:0">Esses dados aparecem no cabeçalho e no rodapé dos invoices. Ficam neste computador e, se conectada, na sua planilha Google.</p>
    <div class="form-grid">
      ${f("name", "Seu nome", "full")}
      ${f("location", "Localização")}
      ${f("email", "Email")}
      ${f("payment_method", "Forma de pagamento (ex.: Wise)", "full")}
      <label class="field full">Dados de pagamento<textarea name="payment_details" rows="3">${esc(p.payment_details)}</textarea></label>
    </div>
    <div class="row"><span class="spacer"></span><span data-island="button"><button class="btn primary" type="submit">Salvar perfil</button></span></div>
  </form>
  ${themeCard()}
  ${syncCard()}`;
}

/* ---------------- entry modal ---------------- */
function openEntryModal(entry, { isNew, warn, onSaved } = {}) {
  const html = `<form id="entry-form" autocomplete="off" class="stack">
    <h2>${isNew ? "Lançar horas" : "Editar registro"}</h2>
    ${warn ? `<div class="banner">${esc(warn)}</div>` : ""}
    <div class="form-grid">
      <label class="field full">Empresa<select name="client_id">${clientOptions(entry.client_id, data.clients.filter((c) => !c.archived || c.id === entry.client_id))}</select></label>
      <label class="field">Data<input type="date" name="date" value="${esc(entry.date)}" required /></label>
      <label class="field">Horas (1.5 ou 1:30)<input name="hours" value="${entry.seconds ? fmtH(entry.seconds / 3600).replace(",", ".") : ""}" placeholder="2:30" autofocus /></label>
      <label class="field full">Notas<input name="notes" value="${esc(entry.notes)}" maxlength="300" placeholder="O que foi feito" /></label>
    </div>
    <div class="row">
      ${isNew ? "" : `<button type="button" class="btn ghost danger-text" data-action="delete-entry" data-id="${esc(entry.id)}">Excluir</button>`}
      <span class="spacer"></span>
      <button type="button" class="btn" data-action="close-modal">Cancelar</button>
      <button type="submit" class="btn primary">Salvar</button>
    </div>
  </form>`;
  openModal(html, async (form) => {
    const v = Object.fromEntries(new FormData(form));
    const hours = parseHours(v.hours);
    const bad = [];
    if (!(hours > 0 && hours <= 24)) bad.push("hours");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) bad.push("date");
    form.querySelectorAll("input").forEach((i) => i.classList.toggle("invalid", bad.includes(i.name)));
    if (bad.length) return toast("Informe uma data e entre 0 e 24 horas.", true);
    const hoursUnchanged = entry.seconds && Math.abs(hours - entry.seconds / 3600) < 0.005;
    const seconds = hoursUnchanged ? entry.seconds : Math.round(hours * 3600);
    const next = { ...entry, client_id: v.client_id, date: v.date, seconds, notes: v.notes.trim() };
    const entries = isNew ? [...data.entries, next] : data.entries.map((e) => (e.id === entry.id ? next : e));
    const base = onSaved ? onSaved(data) : data;
    if (await persist({ ...base, entries })) {
      closeModal();
      toast(isNew ? "Horas lançadas" : "Registro atualizado");
      render();
    }
  });
}

/* ---------------- modal plumbing ---------------- */
let modalSubmit = null;
function openModal(html, onSubmit) {
  if (glass) {
    glass.openModal(html);
    modalSubmit = onSubmit;
    return;
  }
  const m = $("#modal");
  m.innerHTML = html;
  modalSubmit = onSubmit;
  if (!m.open) m.showModal();
  $("[autofocus]", m)?.focus();
}
function closeModal() {
  if (glass) {
    glass.closeModal();
    modalSubmit = null;
    return;
  }
  const m = $("#modal");
  if (m.open) m.close();
  modalSubmit = null;
}

/* ---------------- timer actions ---------------- */
async function startTimer() {
  const clientId = $("#t-client")?.value || selClientId;
  if (!clientId) return;
  selClientId = clientId;
  const notes = $("#t-notes")?.value.trim() ?? "";
  if (await persist({ ...data, timer: { client_id: clientId, started_at: Date.now(), notes } })) render();
}

const STOPPED_PAUSE_MS = 1100; // lets the slide show its check before the start button returns

/** Resolves to whether the timer stopped (false: still running, waiting for the user or not saved). */
async function stopTimer() {
  const stopped = () => (glass ? setTimeout(render, STOPPED_PAUSE_MS) : render());
  const t = data.timer;
  if (!t) return true;
  const notes = $("#t-notes")?.value.trim() ?? t.notes;
  const secs = Math.round(elapsed());
  // shortcut: a session that crosses midnight is booked on the start day; split manually if needed.
  const entry = { id: uid(), client_id: t.client_id, date: dateStr(new Date(t.started_at)), seconds: secs, notes };
  const clearTimer = (d) => ({ ...d, timer: null });
  if (secs / 3600 > LONG_TIMER_HOURS || secs > 24 * 3600) {
    openEntryModal(
      { ...entry, seconds: Math.min(secs, 24 * 3600) },
      { isNew: true, warn: `O timer ficou ligado ${fmtHM(secs)}. Esqueceu de parar? Ajuste as horas antes de salvar.`, onSaved: clearTimer },
    );
    return false;
  }
  if (secs < 60) {
    if (!(await persist(clearTimer(data)))) return false;
    toast("Menos de 1 minuto: nada foi registrado.");
    stopped();
    return true;
  }
  if (!(await persist({ ...clearTimer(data), entries: [...data.entries, entry] }))) return false;
  toast(`${fmtHM(secs)} registradas`);
  stopped();
  return true;
}

function renderSidebarTimer() {
  const box = $("#sidebar-timer");
  const t = data.timer;
  box.hidden = !t;
  if (!t) return;
  box.innerHTML = `<span class="pulse"></span>${esc(clientById(t.client_id)?.name ?? "")}<strong data-clock>${fmtClock(elapsed())}</strong>`;
}

/* ---------------- events ---------------- */
document.addEventListener("click", async (ev) => {
  const nav = ev.target.closest(".nav-item");
  if (nav) return go(nav.dataset.view);
  if (ev.target.closest("#sidebar-timer")) return go("timer");
  if (ev.target.closest("#theme-toggle")) {
    return setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  }
  if (ev.target.closest("#sync-status")) return syncNow();
  if (ev.target.closest("#update-pill")) return installUpdate();
  if (ev.target.closest("#app-version")) return checkForUpdate(true);
  const a = ev.target.closest("[data-action]");
  if (!a) return;
  const { action, id } = a.dataset;
  switch (action) {
    case "start": return startTimer();
    case "stop": return stopTimer();
    case "nav": return go(a.dataset.view);
    case "add-entry": {
      const clientId = a.dataset.client || $("#t-client")?.value || selClientId;
      return openEntryModal({ id: uid(), client_id: clientId, date: a.dataset.date || todayStr(), seconds: 0, notes: "" }, { isNew: true });
    }
    case "edit-entry": {
      const e = data.entries.find((x) => x.id === id);
      return e && openEntryModal(e);
    }
    case "delete-entry": {
      if (a.dataset.confirm !== "1") {
        a.dataset.confirm = "1";
        a.textContent = "Confirmar exclusão";
        return;
      }
      if (await persist({ ...data, entries: data.entries.filter((e) => e.id !== id) })) {
        closeModal();
        toast("Registro excluído");
        render();
      }
      return;
    }
    case "close-modal": return closeModal();
    case "theme": return setTheme(a.dataset.value);
    case "sync-copy": return copyScript();
    case "sync-connect": return connectSheet();
    case "sync-disconnect":
      try {
        await invoke("set_sync", { url: "", token: syncCfg.token });
        syncCfg = { ...syncCfg, url: "" };
        $("#sync-status").hidden = true;
        render();
      } catch (e) {
        toast(String(e), true);
      }
      return;
    case "new-client": return openClientModal(null);
    case "edit-client": return openClientModal(id);
    case "archive-client": {
      const list = data.clients.map((c) => (c.id === id ? { ...c, archived: !c.archived } : c));
      if (await persist({ ...data, clients: list })) {
        closeModal();
        render();
      }
      return;
    }
    case "period": {
      const cur = await currentPeriod(selClientId);
      periodSel[selClientId] = Math.max(1, cur + Number(a.dataset.delta));
      return render();
    }
    case "print":
      try {
        await invoke("print_page");
      } catch (e) {
        window.print();
      }
      return;
    case "csv":
      try {
        const path = await invoke("export_csv", { clientId: selClientId, period: await currentPeriod(selClientId) });
        toast(`CSV salvo em ${path}`);
      } catch (e) {
        toast(`Falha ao exportar: ${e}`, true);
      }
      return;
  }
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && ev.target.closest?.(".client-card")) ev.target.click();
});

document.addEventListener("change", async (ev) => {
  if (ev.target.id === "sel-client" || ev.target.id === "t-client") {
    selClientId = ev.target.value;
    if (ev.target.id === "sel-client" || !data.timer) render();
  }
  if (ev.target.id === "t-notes" && data.timer) {
    await persist({ ...data, timer: { ...data.timer, notes: ev.target.value.trim() } });
  }
});

document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  if (form.id === "profile-form") {
    const v = Object.fromEntries(new FormData(form));
    const profile = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x).trim()]));
    if (await persist({ ...data, profile })) toast("Perfil salvo");
    return;
  }
  if (modalSubmit) modalSubmit(form);
});

$("#modal").addEventListener("close", () => (modalSubmit = null));

setInterval(() => {
  if (!data.timer) return;
  const txt = fmtClock(elapsed());
  document.querySelectorAll("[data-clock]").forEach((el) => (el.textContent = txt));
}, 1000);

/* ---------------- auto-update ---------------- */
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

let appVersion = "";

function setVersionLabel(text) {
  $("#app-version").textContent = appVersion ? `v${appVersion} · ${text}` : text;
}

// manual = user clicked the version line: report the result; otherwise stay silent
async function checkForUpdate(manual = false) {
  const btn = $("#app-version");
  btn.disabled = true;
  setVersionLabel("verificando…");
  try {
    const info = await invoke("check_update");
    const pill = $("#update-pill");
    pill.hidden = !info;
    if (info) pill.innerHTML = `<strong>Atualização ${esc(info.version)}</strong>Clique para instalar e reiniciar`;
    setVersionLabel(info ? `nova versão ${info.version}` : "atualizado");
    if (manual && !info) toast("Você já está na versão mais recente.");
  } catch (e) {
    setVersionLabel("verificar atualizações");
    if (manual) toast(`Não deu para verificar: ${e}`, true);
  } finally {
    btn.disabled = false;
  }
}

async function installUpdate() {
  if (data.timer) return toast("Pare o timer antes de atualizar.", true);
  const pill = $("#update-pill");
  pill.disabled = true;
  pill.innerHTML = "<strong>Baixando…</strong>O app reinicia sozinho";
  try {
    await invoke("install_update");
  } catch (e) {
    pill.disabled = false;
    toast(`Falha ao atualizar: ${e}`, true);
    checkForUpdate();
  }
}

/* ---------------- liquid glass ---------------- */
if (glass) {
  // The slide and the action button show the outcome themselves: a rejection sends them back.
  const settle = (work) => async () => {
    if (!(await work())) throw new Error("not done");
  };
  glass.handlers.stop = settle(stopTimer);
  glass.handlers["sync-connect"] = settle(connectSheet);
  glass.onModalClose(() => (modalSubmit = null));
  glass.mount(document);
}

/* ---------------- boot ---------------- */
(async function boot() {
  if (/Mac/.test(navigator.userAgent)) document.body.classList.add("mac");
  try {
    if (!(await invoke("vibrancy_ok"))) document.body.classList.add("no-vibrancy");
    data = await invoke("load");
    syncCfg = await invoke("get_sync");
    window.__TAURI__.event.listen("sync-status", (ev) => setSyncStatus(ev.payload.ok, ev.payload.message));
  } catch (e) {
    toast(`Erro ao carregar dados: ${e}`, true);
  }
  window.__TAURI__.app.getVersion().catch(() => "").then((v) => {
    appVersion = v;
    checkForUpdate();
  });
  setInterval(() => checkForUpdate(), UPDATE_EVERY_MS);
  await go(data.clients.length ? "timer" : "clients");
  if (syncCfg.url) {
    await syncNow(true);
    if (view === "clients" && data.clients.length) await go("timer");
  }
})();
