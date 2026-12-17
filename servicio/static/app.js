/* HidroPredict IA — Dashboard Ejecutivo Interactivo (HTML + CSS + JavaScript puro)
 * Conecta directamente con FastAPI (/salud, /predecir, /predecir_lote, /api/info, /api/dashboard-data).
 */

let DASH_DATA = null;
let API_INFO = null;
let CHARTS = {};
let PRESET_ACTUAL_REAL = null;
let ULTIMO_LOTE_CSV = null;
let METRICA_COMP = "rmse";

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function chartPalette() {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  return {
    text: isLight ? "#475569" : "#93a7c2",
    grid: isLight ? "rgba(148, 163, 184, 0.35)" : "rgba(36, 55, 84, 0.75)",
    real: isLight ? "#0b3c6d" : "#e2e8f0",
    accent: isLight ? "#0077b6" : "#38bdf8",
    teal: isLight ? "#0f766e" : "#14b8a6",
    danger: isLight ? "#dc2626" : "#f43f5e",
    warn: isLight ? "#d97706" : "#f59e0b",
    muted: isLight ? "#64748b" : "#94a3b8",
    bandBg: isLight ? "rgba(0, 119, 182, 0.10)" : "rgba(20, 184, 166, 0.13)",
  };
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add("hidden"), 2500);
}

function destroyChart(id) {
  if (CHARTS[id]) {
    CHARTS[id].destroy();
    delete CHARTS[id];
  }
}

/* Plugin Chart.js: línea vertical roja de meta 0.85x mejor línea base */
const metaLinePlugin = {
  id: "metaLinePlugin",
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts || typeof opts.value !== "number") return;
    const { ctx, chartArea: { top, bottom }, scales: { x } } = chart;
    const xPos = x.getPixelForValue(opts.value);
    if (Number.isNaN(xPos)) return;
    ctx.save();
    ctx.strokeStyle = opts.color || "#f43f5e";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(xPos, top);
    ctx.lineTo(xPos, bottom);
    ctx.stroke();
    ctx.fillStyle = opts.color || "#f43f5e";
    ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(opts.label || "", xPos + 6, top + 14);
    ctx.restore();
  },
};

function configurarPestanas() {
  const buttons = document.querySelectorAll(".tab");
  const panels = document.querySelectorAll(".panel");
  const activar = (tabName) => {
    buttons.forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
  };
  buttons.forEach((btn) => btn.addEventListener("click", () => activar(btn.dataset.tab)));
  document.getElementById("pill-sha").addEventListener("click", () => activar("mlops"));
}

function configurarTema() {
  const saved = localStorage.getItem("hidropredict_theme") || "dark";
  aplicarTema(saved, false);
  document.getElementById("btn-theme").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    const next = cur === "dark" ? "light" : "dark";
    aplicarTema(next, true);
  });
}

function aplicarTema(theme, rerender) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("hidropredict_theme", theme);
  const btn = document.getElementById("btn-theme");
  btn.textContent = theme === "dark" ? "☀️ Modo Claro" : "🌙 Modo Oscuro";
  const pal = chartPalette();
  Chart.defaults.color = pal.text;
  Chart.defaults.borderColor = pal.grid;
  Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
  if (rerender && DASH_DATA) {
    renderTodosLosGraficos();
  }
}

function renderTodosLosGraficos() {
  renderSerieHistorica();
  renderValidacion();
  renderPatrones();
  renderComparacionChart();
  renderCurvaAprendizaje();
  renderResiduos();
  if (document.getElementById("in-historial").value.trim()) {
    ejecutarPrediccion(false);
  }
}

async function inicializar() {
  configurarPestanas();
  configurarTema();

  try {
    const [resSalud, resInfo, resData] = await Promise.all([
      fetch("/salud"),
      fetch("/api/info"),
      fetch("/api/dashboard-data"),
    ]);

    const salud = await resSalud.json();
    API_INFO = await resInfo.json();
    DASH_DATA = await resData.json();

    document.getElementById("pill-salud").innerHTML = `<span class="dot-pulse"></span> /salud: ${salud.estado.toUpperCase()}`;
    document.getElementById("pill-modelo").textContent = `Modelo: ${API_INFO.version_activa} (${API_INFO.arquitectura_activa})`;
    document.getElementById("pill-sha").textContent = API_INFO.sha256_verificado
      ? `SHA-256 ✔ ${API_INFO.sha256_activo.slice(0, 10)}…`
      : "SHA-256 ⚠ Revisar";

    renderKPIs();
    renderSerieHistorica();
    renderValidacion();
    renderPatrones();
    renderTablaCortes("all");
    renderComparacionTablas();
    renderComparacionChart();
    renderCurvaAprendizaje();
    renderResiduos();
    renderSimulador();
    renderMLOps();

    // Listeners Tab 1
    document.getElementById("select-anio").addEventListener("change", renderSerieHistorica);
    document.getElementById("chk-cortes").addEventListener("change", renderSerieHistorica);
    document.getElementById("chk-huecos").addEventListener("change", renderSerieHistorica);
    document.getElementById("select-trimestre").addEventListener("change", renderValidacion);
    document.getElementById("chk-ic95").addEventListener("change", renderValidacion);
    document.getElementById("chk-v1").addEventListener("change", renderValidacion);
    document.getElementById("select-particion-cortes").addEventListener("change", (e) => renderTablaCortes(e.target.value));

    // Listeners Tab 2
    document.querySelectorAll(".seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll(".seg-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        METRICA_COMP = b.dataset.metric;
        renderComparacionChart();
      });
    });
    document.getElementById("select-arq-filter").addEventListener("change", (e) => renderTablaHiperparametros(e.target.value));

    // Listeners Tab 4 (Auditoría 15/15)
    document.getElementById("btn-run-audit").addEventListener("click", ejecutarAuditoriaEnVivo);

    // Listener copiar SHA
    document.getElementById("btn-copy-sha").addEventListener("click", async () => {
      await navigator.clipboard.writeText(API_INFO.sha256_activo);
      showToast("Huella SHA-256 copiada al portapapeles");
    });
  } catch (err) {
    document.getElementById("pill-salud").textContent = "● Error de conexión";
    console.error("Error inicializando dashboard:", err);
  }
}

