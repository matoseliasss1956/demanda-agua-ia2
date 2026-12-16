/* Dashboard Interactivo — Pronóstico de Demanda de Agua (Sector A · El Tambo)
 * Código limpio en JavaScript puro editable en Visual Studio Code.
 */

let DASH_DATA = null;
let API_INFO = null;
let CHARTS = {};
let PRESET_ACTUAL_REAL = null;

Chart.defaults.color = "#93a7c2";
Chart.defaults.borderColor = "rgba(36, 55, 84, 0.7)";
Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';

function configurarPestanas() {
  const buttons = document.querySelectorAll(".tab");
  const panels = document.querySelectorAll(".panel");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      buttons.forEach((b) => b.classList.remove("active"));
      panels.forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });
}

async function inicializar() {
  configurarPestanas();

  try {
    const [resSalud, resInfo, resData] = await Promise.all([
      fetch("/salud"),
      fetch("/api/info"),
      fetch("/api/dashboard-data"),
    ]);

    const salud = await resSalud.json();
    API_INFO = await resInfo.json();
    DASH_DATA = await resData.json();

    // Actualizar pills de estado
    document.getElementById("pill-salud").textContent = `● /salud: ${salud.estado.toUpperCase()}`;
    document.getElementById("pill-modelo").textContent = `Modelo: ${API_INFO.version_activa} (${API_INFO.arquitectura_activa})`;
    document.getElementById("pill-sha").textContent = API_INFO.sha256_verificado
      ? `SHA-256 ✔ ${API_INFO.sha256_activo.slice(0, 10)}…`
      : "SHA-256 ⚠ No verificado";

    renderKPIs();
    renderSerieHistorica("2025");
    renderValidacion("feb-abr");
    renderComparacion();
    renderCurvaAprendizaje();
    renderSimulador();
    renderMLOps();

    document.getElementById("select-anio").addEventListener("change", (e) => renderSerieHistorica(e.target.value));
    document.getElementById("select-trimestre").addEventListener("change", (e) => renderValidacion(e.target.value));
  } catch (err) {
    document.getElementById("pill-salud").textContent = "● Error de conexión";
    console.error("Error inicializando dashboard:", err);
  }
}

function renderKPIs() {
  const p = DASH_DATA.proyecto;
  document.getElementById("kpi-dias").textContent = `${p.total_dias.toLocaleString("es-PE")} días`;
  document.getElementById("kpi-rango").textContent = p.rango_fechas;
  document.getElementById("kpi-limpieza").textContent = `${p.huecos_imputados} huecos · ${p.cortes_detectados} cortes`;
  document.getElementById("kpi-rmse").textContent = `${p.rmse_ganador.toFixed(2)} ± ${p.rmse_ganador_std.toFixed(2)} m³`;
  document.getElementById("kpi-modelo-nombre").textContent = `Ganador: ${p.modelo_ganador} · MAE ${p.mae_ganador.toFixed(1)} m³`;
  document.getElementById("kpi-reduccion").textContent = `-${p.reduccion_error_pct.toFixed(1)}% error`;
  document.getElementById("kpi-razon").textContent = `Razón ${p.razon_vs_base.toFixed(3)}× (meta ≤ 0.85×)`;
}

function destroyChart(id) {
  if (CHARTS[id]) {
    CHARTS[id].destroy();
    delete CHARTS[id];
  }
}

function renderSerieHistorica(anio) {
  const s = DASH_DATA.serie_historica;
  const idx = [];
  for (let i = 0; i < s.fechas.length; i++) {
    if (anio === "all" || s.fechas[i].startsWith(anio)) idx.push(i);
  }

  const labels = idx.map((i) => s.fechas[i]);
  const limpia = idx.map((i) => s.demanda_limpia[i]);
  const cortes = idx.map((i) => (s.es_corte[i] ? s.demanda_raw[i] : null));
  const huecos = idx.map((i) => (s.es_hueco[i] ? s.demanda_limpia[i] : null));

  destroyChart("serie");
  CHARTS.serie = new Chart(document.getElementById("chart-serie"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Demanda limpia (m³/día)",
          data: limpia,
          borderColor: "#38bdf8",
          backgroundColor: "rgba(56, 189, 248, 0.08)",
          borderWidth: 1.7,
          pointRadius: 0,
          fill: true,
        },
        {
          label: "Cortes de servicio detectados (original)",
          data: cortes,
          borderColor: "#f43f5e",
          backgroundColor: "#f43f5e",
          pointRadius: 5,
          showLine: false,
        },
        {
          label: "Huecos imputados",
          data: huecos,
          borderColor: "#f59e0b",
          backgroundColor: "#f59e0b",
          pointStyle: "triangle",
          pointRadius: 5.5,
          showLine: false,
        },
      ],
    },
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

