(() => {
  "use strict";

  const $app = document.getElementById("app");
  const $topnav = document.getElementById("topnav");
  const $toast = document.getElementById("toast");

  const state = {
    user: null,
    view: "landing",       // landing | login | signup | dashboard | workspace
    authError: "",
    projects: [],
    currentProjectId: null,
    project: null,
    tables: [],
    currentTable: null,
    tableData: null,
    wsTab: "console",       // console | tables | connect
    apiKeys: [],
    queryText: "",
    queryResult: null,
    queryRunning: false,
    showNewProjectModal: false,
    showDeleteConfirm: null,
  };

  function esc(s) {
    if (s === null || s === undefined) return "";
    return String(s).replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }

  function fmtBytes(n) {
    if (!n) return "0 KB";
    const kb = n / 1024;
    if (kb < 1024) return kb.toFixed(1) + " KB";
    return (kb / 1024).toFixed(2) + " MB";
  }

  function fmtDate(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function fmtDateTime(ts) {
    if (!ts) return "—";
    const d = new Date(ts * 1000);
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function toast(msg, isErr) {
    $toast.textContent = msg;
    $toast.className = "toast show" + (isErr ? " err" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { $toast.className = "toast"; }, 2600);
  }

  async function api(method, url, body) {
    const opts = { method, headers: {}, credentials: "same-origin" };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) {
      const msg = (data && data.error) || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  // ---------------- navigation ----------------

  function goto(view, extra) {
    state.view = view;
    state.authError = "";
    Object.assign(state, extra || {});
    render();
    window.scrollTo({ top: 0 });
  }

  async function openProject(id) {
    try {
      state.currentProjectId = id;
      const proj = state.projects.find((p) => p.id === id);
      state.project = proj || null;
      state.wsTab = "console";
      state.queryText = "";
      state.queryResult = null;
      goto("workspace");
      await refreshTables();
      await refreshKeys();
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function refreshProjects() {
    const data = await api("GET", "/api/projects");
    state.projects = data.projects;
  }

  async function refreshTables() {
    const data = await api("GET", `/api/projects/${state.currentProjectId}/tables`);
    state.tables = data.tables;
  }

  async function refreshKeys() {
    const data = await api("GET", `/api/projects/${state.currentProjectId}/keys`);
    state.apiKeys = data.keys;
  }

  // ---------------- render root ----------------

  function render() {
    renderTopnav();
    document.getElementById("sitefooter").style.display = state.view === "workspace" ? "none" : "flex";
    switch (state.view) {
      case "landing": $app.innerHTML = viewLanding(); break;
      case "login": $app.innerHTML = viewAuth("login"); wireAuthForm(); break;
      case "signup": $app.innerHTML = viewAuth("signup"); wireAuthForm(); break;
      case "dashboard": $app.innerHTML = viewDashboard(); wireDashboard(); break;
      case "workspace": $app.innerHTML = viewWorkspace(); wireWorkspace(); break;
      default: $app.innerHTML = viewLanding();
    }
    // Every view's markup may include [data-go] nav triggers (e.g. the landing
    // page's hero CTAs) — wire them here, once, for every render, rather than
    // relying on each view's own wire*() function to remember to do it. This
    // used to be missing for the "landing" case specifically, so the big
    // "Create a free account" / "Log in" hero buttons rendered but did nothing.
    $app.querySelectorAll("[data-go]").forEach((el) =>
      el.addEventListener("click", () => goto(el.dataset.go))
    );
    if (state.showNewProjectModal) renderNewProjectModal();
    if (state.showDeleteConfirm) renderDeleteConfirmModal();
  }

  function renderTopnav() {
    if (state.user) {
      $topnav.innerHTML = `
        <span class="navlink ${state.view === "dashboard" ? "active" : ""}" data-go="dashboard">Databases</span>
        <span class="user-email" title="${esc(state.user.email)}">${esc(state.user.email)}</span>
        <button class="btn btn-sm" id="logoutBtn">Log out</button>
      `;
    } else {
      $topnav.innerHTML = `
        <span class="navlink" data-go="login">Log in</span>
        <button class="btn btn-primary btn-sm" data-go="signup">Sign up</button>
      `;
    }
    $topnav.querySelectorAll("[data-go]").forEach((el) =>
      el.addEventListener("click", () => goto(el.dataset.go))
    );
    document.getElementById("logoutBtn")?.addEventListener("click", async () => {
      await api("POST", "/api/auth/logout");
      state.user = null;
      state.projects = [];
      goto("landing");
    });
  }

  document.querySelector(".brand").addEventListener("click", () => {
    goto(state.user ? "dashboard" : "landing");
  });

  // ---------------- landing ----------------

  function viewLanding() {
    return `
      <section class="hero">
        <div class="badge-row">
          <span class="pill-badge">● prototype build</span>
          <span class="pill-badge">SQLite engine per database</span>
          <span class="pill-badge">REST data API included</span>
        </div>
        <h1>Spin up a <span class="accent">SQL database</span> and start querying in seconds.</h1>
        <p>Forgebase gives every project its own isolated database, a browser-based SQL console, and an instant REST API so your apps can read and write data from anywhere.</p>
        <div class="hero-ctas">
          <button class="btn btn-primary" data-go="signup">Create a free account</button>
          <button class="btn" data-go="login">Log in</button>
        </div>
      </section>

      <div class="code-preview">
        <div class="code-window">
          <div class="code-window-bar"><span class="dot r"></span><span class="dot y"></span><span class="dot g"></span></div>
          <pre>curl <span class="str">https://your-project.forgebase.dev/api/v1/query</span> \\
  -H <span class="str">"X-Api-Key: fb_live_••••••••••••••••"</span> \\
  -H <span class="str">"Content-Type: application/json"</span> \\
  -d <span class="str">'{"sql": "select * from customers limit 5"}'</span>

<span class="com"># → 200 OK, JSON rows back. That's the whole integration.</span></pre>
        </div>
      </div>

      <section class="features wrap">
        <div class="feature-card">
          <div class="icon">▤</div>
          <h3>Real SQL console</h3>
          <p>Full CREATE / INSERT / SELECT / UPDATE / DELETE support, multi-statement scripts, and instant results — right in the browser.</p>
        </div>
        <div class="feature-card">
          <div class="icon">⛁</div>
          <h3>Isolated by design</h3>
          <p>Every database lives in its own file with its own owner. Nothing you create can be reached or queried by anyone else's project.</p>
        </div>
        <div class="feature-card">
          <div class="icon">⇄</div>
          <h3>REST API, zero setup</h3>
          <p>Every project ships with an API key and a query endpoint on day one — plug it straight into a frontend, script, or backend job.</p>
        </div>
        <div class="feature-card">
          <div class="icon">▦</div>
          <h3>Table browser</h3>
          <p>Inspect schemas, column types, and row counts without writing a query — or click into any table to page through its data.</p>
        </div>
        <div class="feature-card">
          <div class="icon">🔑</div>
          <h3>Scoped API keys</h3>
          <p>Issue and revoke as many keys per database as you need, each labeled so you know exactly what's using it.</p>
        </div>
        <div class="feature-card">
          <div class="icon">≡</div>
          <h3>Query history</h3>
          <p>Every statement run against a database — console or API — is logged with timing, so you can see exactly what happened and when.</p>
        </div>
      </section>
    `;
  }

  // ---------------- auth ----------------

  function viewAuth(mode) {
    const isLogin = mode === "login";
    return `
      <div class="auth-shell">
        <div class="auth-card">
          <h2>${isLogin ? "Welcome back" : "Create your account"}</h2>
          <p class="sub">${isLogin ? "Log in to manage your databases." : "Free — up to 10 databases per account."}</p>
          ${state.authError ? `<div class="form-error">${esc(state.authError)}</div>` : ""}
          <form id="authForm">
            <div class="field">
              <label>Email</label>
              <input type="email" id="authEmail" autocomplete="email" required placeholder="you@example.com">
            </div>
            <div class="field">
              <label>Password</label>
              <input type="password" id="authPassword" autocomplete="${isLogin ? "current-password" : "new-password"}" required placeholder="${isLogin ? "" : "At least 8 characters"}">
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;" id="authSubmit">${isLogin ? "Log in" : "Sign up"}</button>
          </form>
          <div class="form-switch">
            ${isLogin ? `No account yet? <a data-go="signup">Sign up</a>` : `Already have an account? <a data-go="login">Log in</a>`}
          </div>
        </div>
      </div>
    `;
  }

  function wireAuthForm() {
    // [data-go] links inside this view (e.g. "Sign up"/"Log in" switch link)
    // are wired centrally in render() now — only the form submit is wired here.
    const form = document.getElementById("authForm");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("authEmail").value.trim();
      const password = document.getElementById("authPassword").value;
      const btn = document.getElementById("authSubmit");
      btn.disabled = true;
      try {
        const endpoint = state.view === "login" ? "/api/auth/login" : "/api/auth/signup";
        const user = await api("POST", endpoint, { email, password });
        state.user = user;
        await refreshProjects();
        goto("dashboard");
        toast(state.view === "login" ? "Welcome back." : "Account created.");
      } catch (err) {
        state.authError = err.message;
        render();
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ---------------- dashboard ----------------

  function viewDashboard() {
    const cards = state.projects.map((p) => `
      <div class="project-card" data-open="${p.id}">
        <div class="pc-top">
          <h3>${esc(p.name)}</h3>
          <span class="pc-dot" title="online"></span>
        </div>
        <div class="pc-stats">
          <span><b>${p.table_count}</b> tables</span>
          <span><b>${p.row_count}</b> rows</span>
          <span><b>${fmtBytes(p.size_bytes)}</b></span>
        </div>
        <div class="pc-region">created ${fmtDate(p.created_at)} · ${esc(p.region)}</div>
      </div>
    `).join("");

    return `
      <div class="wrap">
        <div class="dash-head">
          <div>
            <h1>Your databases</h1>
            <p>${state.projects.length} of 10 used on the free plan</p>
          </div>
        </div>
        <div class="project-grid">
          ${cards}
          <div class="new-project-card" id="newProjectCard">
            <div class="plus">+</div>
            <div>New database</div>
          </div>
        </div>
      </div>
    `;
  }

  function wireDashboard() {
    $app.querySelectorAll("[data-open]").forEach((el) =>
      el.addEventListener("click", () => openProject(el.dataset.open))
    );
    document.getElementById("newProjectCard").addEventListener("click", () => {
      state.showNewProjectModal = true;
      render();
    });
  }

  function renderNewProjectModal() {
    const div = document.createElement("div");
    div.className = "modal-backdrop";
    div.innerHTML = `
      <div class="modal">
        <h3>New database</h3>
        <div class="field">
          <label>Name</label>
          <input type="text" id="newProjName" placeholder="e.g. storefront-orders" maxlength="60">
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="cancelNewProj">Cancel</button>
          <button class="btn btn-primary" id="confirmNewProj">Create database</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
    const close = () => { state.showNewProjectModal = false; div.remove(); };
    document.getElementById("cancelNewProj").addEventListener("click", close);
    div.addEventListener("click", (e) => { if (e.target === div) close(); });
    const input = document.getElementById("newProjName");
    input.focus();
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { toast("Give your database a name.", true); return; }
      try {
        await api("POST", "/api/projects", { name });
        await refreshProjects();
        close();
        render();
        toast("Database created.");
      } catch (err) {
        toast(err.message, true);
      }
    };
    document.getElementById("confirmNewProj").addEventListener("click", submit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  }

  function renderDeleteConfirmModal() {
    const proj = state.showDeleteConfirm;
    const div = document.createElement("div");
    div.className = "modal-backdrop";
    div.innerHTML = `
      <div class="modal">
        <h3>Delete "${esc(proj.name)}"?</h3>
        <p class="muted" style="font-size:13px;">This permanently deletes the database file and all its data, tables, and API keys. This can't be undone.</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="cancelDelete">Cancel</button>
          <button class="btn btn-danger" id="confirmDelete">Delete permanently</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
    const close = () => { state.showDeleteConfirm = null; div.remove(); };
    document.getElementById("cancelDelete").addEventListener("click", close);
    div.addEventListener("click", (e) => { if (e.target === div) close(); });
    document.getElementById("confirmDelete").addEventListener("click", async () => {
      try {
        await api("DELETE", `/api/projects/${proj.id}`);
        close();
        await refreshProjects();
        goto("dashboard");
        toast("Database deleted.");
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // ---------------- workspace ----------------

  function viewWorkspace() {
    const proj = state.project || {};
    return `
      <div class="workspace">
        <aside class="ws-sidebar">
          <span class="back-link" id="backToDash">← All databases</span>
          <div class="ws-proj-name">${esc(proj.name || "")}</div>
          <div class="ws-tabs-row">
            <div class="ws-tab ${state.wsTab === "console" ? "active" : ""}" data-tab="console"><span class="ico">▤</span> SQL Console</div>
            <div class="ws-tab ${state.wsTab === "tables" ? "active" : ""}" data-tab="tables"><span class="ico">▦</span> Tables</div>
            <div class="ws-tab ${state.wsTab === "connect" ? "active" : ""}" data-tab="connect"><span class="ico">⇄</span> Connect</div>
            <div class="ws-tab ${state.wsTab === "settings" ? "active" : ""}" data-tab="settings"><span class="ico">⚙</span> Settings</div>
          </div>
        </aside>
        <div class="ws-main" id="wsMain">
          ${wsTabContent()}
        </div>
      </div>
    `;
  }

  function wsTabContent() {
    if (state.wsTab === "console") return wsConsole();
    if (state.wsTab === "tables") return state.currentTable ? wsTableDetail() : wsTablesList();
    if (state.wsTab === "connect") return wsConnect();
    if (state.wsTab === "settings") return wsSettings();
    return "";
  }

  function wsConsole() {
    return `
      <div class="ws-header"><h2>SQL Console</h2></div>
      <textarea class="sql-editor" id="sqlEditor" spellcheck="false" placeholder="select * from sqlite_master;">${esc(state.queryText)}</textarea>
      <div class="editor-actions">
        <span class="editor-hint">⌘/Ctrl + Enter to run · multiple statements separated by ;</span>
        <button class="btn btn-primary" id="runSqlBtn" ${state.queryRunning ? "disabled" : ""}>${state.queryRunning ? "Running…" : "Run"}</button>
      </div>
      <div id="queryResults">${renderQueryResults()}</div>
    `;
  }

  function renderQueryResults() {
    if (!state.queryResult) return "";
    const r = state.queryResult;
    return r.results.map((entry) => {
      const statusClass = entry.ok ? "ok" : "err";
      const statusLabel = entry.ok
        ? (entry.rows !== null ? `${entry.row_count} row${entry.row_count === 1 ? "" : "s"}` : `OK · ${entry.row_count ?? 0} affected`)
        : "error";
      let body;
      if (!entry.ok) {
        body = `<div class="err-box">${esc(entry.error)}</div>`;
      } else if (entry.rows !== null) {
        if (entry.rows.length === 0) {
          body = `<div class="table-scroll"><table class="result-table"><thead><tr>${entry.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead></table></div><div class="truncated-note" style="color:var(--text-faint);">No rows returned.</div>`;
        } else {
          body = `<div class="table-scroll"><table class="result-table">
            <thead><tr>${entry.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
            <tbody>${entry.rows.map((row) => `<tr>${row.map((v) => v === null ? `<td class="cell-null">null</td>` : `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>
          ${entry.truncated ? `<div class="truncated-note">Showing first ${entry.rows.length} rows — result was truncated.</div>` : ""}`;
        }
      } else {
        body = "";
      }
      return `
        <div class="results-block">
          <div class="stmt-status ${statusClass}">
            <span>${entry.ok ? "✓" : "✕"} ${statusLabel}</span>
            <span class="stmt-sql">${esc(entry.sql)}</span>
            <span>${entry.duration_ms}ms</span>
          </div>
          ${body}
        </div>
      `;
    }).join("");
  }

  function wsTablesList() {
    if (state.tables.length === 0) {
      return `
        <div class="ws-header"><h2>Tables</h2></div>
        <div class="empty-state">No tables yet. Head to the SQL Console and run a <code>CREATE TABLE</code> statement to get started.</div>
      `;
    }
    return `
      <div class="ws-header"><h2>Tables</h2></div>
      <div class="table-list">
        ${state.tables.map((t) => `
          <div class="table-row" data-table="${esc(t.name)}">
            <div>
              <div class="tname">${esc(t.name)}</div>
              <div style="margin-top:6px;">${t.columns.map((c) => `<span class="schema-chip">${esc(c.name)}: ${esc(c.type || "any")}${c.pk ? " · pk" : ""}</span>`).join("")}</div>
            </div>
            <div class="tmeta">${t.row_count} rows</div>
          </div>
        `).join("")}
      </div>
    `;
  }

  function wsTableDetail() {
    const t = state.tables.find((x) => x.name === state.currentTable);
    const d = state.tableData;
    return `
      <div class="ws-header">
        <h2><span class="back-link" id="backToTables" style="margin-right:10px;">←</span>${esc(state.currentTable)}</h2>
        <span class="muted" style="font-size:13px;">${t ? t.row_count : "?"} rows total</span>
      </div>
      ${d ? `
        <div class="table-scroll">
          <table class="result-table">
            <thead><tr>${d.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
            <tbody>${d.rows.map((row) => `<tr>${row.map((v) => v === null ? `<td class="cell-null">null</td>` : `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody>
          </table>
        </div>
        <div style="margin-top:12px;color:var(--text-faint);font-size:13px;">Showing rows ${d.offset + 1}–${d.offset + d.rows.length} of ${d.total}</div>
      ` : `<div class="muted">Loading…</div>`}
    `;
  }

  function wsConnect() {
    const proj = state.project || {};
    return `
      <div class="ws-header"><h2>Connect</h2></div>

      <div class="connect-block">
        <h4>API keys</h4>
        ${state.apiKeys.map((k) => `
          <div class="key-row">
            <span class="klabel">${esc(k.label)}</span>
            <code>${esc(k.key)}</code>
            <button class="btn btn-sm copy-btn" data-copy="${esc(k.key)}">Copy</button>
            <button class="btn btn-sm btn-danger" data-revoke="${k.id}">Revoke</button>
          </div>
        `).join("")}
        <button class="btn btn-sm" id="newKeyBtn" style="margin-top:6px;">+ New API key</button>
      </div>

      <div class="connect-block">
        <h4>Query endpoint</h4>
        <div class="snippet">POST /api/v1/query
Host: this-forgebase-instance
Header: X-Api-Key: ${state.apiKeys[0] ? esc(state.apiKeys[0].key) : "fb_live_..."}
Body: {"sql": "select * from your_table limit 10"}</div>
      </div>

      <div class="connect-block">
        <h4>Example — curl</h4>
        <div class="snippet">curl http://localhost:8420/api/v1/query \\
  -H "X-Api-Key: ${state.apiKeys[0] ? esc(state.apiKeys[0].key) : "fb_live_..."}" \\
  -H "Content-Type: application/json" \\
  -d '{"sql": "select * from your_table limit 10"}'</div>
      </div>

      <div class="connect-block">
        <h4>Example — JavaScript (fetch)</h4>
        <div class="snippet">await fetch("http://localhost:8420/api/v1/query", {
  method: "POST",
  headers: {
    "X-Api-Key": "${state.apiKeys[0] ? esc(state.apiKeys[0].key) : "fb_live_..."}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ sql: "select * from your_table limit 10" })
}).then(r => r.json());</div>
      </div>

      <div class="connect-block">
        <h4>Example — Python</h4>
        <div class="snippet">import requests

r = requests.post(
    "http://localhost:8420/api/v1/query",
    headers={"X-Api-Key": "${state.apiKeys[0] ? esc(state.apiKeys[0].key) : "fb_live_..."}"},
    json={"sql": "select * from your_table limit 10"},
)
print(r.json())</div>
      </div>
    `;
  }

  function wsSettings() {
    const proj = state.project || {};
    return `
      <div class="ws-header"><h2>Settings</h2></div>
      <div class="connect-block">
        <h4>Database info</h4>
        <div class="muted" style="font-size:14px;line-height:1.9;">
          ID: <code>${esc(proj.id)}</code><br>
          Region: ${esc(proj.region)}<br>
          Created: ${fmtDate(proj.created_at)}<br>
          Size on disk: ${fmtBytes(proj.size_bytes)}
        </div>
      </div>
      <div class="connect-block">
        <h4 style="color:var(--danger);">Danger zone</h4>
        <button class="btn btn-danger" id="deleteProjBtn">Delete this database</button>
      </div>
    `;
  }

  function wireWorkspace() {
    document.getElementById("backToDash").addEventListener("click", async () => {
      await refreshProjects();
      goto("dashboard");
    });
    $app.querySelectorAll("[data-tab]").forEach((el) =>
      el.addEventListener("click", async () => {
        state.wsTab = el.dataset.tab;
        state.currentTable = null;
        state.tableData = null;
        render();
        if (state.wsTab === "tables") await refreshTables().then(render);
      })
    );

    if (state.wsTab === "console") {
      const editor = document.getElementById("sqlEditor");
      editor.addEventListener("input", () => { state.queryText = editor.value; });
      editor.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") runQuery();
      });
      document.getElementById("runSqlBtn").addEventListener("click", runQuery);
    }

    if (state.wsTab === "tables" && !state.currentTable) {
      $app.querySelectorAll("[data-table]").forEach((el) =>
        el.addEventListener("click", () => openTable(el.dataset.table))
      );
    }
    if (state.wsTab === "tables" && state.currentTable) {
      document.getElementById("backToTables")?.addEventListener("click", () => {
        state.currentTable = null;
        state.tableData = null;
        render();
      });
    }

    if (state.wsTab === "connect") {
      $app.querySelectorAll("[data-copy]").forEach((el) =>
        el.addEventListener("click", () => {
          navigator.clipboard?.writeText(el.dataset.copy).then(() => toast("Copied to clipboard."));
        })
      );
      $app.querySelectorAll("[data-revoke]").forEach((el) =>
        el.addEventListener("click", async () => {
          try {
            await api("DELETE", `/api/projects/${state.currentProjectId}/keys/${el.dataset.revoke}`);
            await refreshKeys();
            render();
            toast("Key revoked.");
          } catch (err) { toast(err.message, true); }
        })
      );
      document.getElementById("newKeyBtn")?.addEventListener("click", async () => {
        try {
          await api("POST", `/api/projects/${state.currentProjectId}/keys`, { label: "key-" + (state.apiKeys.length + 1) });
          await refreshKeys();
          render();
          toast("New API key created.");
        } catch (err) { toast(err.message, true); }
      });
    }

    if (state.wsTab === "settings") {
      document.getElementById("deleteProjBtn")?.addEventListener("click", () => {
        state.showDeleteConfirm = state.project;
        render();
      });
    }
  }

  async function runQuery() {
    if (!state.queryText.trim()) { toast("Write a SQL statement first.", true); return; }
    state.queryRunning = true;
    render();
    try {
      const result = await api("POST", `/api/projects/${state.currentProjectId}/query`, { sql: state.queryText });
      state.queryResult = result;
      await refreshProjects(); // keep dashboard stats fresh
      const proj = state.projects.find((p) => p.id === state.currentProjectId);
      if (proj) state.project = proj;
    } catch (err) {
      toast(err.message, true);
    } finally {
      state.queryRunning = false;
      render();
      document.getElementById("sqlEditor")?.focus();
    }
  }

  async function openTable(name) {
    state.currentTable = name;
    state.tableData = null;
    render();
    try {
      const data = await api("GET", `/api/projects/${state.currentProjectId}/tables/${encodeURIComponent(name)}/rows?limit=100&offset=0`);
      state.tableData = data;
      render();
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------------- boot ----------------

  async function boot() {
    try {
      const data = await api("GET", "/api/auth/me");
      if (data.user) {
        state.user = data.user;
        await refreshProjects();
        goto("dashboard");
        return;
      }
    } catch (e) { /* ignore */ }
    render();
  }

  boot();
})();