/* ========================================================================= */
/* TAB 1: KPIs, SERIE HISTÓRICA, VALIDACIÓN, PATRONES Y CORTES               */
/* ========================================================================= */
function renderKPIs() {
  const p = DASH_DATA.proyecto;
  const r = DASH_DATA.residuos_2025;
  const d = DASH_DATA.despliegue || {};

  document.getElementById("kpi-dias").textContent = `${p.total_dias.toLocaleString("es-PE")} días`;
  document.getElementById("kpi-rango").textContent = p.rango_fechas;
  document.getElementById("kpi-limpieza").textContent = `${p.huecos_imputados} huecos · ${p.cortes_detectados} cortes`;
  document.getElementById("kpi-rmse").textContent = `${p.rmse_ganador.toFixed(2)} ± ${p.rmse_ganador_std.toFixed(2)} m³`;
  document.getElementById("kpi-modelo-nombre").textContent = `${p.modelo_ganador} · MAE ${p.mae_ganador.toFixed(1)} m³`;
  document.getElementById("kpi-reduccion").textContent = `-${p.reduccion_error_pct.toFixed(1)} %`;
  document.getElementById("kpi-razon").textContent = `Razón ${p.razon_vs_base.toFixed(3)}× (meta ≤ 0.85×)`;
  if (r) {
    document.getElementById("kpi-ic95").textContent = `± ${r.ic95_margen.toFixed(0)} m³`;
    document.getElementById("kpi-sigma").textContent = `σ = ${r.sigma.toFixed(1)} m³ · μ = ${r.media >= 0 ? "+" : ""}${r.media.toFixed(1)} m³`;
  }
  if (d.p95_local_ms) {
    document.getElementById("kpi-latencia").textContent = `p95: ${d.p95_local_ms} ms local · ${d.p95_nube_ms} ms nube`;
  }
}

function renderSerieHistorica() {
  const pal = chartPalette();
  const s = DASH_DATA.serie_historica;
  const anio = document.getElementById("select-anio").value;
  const showCortes = document.getElementById("chk-cortes").checked;
  const showHuecos = document.getElementById("chk-huecos").checked;

  const idx = [];
  for (let i = 0; i < s.fechas.length; i++) {
    if (anio === "all" || s.fechas[i].startsWith(anio)) idx.push(i);
  }

  const datasets = [
    {
      label: "Demanda limpia (m³/día)",
      data: idx.map((i) => s.demanda_limpia[i]),
      borderColor: pal.accent,
      backgroundColor: pal.bandBg,
      borderWidth: 1.7,
      pointRadius: 0,
      fill: true,
    },
  ];
  if (showCortes) {
    datasets.push({
      label: "Cortes de servicio detectados (original)",
      data: idx.map((i) => (s.es_corte[i] ? s.demanda_raw[i] : null)),
      borderColor: pal.danger,
      backgroundColor: pal.danger,
      pointRadius: 5,
      showLine: false,
    });
  }
  if (showHuecos) {
    datasets.push({
      label: "Huecos imputados",
      data: idx.map((i) => (s.es_hueco[i] ? s.demanda_limpia[i] : null)),
      borderColor: pal.warn,
      backgroundColor: pal.warn,
      pointStyle: "triangle",
      pointRadius: 5.5,
      showLine: false,
    });
  }

  destroyChart("serie");
  CHARTS.serie = new Chart(document.getElementById("chart-serie"), {
    type: "line",
    data: { labels: idx.map((i) => s.fechas[i]), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { ticks: { maxTicksLimit: 12 } },
        y: { title: { display: true, text: "Demanda (m³/día)" } },
      },
    },
  });
}