function renderValidacion(periodo) {
  const v = DASH_DATA.validacion_2025;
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

  destroyChart("validacion");
  CHARTS.validacion = new Chart(document.getElementById("chart-validacion"), {
    type: "line",
    data: {
      labels: idx.map((i) => v.fechas[i]),
      datasets: [
        {
          label: "Real 2025 (limpia)",
          data: idx.map((i) => v.real[i]),
          borderColor: "#e2e8f0",
          borderWidth: 2,
          pointRadius: 0,
        },
        {
          label: "Red Neuronal v2 (producción)",
          data: idx.map((i) => v.prediccion_v2[i]),
          borderColor: "#14b8a6",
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
        },
      ],
    },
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

function renderComparacion() {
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
      <td>${m.razon_vs_base.toFixed(3)}×</td>
    `;
    tbody.appendChild(tr);
  });

  // Tabla hiperparámetros
  const tbExp = document.querySelector("#tabla-hiperparametros tbody");
  tbExp.innerHTML = "";
  DASH_DATA.exploracion_hiperparametros.forEach((e, idx) => {
    const tr = document.createElement("tr");
    if (idx === 0) tr.className = "row-winner";
    tr.innerHTML = `
      <td><strong>${e.arquitectura}</strong></td>
      <td>${e.config}</td>
      <td>${e.params.toLocaleString("es-PE")}</td>
      <td>${e.rmse_media.toFixed(2)} ± ${e.rmse_std.toFixed(2)}</td>
      <td>${e.mae_media.toFixed(2)} ± ${e.mae_std.toFixed(2)}</td>
      <td>${e.razon_vs_base.toFixed(3)}×</td>
    `;
    tbExp.appendChild(tr);
  });

  // Gráfico barras comparativo
  destroyChart("comparacion");
  CHARTS.comparacion = new Chart(document.getElementById("chart-comparacion"), {
    type: "bar",
    data: {
      labels: modelos.map((m) => m.modelo.replace("Red Neuronal · ", "RN · ").replace("Línea base · ", "Base · ")),
      datasets: [
        {
          label: "RMSE Validación (m³/día)",
          data: modelos.map((m) => m.rmse_media),
          backgroundColor: modelos.map((m) =>
            m.familia === "Red neuronal" ? "#38bdf8" : m.familia.includes("Lineal") ? "#14b8a6" : "#64748b"
          ),
          borderRadius: 6,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { beginAtZero: true, title: { display: true, text: "RMSE (m³/día)" } } },
    },
  });
}

function renderCurvaAprendizaje() {
  const c = DASH_DATA.curva_aprendizaje;
  document.getElementById("desc-curva").textContent = `Red ganadora: ${c.modelo} · evolución por época.`;

  destroyChart("curva");
  CHARTS.curva = new Chart(document.getElementById("chart-curva"), {
    type: "line",
    data: {
      labels: c.epocas,
      datasets: [
        {
          label: "RMSE Entrenamiento",
          data: c.train_rmse,
          borderColor: "#14b8a6",
          borderWidth: 2,
          pointRadius: 0,
        },
        {
          label: "RMSE Validación",
          data: c.val_rmse,
          borderColor: "#f43f5e",
          borderWidth: 2,
          borderDash: [5, 3],
          pointRadius: 0,
        },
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

function aplicarPreset(caso) {
  document.getElementById("in-fecha").value = caso.fecha;
  document.getElementById("in-temp").value = caso.temp_c;
  document.getElementById("lbl-temp").textContent = Number(caso.temp_c).toFixed(1);
  document.getElementById("in-lluvia").value = caso.lluvia_mm;
  document.getElementById("lbl-lluvia").textContent = Number(caso.lluvia_mm).toFixed(1);
  document.getElementById("in-feriado").value = String(caso.feriado);
  document.getElementById("in-historial").value = caso.historial.join(", ");
  PRESET_ACTUAL_REAL = caso.real_m3;
  ejecutarPrediccion();
}

function renderSimulador() {
  const box = document.getElementById("preset-buttons");
  box.innerHTML = "";
  DASH_DATA.casos_ejemplo.forEach((caso) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-btn";
    btn.textContent = caso.etiqueta;
    btn.addEventListener("click", () => aplicarPreset(caso));
    box.appendChild(btn);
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

  document.getElementById("form-predecir").addEventListener("submit", (e) => {
    e.preventDefault();
    ejecutarPrediccion();
  });

  document.getElementById("btn-lote").addEventListener("click", ejecutarLoteDemo);

  if (DASH_DATA.casos_ejemplo.length > 0) {
    aplicarPreset(DASH_DATA.casos_ejemplo[1] || DASH_DATA.casos_ejemplo[0]);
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

async function ejecutarPrediccion() {
  const payload = leerPayloadFormulario();
  const t0 = performance.now();
  const res = await fetch("/predecir", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const ms = performance.now() - t0;
  const data = await res.json();

  if (!res.ok) {
    document.getElementById("out-demanda").textContent = `Error HTTP ${res.status}`;
    document.getElementById("out-real").textContent = JSON.stringify(data.detail);
    return;
  }

  const media28 = payload.historial.reduce((a, b) => a + b, 0) / payload.historial.length;
  const diff = data.demanda_m3 - media28;
  document.getElementById("out-demanda").textContent = `${data.demanda_m3.toLocaleString("es-PE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m³`;
  document.getElementById("out-modelo").textContent = `Modelo: ${data.modelo}`;
  document.getElementById("out-latencia").textContent = `Latencia HTTP: ${ms.toFixed(1)} ms`;
  document.getElementById("out-delta").textContent = `vs. media 28d: ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} m³`;

  const realEl = document.getElementById("out-real");
  if (PRESET_ACTUAL_REAL !== null) {
    const err = data.demanda_m3 - PRESET_ACTUAL_REAL;
    realEl.textContent = `Valor real registrado ese día: ${PRESET_ACTUAL_REAL.toFixed(1)} m³ (error: ${err >= 0 ? "+" : ""}${err.toFixed(1)} m³)`;
  } else {
    realEl.textContent = "Escenario personalizado (simulación de sensibilidad).";
  }

  // Mini gráfico de 28 días + día predicho
  const labels = Array.from({ length: 28 }, (_, i) => `t-${28 - i}`).concat([payload.fecha]);
  const histSeries = [...payload.historial, null];
  const predSeries = Array(27).fill(null).concat([payload.historial[27], data.demanda_m3]);

  destroyChart("simulador");
  CHARTS.simulador = new Chart(document.getElementById("chart-simulador"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Historial 28 días (m³)",
          data: histSeries,
          borderColor: "#38bdf8",
          borderWidth: 2,
          pointRadius: 2,
        },
        {
          label: "Pronóstico día siguiente",
          data: predSeries,
          borderColor: "#14b8a6",
          backgroundColor: "#14b8a6",
          borderDash: [4, 3],
          borderWidth: 2.5,
          pointRadius: 5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { title: { display: true, text: "m³/día" } } },
    },
  });
}

async function ejecutarLoteDemo() {
  const base = leerPayloadFormulario();
  const escenarios = [
    { nombre: "Frío + Lluvia fuerte", temp_c: 8.0, lluvia_mm: 18.0, feriado: 0 },
    { nombre: "Fresco + Lluvia moderada", temp_c: 10.5, lluvia_mm: 6.0, feriado: 0 },
    { nombre: "Normal nublado", temp_c: 12.5, lluvia_mm: 0.0, feriado: 0 },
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
  if (!res.ok) return;

  const box = document.getElementById("lote-resultado");
  box.classList.remove("hidden");
  const tbody = document.querySelector("#tabla-lote tbody");
  tbody.innerHTML = "";
  escenarios.forEach((e, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${e.nombre}</td>
      <td>${e.temp_c.toFixed(1)}</td>
      <td>${e.lluvia_mm.toFixed(1)}</td>
      <td>${e.feriado}</td>
      <td><strong>${data.resultados[idx].demanda_m3.toFixed(1)} m³</strong></td>
    `;
    tbody.appendChild(tr);
  });
  box.querySelector("h3").innerHTML = `Respuesta de <code>POST /predecir_lote</code> (${data.n} casos en ${ms.toFixed(1)} ms)`;
}

function renderMLOps() {
  const reg = API_INFO.registro;
  document.getElementById("mlops-active-box").innerHTML = `
    <strong>Instancia activa:</strong> versión <code>${API_INFO.version_activa}</code> (${API_INFO.arquitectura_activa})<br/>
    <strong>Artefacto:</strong> <code>${API_INFO.archivo_modelo}</code><br/>
    <strong>Verificación SHA-256 al arranque:</strong> ${API_INFO.sha256_verificado ? "✔ APROBADA" : "✘ FALLIDA"}<br/>
    <strong>Huella completa:</strong> <span class="mono">${API_INFO.sha256_activo}</span>
  `;

  const tbody = document.querySelector("#tabla-registro tbody");
  tbody.innerHTML = "";
  (reg.versiones || []).forEach((v) => {
    const tr = document.createElement("tr");
    if (v.version === API_INFO.version_activa) tr.className = "row-winner";
    const cls = v.version === API_INFO.version_activa ? "badge-prod" : "badge-back";
    tr.innerHTML = `
      <td><strong>${v.version}</strong></td>
      <td><span class="badge ${cls}">${v.version === API_INFO.version_activa ? "ACTIVA" : v.estado}</span></td>
      <td>${v.arquitectura}</td>
      <td>${v.formato}</td>
      <td>${v.metricas.rmse_val_media.toFixed(2)} ± ${v.metricas.rmse_val_std.toFixed(2)}</td>
      <td>${v.metricas.mae_val_media.toFixed(2)}</td>
      <td class="mono" title="${v.sha256}">${v.sha256.slice(0, 18)}…</td>
      <td>${v.fecha}</td>
    `;
    tbody.appendChild(tr);
  });
}

document.addEventListener("DOMContentLoaded", inicializar);