function renderValidacion() {
  const pal = chartPalette();
  const v = DASH_DATA.validacion_2025;
  const ic = DASH_DATA.residuos_2025 ? DASH_DATA.residuos_2025.ic95_margen : 267.4;
  const periodo = document.getElementById("select-trimestre").value;
  const showIC = document.getElementById("chk-ic95").checked;
  const showV1 = document.getElementById("chk-v1").checked;

  const rangos = {
    "feb-abr": ["2025-02-01", "2025-04-30"],
    q1: ["2025-01-01", "2025-03-31"],
    q2: ["2025-04-01", "2025-06-30"],
    q3: ["2025-07-01", "2025-09-30"],
    q4: ["2025-10-03", "2025-12-31"],
    all: ["2025-01-01", "2025-12-31"],
  };
  const [ini, fin] = rangos[periodo];
  const idx = [];
  for (let i = 0; i < v.fechas.length; i++) {
    if (v.fechas[i] >= ini && v.fechas[i] <= fin) idx.push(i);
  }

  const datasets = [];
  if (showIC) {
    datasets.push({
      label: "IC 95% superior",
      data: idx.map((i) => +(v.prediccion_v2[i] + ic).toFixed(1)),
      borderColor: "transparent",
      backgroundColor: pal.bandBg,
      pointRadius: 0,
      fill: "+1",
    });
    datasets.push({
      label: "IC 95% inferior",
      data: idx.map((i) => +(v.prediccion_v2[i] - ic).toFixed(1)),
      borderColor: "transparent",
      backgroundColor: pal.bandBg,
      pointRadius: 0,
      fill: false,
    });
  }
  datasets.push(
    {
      label: "Real 2025 (limpia)",
      data: idx.map((i) => v.real[i]),
      borderColor: pal.real,
      borderWidth: 2,
      pointRadius: 0,
    },
    {
      label: "MLP v2 (producción)",
      data: idx.map((i) => v.prediccion_v2[i]),
      borderColor: pal.teal,
      borderWidth: 2,
      borderDash: [5, 3],
      pointRadius: 0,
    },
    {
      label: "Persistencia (t-1)",
      data: idx.map((i) => v.persistencia[i]),
      borderColor: "rgba(148, 163, 184, 0.45)",
      borderWidth: 1.2,
      pointRadius: 0,
    }
  );
  if (showV1) {
    datasets.push({
      label: "GRU v1 (respaldo)",
      data: idx.map((i) => v.prediccion_v1[i]),
      borderColor: pal.warn,
      borderWidth: 1.5,
      borderDash: [2, 2],
      pointRadius: 0,
    });
  }

  destroyChart("validacion");
  CHARTS.validacion = new Chart(document.getElementById("chart-validacion"), {
    type: "line",
    data: { labels: idx.map((i) => v.fechas[i]), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: {
            filter: (item) => !item.text.includes("IC 95% inferior"),
          },
        },
      },
      scales: {
        x: { ticks: { maxTicksLimit: 12 } },
        y: { title: { display: true, text: "Demanda (m³/día)" } },
      },
    },
  });
}

function renderPatrones() {
  const pat = DASH_DATA.patrones;
  if (!pat) return;
  const pal = chartPalette();

  destroyChart("semanal");
  CHARTS.semanal = new Chart(document.getElementById("chart-semanal"), {
    type: "bar",
    data: {
      labels: pat.dias_semana.map((d) => d.slice(0, 3)),
      datasets: [
        { label: "Train (2021–24)", data: pat.semanal_train, backgroundColor: pal.accent, borderRadius: 5 },
        { label: "Val (2025)", data: pat.semanal_val, backgroundColor: pal.teal, borderRadius: 5 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { min: 5000, title: { display: true, text: "m³/día" } } },
    },
  });

  destroyChart("mensual");
  CHARTS.mensual = new Chart(document.getElementById("chart-mensual"), {
    type: "line",
    data: {
      labels: pat.meses,
      datasets: [
        {
          label: "Media mensual (m³/día)",
          data: pat.mensual_media,
          borderColor: pal.accent,
          backgroundColor: pal.bandBg,
          borderWidth: 2.2,
          pointRadius: 3.5,
          fill: true,
          tension: 0.25,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { title: { display: true, text: "m³/día" } } },
    },
  });

  destroyChart("anual");
  CHARTS.anual = new Chart(document.getElementById("chart-anual"), {
    type: "bar",
    data: {
      labels: pat.anios,
      datasets: [
        {
          label: "Media anual (m³/día)",
          data: pat.anual_media,
          backgroundColor: pat.anios.map((y) => (y === 2025 ? pal.teal : pal.accent)),
          borderRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { min: 5100, title: { display: true, text: "m³/día" } } },
    },
  });
}

function renderTablaCortes(filtro) {
  const cortes = DASH_DATA.auditoria_cortes || [];
  const tbody = document.querySelector("#tabla-cortes tbody");
  tbody.innerHTML = "";
  cortes
    .filter((c) => filtro === "all" || c.particion === filtro)
    .forEach((c) => {
      const tr = document.createElement("tr");
      const badgeCls = c.particion === "Validación" ? "badge-lin" : "badge-nn";
      tr.innerHTML = `
        <td class="mono">${c.fecha}</td>
        <td><span class="badge ${badgeCls}">${c.particion}</span></td>
        <td style="color:var(--danger);font-weight:700;">${c.demanda_original.toFixed(1)}</td>
        <td>${c.mediana_15d.toFixed(1)}</td>
        <td class="mono">${c.ratio.toFixed(3)}×</td>
        <td>-${c.caida_pct.toFixed(1)}%</td>
        <td style="color:var(--ok);font-weight:700;">${c.demanda_imputada.toFixed(1)}</td>`;
      tbody.appendChild(tr);
    });
}

/* ========================================================================= */
/* TAB 2: MODELOS, HIPERPARÁMETROS, CURVA Y RESIDUOS                         */
/* ========================================================================= */
function renderComparacionTablas() {
  const modelos = DASH_DATA.comparacion_modelos;
  const tbody = document.querySelector("#tabla-comparacion tbody");
  tbody.innerHTML = "";

  modelos.forEach((m, idx) => {
    const tr = document.createElement("tr");
    if (idx === 0) tr.className = "row-winner";
    const badgeCls = m.familia === "Red neuronal" ? "badge-nn" : m.familia.includes("Lineal") ? "badge-lin" : "badge-base";
    const rmseTxt = m.rmse_std > 0 ? `${m.rmse_media.toFixed(2)} ± ${m.rmse_std.toFixed(2)}` : m.rmse_media.toFixed(2);
    const maeTxt = m.mae_std > 0 ? `${m.mae_media.toFixed(2)} ± ${m.mae_std.toFixed(2)}` : m.mae_media.toFixed(2);
    tr.innerHTML = `
      <td><strong>${m.modelo}</strong></td>
      <td><span class="badge ${badgeCls}">${m.familia}</span></td>
      <td>${m.config}</td>
      <td><strong>${rmseTxt}</strong></td>
      <td>${maeTxt}</td>
      <td><strong>${m.razon_vs_base.toFixed(3)}×</strong></td>`;
    tbody.appendChild(tr);
  });

  renderTablaHiperparametros("all");
}

function renderTablaHiperparametros(arqFilter) {
  const tbExp = document.querySelector("#tabla-hiperparametros tbody");
  tbExp.innerHTML = "";
  DASH_DATA.exploracion_hiperparametros
    .filter((e) => arqFilter === "all" || e.arquitectura === arqFilter)
    .forEach((e, idx) => {
      const tr = document.createElement("tr");
      if (idx === 0 && arqFilter === "all") tr.className = "row-winner";
      tr.innerHTML = `
        <td><strong>${e.arquitectura}</strong></td>
        <td>${e.config}</td>
        <td>${e.params.toLocaleString("es-PE")}</td>
        <td><strong>${e.rmse_media.toFixed(2)} ± ${e.rmse_std.toFixed(2)}</strong></td>
        <td>${e.mae_media.toFixed(2)} ± ${e.mae_std.toFixed(2)}</td>
        <td>${e.razon_vs_base.toFixed(3)}×</td>`;
      tbExp.appendChild(tr);
    });
}

function renderComparacionChart() {
  const pal = chartPalette();
  const modelos = DASH_DATA.comparacion_modelos;
  const isRmse = METRICA_COMP === "rmse";
  const metaVal = isRmse ? +(0.85 * DASH_DATA.proyecto.mejor_base_rmse).toFixed(1) : null;

  destroyChart("comparacion");
  CHARTS.comparacion = new Chart(document.getElementById("chart-comparacion"), {
    type: "bar",
    data: {
      labels: modelos.map((m) => m.modelo.replace("Red Neuronal · ", "RN · ").replace("Línea base · ", "Base · ")),
      datasets: [
        {
          label: isRmse ? "RMSE Validación (m³/día)" : "MAE Validación (m³/día)",
          data: modelos.map((m) => (isRmse ? m.rmse_media : m.mae_media)),
          backgroundColor: modelos.map((m) =>
            m.familia === "Red neuronal" ? pal.accent : m.familia.includes("Lineal") ? pal.teal : pal.muted
          ),
          borderRadius: 6,
        },
      ],
    },
    plugins: [metaLinePlugin],
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        metaLinePlugin: isRmse
          ? { value: metaVal, color: pal.danger, label: `Meta 0.85× (${metaVal} m³)` }
          : false,
      },
      scales: {
        x: { beginAtZero: true, title: { display: true, text: isRmse ? "RMSE (m³/día)" : "MAE (m³/día)" } },
      },
    },
  });
}

function renderCurvaAprendizaje() {
  const pal = chartPalette();
  const c = DASH_DATA.curva_aprendizaje;
  document.getElementById("desc-curva").textContent = `Red ganadora: ${c.modelo} · convergencia estable sin sobreajuste.`;

  destroyChart("curva");
  CHARTS.curva = new Chart(document.getElementById("chart-curva"), {
    type: "line",
    data: {
      labels: c.epocas,
      datasets: [
        { label: "RMSE Entrenamiento", data: c.train_rmse, borderColor: pal.teal, borderWidth: 2, pointRadius: 0 },
        { label: "RMSE Validación", data: c.val_rmse, borderColor: pal.danger, borderWidth: 2, borderDash: [5, 3], pointRadius: 0 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { title: { display: true, text: "Época" } },
        y: { title: { display: true, text: "RMSE (m³/día)" } },
      },
    },
  });
}

function renderResiduos() {
  const r = DASH_DATA.residuos_2025;
  if (!r) return;
  const pal = chartPalette();

  document.getElementById("desc-residuos").textContent =
    `Media = ${r.media >= 0 ? "+" : ""}${r.media.toFixed(1)} m³ · σ = ${r.sigma.toFixed(1)} m³ · Margen IC 95% = ±${r.ic95_margen.toFixed(1)} m³.`;
  document.getElementById("desc-feriados").textContent =
    `RMSE días normales: ${r.rmse_no_feriados.toFixed(1)} m³ · RMSE feriados nacionales: ${r.rmse_feriados.toFixed(1)} m³.`;

  destroyChart("residuos");
  CHARTS.residuos = new Chart(document.getElementById("chart-residuos"), {
    type: "bar",
    data: {
      labels: r.hist_labels,
      datasets: [{ label: "Días", data: r.hist_counts, backgroundColor: pal.accent, borderRadius: 4 }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { maxTicksLimit: 7 } },
        y: { title: { display: true, text: "Frecuencia (días)" } },
      },
    },
  });

  destroyChart("dow_rmse");
  CHARTS.dow_rmse = new Chart(document.getElementById("chart-dow-rmse"), {
    type: "bar",
    data: {
      labels: ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"],
      datasets: [
        {
          label: "RMSE por día (m³)",
          data: r.rmse_por_dow,
          backgroundColor: r.rmse_por_dow.map((_, i) => (i >= 5 ? pal.teal : pal.accent)),
          borderRadius: 5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, title: { display: true, text: "RMSE (m³)" } } },
    },
  });

  const ssBox = document.getElementById("semana-santa-cards");
  ssBox.innerHTML = "";
  (r.semana_santa || []).forEach((item) => {
    const div = document.createElement("div");
    div.className = "mini-card";
    div.innerHTML = `
      <strong>${item.nombre} (${item.fecha})</strong>
      Real: <b>${item.real.toFixed(1)} m³</b> · MLP v2: <b>${item.pred_v2.toFixed(1)} m³</b>
      (error: ${item.error_v2 >= 0 ? "+" : ""}${item.error_v2.toFixed(1)} m³)`;
    ssBox.appendChild(div);
  });
}

/* ========================================================================= */
/* TAB 3: SIMULADOR OPERATIVO EN VIVO                                        */
/* ========================================================================= */
function actualizarContadorHistorial() {
  const arr = document
    .getElementById("in-historial")
    .value.split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "" && !Number.isNaN(Number(s)));
  const badge = document.getElementById("badge-hist-count");
  badge.textContent = `${arr.length} / 28 valores`;
  badge.classList.toggle("invalid", arr.length !== 28);
}

function aplicarPreset(caso, btnEl) {
  document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
  if (btnEl) btnEl.classList.add("active");
  document.getElementById("in-fecha").value = caso.fecha;
  document.getElementById("in-temp").value = caso.temp_c;
  document.getElementById("lbl-temp").textContent = Number(caso.temp_c).toFixed(1);
  document.getElementById("in-lluvia").value = caso.lluvia_mm;
  document.getElementById("lbl-lluvia").textContent = Number(caso.lluvia_mm).toFixed(1);
  document.getElementById("in-feriado").value = String(caso.feriado);
  document.getElementById("in-historial").value = caso.historial.join(", ");
  actualizarContadorHistorial();
  PRESET_ACTUAL_REAL = caso.real_m3;
  ejecutarPrediccion(true);
}

function renderSimulador() {
  const box = document.getElementById("preset-buttons");
  box.innerHTML = "";
  const btns = [];
  DASH_DATA.casos_ejemplo.forEach((caso) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-btn";
    btn.textContent = caso.etiqueta;
    btn.addEventListener("click", () => aplicarPreset(caso, btn));
    box.appendChild(btn);
    btns.push({ caso, btn });
  });

  document.getElementById("in-temp").addEventListener("input", (e) => {
    document.getElementById("lbl-temp").textContent = Number(e.target.value).toFixed(1);
    PRESET_ACTUAL_REAL = null;
  });
  document.getElementById("in-lluvia").addEventListener("input", (e) => {
    document.getElementById("lbl-lluvia").textContent = Number(e.target.value).toFixed(1);
    PRESET_ACTUAL_REAL = null;
  });
  document.getElementById("in-feriado").addEventListener("change", () => (PRESET_ACTUAL_REAL = null));
  document.getElementById("in-fecha").addEventListener("change", () => (PRESET_ACTUAL_REAL = null));
  document.getElementById("in-historial").addEventListener("input", () => {
    actualizarContadorHistorial();
    PRESET_ACTUAL_REAL = null;
  });

  document.getElementById("form-predecir").addEventListener("submit", (e) => {
    e.preventDefault();
    ejecutarPrediccion(true);
  });
  document.getElementById("btn-lote").addEventListener("click", ejecutarLoteDemo);
  document.getElementById("btn-copy-curl").addEventListener("click", copiarCurl);
  document.getElementById("btn-export-csv").addEventListener("click", exportarLoteCSV);

  if (btns.length > 0) {
    const def = btns[1] || btns[0];
    aplicarPreset(def.caso, def.btn);
  }
}

function leerPayloadFormulario() {
  const hist = document
    .getElementById("in-historial")
    .value.split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => !Number.isNaN(n));
  return {
    fecha: document.getElementById("in-fecha").value,
    historial: hist,
    temp_c: Number(document.getElementById("in-temp").value),
    lluvia_mm: Number(document.getElementById("in-lluvia").value),
    feriado: Number(document.getElementById("in-feriado").value),
  };
}

async function copiarCurl() {
  const payload = leerPayloadFormulario();
  const origin = window.location.origin;
  const cmd = `curl -X POST "${origin}/predecir" -H "Content-Type: application/json" -d '${JSON.stringify(payload)}'`;
  await navigator.clipboard.writeText(cmd);
  showToast("Comando cURL copiado al portapapeles");
}

async function ejecutarPrediccion(callApi = true) {
  const payload = leerPayloadFormulario();
  document.getElementById("json-req").textContent = JSON.stringify(payload, null, 2);

  let data, ms = 0;
  if (callApi) {
    const t0 = performance.now();
    const res = await fetch("/predecir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    ms = performance.now() - t0;
    data = await res.json();
    document.getElementById("json-res").textContent = JSON.stringify(data, null, 2);
    if (!res.ok) {
      document.getElementById("out-demanda").textContent = `HTTP ${res.status} (Validación)`;
      document.getElementById("out-real").textContent = JSON.stringify(data.detail);
      return;
    }
    window._lastPred = { data, ms };
  } else if (window._lastPred) {
    ({ data, ms } = window._lastPred);
  } else {
    return;
  }

  const pred = data.demanda_m3;
  const sigma = DASH_DATA.residuos_2025 ? DASH_DATA.residuos_2025.sigma : 136.4;
  const ic = DASH_DATA.residuos_2025 ? DASH_DATA.residuos_2025.ic95_margen : 267.4;
  const media28 = payload.historial.reduce((a, b) => a + b, 0) / payload.historial.length;
  const diff = pred - media28;

  document.getElementById("out-demanda").textContent = `${pred.toLocaleString("es-PE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m³`;
  document.getElementById("out-ic95").textContent = `[${(pred - ic).toFixed(0)} – ${(pred + ic).toFixed(0)}] m³`;
  document.getElementById("out-modelo").textContent = `Modelo: ${data.modelo}`;
  document.getElementById("out-latencia").textContent = `Latencia HTTP: ${ms.toFixed(1)} ms`;
  document.getElementById("out-delta").textContent = `vs. media 28d: ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} m³`;

  // Asesor operativo de bombeo y reservorio
  const bombeo = pred + sigma;
  const caudalLs = (bombeo * 1000) / 86400;
  const reserva = pred * 0.1;
  document.getElementById("ops-bombeo").textContent = `${bombeo.toFixed(0)} m³`;
  document.getElementById("ops-caudal").textContent = `${caudalLs.toFixed(1)} L/s`;
  document.getElementById("ops-reserva").textContent = `${reserva.toFixed(0)} m³`;

  // Nivel operativo
  const alerta = document.getElementById("out-alerta");
  if (pred >= 6050) {
    alerta.textContent = "🔴 PICO CRÍTICO · Reforzar bombeo";
    alerta.style.borderColor = "var(--danger)";
    alerta.style.color = "var(--danger)";
  } else if (pred >= 5650) {
    alerta.textContent = "🟡 DEMANDA ALTA · Monitorear reservorio";
    alerta.style.borderColor = "var(--warn)";
    alerta.style.color = "var(--warn)";
  } else {
    alerta.textContent = "🟢 OPERACIÓN NORMAL";
    alerta.style.borderColor = "var(--ok)";
    alerta.style.color = "var(--ok)";
  }

  const realEl = document.getElementById("out-real");
  if (PRESET_ACTUAL_REAL !== null) {
    const err = pred - PRESET_ACTUAL_REAL;
    const pct = (Math.abs(err) / PRESET_ACTUAL_REAL) * 100;
    const acc = Math.max(0, 100 - pct);
    realEl.textContent = `✔ Valor real registrado: ${PRESET_ACTUAL_REAL.toFixed(1)} m³ (desviación: ${err >= 0 ? "+" : ""}${err.toFixed(1)} m³ · ${pct.toFixed(2)}% · precisión ${acc.toFixed(2)}%)`;
  } else {
    realEl.textContent = "Simulación interactiva sobre parámetros personalizados.";
  }

  // Gráfico 28 días + pronóstico con IC 95%
  const pal = chartPalette();
  const labels = Array.from({ length: 28 }, (_, i) => `t-${28 - i}`).concat([payload.fecha]);
  const histSeries = [...payload.historial, null];
  const predSeries = Array(27).fill(null).concat([payload.historial[27], Number(pred.toFixed(1))]);
  const upperBand = Array(27).fill(null).concat([payload.historial[27], Number((pred + ic).toFixed(1))]);
  const lowerBand = Array(27).fill(null).concat([payload.historial[27], Number((pred - ic).toFixed(1))]);

  destroyChart("simulador");
  CHARTS.simulador = new Chart(document.getElementById("chart-simulador"), {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "IC 95% sup", data: upperBand, borderColor: "transparent", backgroundColor: pal.bandBg, pointRadius: 0, fill: "+1" },
        { label: "IC 95% inf", data: lowerBand, borderColor: "transparent", backgroundColor: pal.bandBg, pointRadius: 0, fill: false },
        { label: "Historial 28 días (m³)", data: histSeries, borderColor: pal.accent, borderWidth: 2, pointRadius: 2 },
        { label: "Pronóstico día t", data: predSeries, borderColor: pal.teal, backgroundColor: pal.teal, borderDash: [4, 3], borderWidth: 2.5, pointRadius: 5 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { filter: (i) => !i.text.startsWith("IC 95%") } } },
      scales: { y: { title: { display: true, text: "m³/día" } } },
    },
  });
}

async function ejecutarLoteDemo() {
  const base = leerPayloadFormulario();
  const escenarios = [
    { nombre: "Frío + Lluvia fuerte", temp_c: 8.0, lluvia_mm: 18.0, feriado: 0 },
    { nombre: "Fresco + Lluvia moderada", temp_c: 10.5, lluvia_mm: 6.0, feriado: 0 },
    { nombre: "Normal nublado (referencia)", temp_c: 12.5, lluvia_mm: 0.0, feriado: 0 },
    { nombre: "Templado seco", temp_c: 14.5, lluvia_mm: 0.0, feriado: 0 },
    { nombre: "Cálido seco", temp_c: 17.0, lluvia_mm: 0.0, feriado: 0 },
    { nombre: "Feriado templado", temp_c: 14.0, lluvia_mm: 0.0, feriado: 1 },
    { nombre: "Feriado cálido (Semana Santa)", temp_c: 17.5, lluvia_mm: 0.0, feriado: 1 },
  ];

  const casos = escenarios.map((e) => ({
    fecha: base.fecha,
    historial: base.historial,
    temp_c: e.temp_c,
    lluvia_mm: e.lluvia_mm,
    feriado: e.feriado,
  }));

  const t0 = performance.now();
  const res = await fetch("/predecir_lote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ casos }),
  });
  const ms = performance.now() - t0;
  const data = await res.json();
  if (!res.ok) {
    showToast(`Error lote HTTP ${res.status}`);
    return;
  }

  const box = document.getElementById("lote-resultado");
  box.classList.remove("hidden");
  document.getElementById("lote-titulo").innerHTML =
    `Análisis de Sensibilidad por Lote · <code>POST /predecir_lote</code> (${data.n} casos en ${ms.toFixed(1)} ms)`;

  const refPred = data.resultados[2].demanda_m3;
  const tbody = document.querySelector("#tabla-lote tbody");
  tbody.innerHTML = "";
  const csvRows = [["escenario", "fecha", "temp_c", "lluvia_mm", "feriado", "demanda_m3", "modelo"]];

  escenarios.forEach((e, idx) => {
    const val = data.resultados[idx].demanda_m3;
    const delta = val - refPred;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${e.nombre}</td>
      <td>${e.temp_c.toFixed(1)}</td>
      <td>${e.lluvia_mm.toFixed(1)}</td>
      <td>${e.feriado}</td>
      <td><strong>${val.toFixed(1)} m³</strong></td>
      <td style="color:${delta >= 0 ? "var(--warn)" : "var(--accent)"}">${delta >= 0 ? "+" : ""}${delta.toFixed(1)} m³</td>`;
    tbody.appendChild(tr);
    csvRows.push([e.nombre, base.fecha, e.temp_c, e.lluvia_mm, e.feriado, val.toFixed(3), data.resultados[idx].modelo]);
  });
  ULTIMO_LOTE_CSV = csvRows.map((r) => r.join(",")).join("\n");

  const pal = chartPalette();
  destroyChart("lote");
  CHARTS.lote = new Chart(document.getElementById("chart-lote"), {
    type: "bar",
    data: {
      labels: escenarios.map((e) => e.nombre.split(" (")[0]),
      datasets: [
        {
          label: "Pronóstico (m³)",
          data: data.resultados.map((r) => r.demanda_m3),
          backgroundColor: escenarios.map((e) => (e.feriado ? pal.teal : pal.accent)),
          borderRadius: 6,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { title: { display: true, text: "Demanda pronosticada (m³)" } } },
    },
  });
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function exportarLoteCSV() {
  if (!ULTIMO_LOTE_CSV) return;
  const blob = new Blob([ULTIMO_LOTE_CSV], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "pronostico_lote_sectorA.csv";
  a.click();
  showToast("CSV exportado: pronostico_lote_sectorA.csv");
}

/* ========================================================================= */
/* TAB 4: AUDITORÍA DE CONTRATO EN VIVO (15/15)                              */
/* ========================================================================= */
async function ejecutarAuditoriaEnVivo() {
  const btn = document.getElementById("btn-run-audit");
  btn.disabled = true;
  btn.textContent = "⏳ Ejecutando 15 pruebas...";

  const ej = DASH_DATA.casos_ejemplo[0];
  const casoValido = {
    fecha: ej.fecha,
    historial: ej.historial,
    temp_c: ej.temp_c,
    lluvia_mm: ej.lluvia_mm,
    feriado: ej.feriado,
  };

  const post = (url, body) =>
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const tbody = document.querySelector("#tabla-auditoria tbody");
  tbody.innerHTML = "";
  const resultados = [];
  let predLoteRef = null;
  let latencias = [];
  let maxDiffLote = 0;

  const registrar = (num, nombre, ok, detalle) => {
    resultados.push(ok);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${num}</td>
      <td>${nombre}</td>
      <td><span class="badge ${ok ? "badge-prod" : "badge-err"}">${ok ? "✔ OK" : "✘ FALLO"}</span></td>
      <td class="mono">${detalle}</td>`;
    tbody.appendChild(tr);
    document.getElementById("audit-progress").style.width = `${(resultados.length / 15) * 100}%`;
    document.getElementById("audit-score-val").textContent = `${resultados.filter(Boolean).length} / 15`;
  };

  const pruebas = [
    ["GET /salud → 200", async () => { const r = await fetch("/salud"); const j = await r.json(); return [r.status === 200 && j.estado === "ok", `HTTP ${r.status} · modelo=${j.modelo}`]; }],
    ["POST /predecir válido → 200", async () => { const r = await post("/predecir", casoValido); const j = await r.json(); return [r.status === 200 && Number.isFinite(j.demanda_m3) && j.demanda_m3 > 0 && "modelo" in j, `HTTP ${r.status} · ${j.demanda_m3} m³`]; }],
    ["POST cuerpo vacío {} → 422", async () => { const r = await post("/predecir", {}); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["historial de 27 valores → 422", async () => { const r = await post("/predecir", { ...casoValido, historial: casoValido.historial.slice(0, 27) }); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["fecha imposible (2026-13-45) → 422", async () => { const r = await post("/predecir", { ...casoValido, fecha: "2026-13-45" }); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["lluvia negativa (-5) → 422", async () => { const r = await post("/predecir", { ...casoValido, lluvia_mm: -5 }); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["feriado = 7 → 422", async () => { const r = await post("/predecir", { ...casoValido, feriado: 7 }); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["ruta inexistente (/no-existe) → 404", async () => { const r = await fetch("/no-existe"); return [r.status === 404, `HTTP ${r.status}`]; }],
    ["GET /predecir → 405", async () => { const r = await fetch("/predecir"); return [r.status === 405, `HTTP ${r.status}`]; }],
    ["GET /openapi.json → 200", async () => { const r = await fetch("/openapi.json"); return [r.status === 200, `HTTP ${r.status}`]; }],
    ["lote vacío [] → 422", async () => { const r = await post("/predecir_lote", { casos: [] }); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["lote de 257 casos → 422", async () => { const r = await post("/predecir_lote", { casos: Array(257).fill(casoValido) }); return [r.status === 422, `HTTP ${r.status}`]; }],
    ["p95 < 500 ms (20 peticiones)", async () => {
      latencias = [];
      for (let k = 0; k < 20; k++) {
        const t0 = performance.now();
        await post("/predecir", casoValido);
        latencias.push(performance.now() - t0);
      }
      const sorted = [...latencias].sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length * 0.5)];
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
      document.getElementById("audit-p50").textContent = `${p50.toFixed(1)} ms`;
      document.getElementById("audit-p95").textContent = `${p95.toFixed(1)} ms`;
      return [p95 < 500, `p50=${p50.toFixed(1)} ms · p95=${p95.toFixed(1)} ms`];
    }],
    ["POST /predecir_lote válido → 200 y n coincide", async () => {
      const lote = DASH_DATA.casos_ejemplo.map((c) => ({ fecha: c.fecha, historial: c.historial, temp_c: c.temp_c, lluvia_mm: c.lluvia_mm, feriado: c.feriado }));
      const r = await post("/predecir_lote", { casos: lote });
      const j = await r.json();
      predLoteRef = { lote, res: j.resultados };
      return [r.status === 200 && j.n === lote.length, `HTTP ${r.status} · n=${j.n}`];
    }],
    ["Consistencia /predecir_lote vs /predecir (≤ 1 m³)", async () => {
      const diffs = [];
      for (let i = 0; i < Math.min(3, predLoteRef.lote.length); i++) {
        const r = await post("/predecir", predLoteRef.lote[i]);
        const j = await r.json();
        diffs.push(Math.abs(j.demanda_m3 - predLoteRef.res[i].demanda_m3));
      }
      maxDiffLote = Math.max(...diffs);
      document.getElementById("audit-cons").textContent = `${maxDiffLote.toFixed(3)} m³`;
      return [maxDiffLote <= 1.0, `dif. máx. = ${maxDiffLote.toFixed(3)} m³`];
    }],
  ];

  for (let i = 0; i < pruebas.length; i++) {
    const [nombre, fn] = pruebas[i];
    try {
      const [ok, det] = await fn();
      registrar(i + 1, nombre, ok, det);
    } catch (e) {
      registrar(i + 1, nombre, false, e.message);
    }
  }

  // Gráfico de latencias
  const pal = chartPalette();
  destroyChart("latencia");
  CHARTS.latencia = new Chart(document.getElementById("chart-latencia"), {
    type: "line",
    data: {
      labels: latencias.map((_, i) => `#${i + 1}`),
      datasets: [
        {
          label: "Latencia HTTP (ms)",
          data: latencias.map((v) => +v.toFixed(1)),
          borderColor: pal.accent,
          backgroundColor: pal.bandBg,
          borderWidth: 2,
          pointRadius: 3.5,
          fill: true,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, title: { display: true, text: "ms" } } },
    },
  });

  btn.disabled = false;
  btn.textContent = "🔄 Re-ejecutar Auditoría 15/15";
  showToast(`Auditoría completada: ${resultados.filter(Boolean).length}/15 superadas`);
}

/* ========================================================================= */
/* TAB 5: MLOPS Y SEGURIDAD                                                  */
/* ========================================================================= */
function renderMLOps() {
  const reg = API_INFO.registro;
  document.getElementById("mlops-active-box").innerHTML = `
    <strong>Instancia activa:</strong> versión <code>${API_INFO.version_activa}</code> (${API_INFO.arquitectura_activa})<br/>
    <strong>Artefacto cargado:</strong> <code>${API_INFO.archivo_modelo}</code> · Carga única vía <code>lifespan</code><br/>
    <strong>Verificación SHA-256 al arranque:</strong> ${API_INFO.sha256_verificado ? "<b style='color:var(--ok)'>✔ APROBADA</b>" : "✘ FALLIDA"}<br/>
    <strong>Huella completa:</strong> <span class="mono">${API_INFO.sha256_activo}</span>
  `;

  const tbody = document.querySelector("#tabla-registro tbody");
  tbody.innerHTML = "";
  (reg.versiones || []).forEach((v) => {
    const tr = document.createElement("tr");
    const isActiva = v.version === API_INFO.version_activa;
    if (isActiva) tr.className = "row-winner";
    const cls = isActiva ? "badge-prod" : "badge-back";
    tr.innerHTML = `
      <td><strong>${v.version}</strong></td>
      <td><span class="badge ${cls}">${isActiva ? "ACTIVA" : v.estado}</span></td>
      <td>${v.arquitectura}</td>
      <td>${v.formato}</td>
      <td>${(v.parametros.num_parametros || 0).toLocaleString("es-PE")}</td>
      <td><strong>${v.metricas.rmse_val_media.toFixed(2)} ± ${v.metricas.rmse_val_std.toFixed(2)}</strong></td>
      <td>${v.metricas.mae_val_media.toFixed(2)}</td>
      <td class="mono" title="${v.sha256}">${v.sha256.slice(0, 18)}…</td>
      <td class="mono">${v.fecha}</td>`;
    tbody.appendChild(tr);
  });
}

document.addEventListener("DOMContentLoaded", inicializar);
