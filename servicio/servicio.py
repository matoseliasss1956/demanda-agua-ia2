"""Servicio REST de pronóstico diario de demanda de agua potable (Sector A · El Tambo).

Contrato oficial:
  GET  /salud          -> 200 {"estado": "ok", "modelo": version}
  POST /predecir       -> 200 {"demanda_m3": float, "modelo": version}
  POST /predecir_lote  -> 200 {"n": int, "resultados": [{"demanda_m3": float, "modelo": version}]}

Dashboard web (HTML/CSS/JS):
  GET  /               -> Interfaz interactiva de monitoreo, análisis y simulación en vivo
  GET  /api/info       -> Metadatos del modelo activo, registro y verificación SHA-256
  GET  /api/dashboard-data -> Datos agregados del experimento para visualizaciones

Variables de entorno:
  MODELO_VERSION   Versión en registro.json a cargar (ej. "v2" o "v1" para rollback)
  REGISTRO_RUTA    Ruta al archivo registro.json (por defecto servicio/registro.json)
  MODELO_RUTA      Ruta explícita opcional al archivo .onnx
  PREPROC_RUTA     Ruta explícita opcional al archivo preproc_*.json
  VERIFICAR_SHA256 "true" (por defecto) para exigir validación SHA-256 antes de cargar
"""

from __future__ import annotations

import hashlib
import json
import math
import os
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path
from typing import Any, Literal

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"


def calcular_sha256(ruta: Path) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(65536), b""):
            h.update(bloque)
    return h.hexdigest()


def construir_vector_entrada(
    fecha_obj: date,
    historial: list[float],
    temp_c: float,
    lluvia_mm: float,
    feriado: int,
    preproc: dict[str, Any],
) -> tuple[np.ndarray, float]:
    """Construye el vector normalizado estrictamente causal (idéntico al entrenamiento)."""
    hist = np.asarray(historial, dtype=np.float32)
    mu_28 = float(np.mean(hist))
    h_rel = hist - mu_28

    same_dow_mean = float(np.mean([h_rel[-7], h_rel[-14], h_rel[-21], h_rel[-28]]))
    mean_last7 = float(np.mean(h_rel[-7:]))
    mean_prev7 = float(np.mean(h_rel[-14:-7]))
    trend_7 = mean_last7 - mean_prev7
    std_28 = float(np.std(h_rel))

    dow = fecha_obj.weekday()  # 0=Lunes .. 6=Domingo
    dow_oh = [1.0 if dow == d else 0.0 for d in range(7)]
    is_weekend = 1.0 if dow >= 5 else 0.0

    doy = fecha_obj.timetuple().tm_yday
    doy_sin1 = math.sin(2.0 * math.pi * doy / 365.25)
    doy_cos1 = math.cos(2.0 * math.pi * doy / 365.25)
    doy_sin2 = math.sin(4.0 * math.pi * doy / 365.25)
    doy_cos2 = math.cos(4.0 * math.pi * doy / 365.25)

    rain_pos = max(0.0, float(lluvia_mm))
    rain_log = math.log1p(rain_pos)
    rain_flag = 1.0 if rain_pos > 0.0 else 0.0
    temp_f = float(temp_c)

    exo = np.array(
        [
            same_dow_mean,
            mean_last7,
            trend_7,
            std_28,
            *dow_oh,
            is_weekend,
            doy_sin1,
            doy_cos1,
            doy_sin2,
            doy_cos2,
            temp_f,
            temp_f**2,
            rain_pos,
            rain_log,
            rain_flag,
            float(feriado),
        ],
        dtype=np.float32,
    )

    tipo = preproc["tipo_entrada"]
    if tipo == "tabular":
        tab = np.concatenate([h_rel, exo]).astype(np.float32)
        mean = np.asarray(preproc["mean"], dtype=np.float32)
        scale = np.asarray(preproc["scale"], dtype=np.float32)
        vec = (tab - mean) / scale
    elif tipo == "seq_exo":
        seq_std = float(preproc["seq_std"])
        exo_mean = np.asarray(preproc["exo_mean"], dtype=np.float32)
        exo_scale = np.asarray(preproc["exo_scale"], dtype=np.float32)
        seq_s = h_rel / seq_std
        exo_s = (exo - exo_mean) / exo_scale
        vec = np.concatenate([seq_s, exo_s]).astype(np.float32)
    else:
        raise ValueError(f"Tipo de entrada no soportado en preproc: {tipo}")

    return vec.astype(np.float32), mu_28


class EstadoServicio:
    def __init__(self) -> None:
        self.version: str = ""
        self.arquitectura: str = ""
        self.sha256_verificado: bool = False
        self.sha256_real: str = ""
        self.ruta_modelo: Path | None = None
        self.preproc: dict[str, Any] = {}
        self.registro: dict[str, Any] = {}
        self.sesion: ort.InferenceSession | None = None
        self.input_name: str = "entrada"
        self.output_name: str = "delta_demanda"

    def cargar_una_vez(self) -> None:
        registro_ruta = Path(os.getenv("REGISTRO_RUTA", str(BASE_DIR / "registro.json")))
        if not registro_ruta.exists():
            raise RuntimeError(f"No se encontró el registro de modelos: {registro_ruta}")

        self.registro = json.loads(registro_ruta.read_text(encoding="utf-8"))
        version_solicitada = os.getenv(
            "MODELO_VERSION",
            self.registro.get("version_activa_defecto", "v2"),
        ).strip()

        entrada_ver = next(
            (v for v in self.registro.get("versiones", []) if v.get("version") == version_solicitada),
            None,
        )
        if entrada_ver is None:
            disponibles = [v.get("version") for v in self.registro.get("versiones", [])]
            raise RuntimeError(
                f"Versión '{version_solicitada}' no encontrada en registro.json. Disponibles: {disponibles}"
            )

        ruta_modelo_env = os.getenv("MODELO_RUTA", "").strip()
        ruta_preproc_env = os.getenv("PREPROC_RUTA", "").strip()

        ruta_modelo = Path(ruta_modelo_env) if ruta_modelo_env else (registro_ruta.parent / entrada_ver["archivo_modelo"])
        ruta_preproc = Path(ruta_preproc_env) if ruta_preproc_env else (registro_ruta.parent / entrada_ver["archivo_preproc"])

        if not ruta_modelo.exists():
            raise RuntimeError(f"No existe el archivo del modelo: {ruta_modelo}")
        if not ruta_preproc.exists():
            raise RuntimeError(f"No existe el archivo de preprocesamiento: {ruta_preproc}")

        # Verificación obligatoria de huella SHA-256 ANTES de cargar el artefacto
        verificar_sha = os.getenv("VERIFICAR_SHA256", "true").lower() not in ("0", "false", "no")
        sha_esperado = entrada_ver.get("sha256", "")
        sha_real = calcular_sha256(ruta_modelo)
        if verificar_sha and sha_real != sha_esperado:
            raise RuntimeError(
                f"Fallo de integridad SHA-256 para {ruta_modelo.name} (versión {version_solicitada}). "
                f"Esperado={sha_esperado}, Calculado={sha_real}"
            )

        self.preproc = json.loads(ruta_preproc.read_text(encoding="utf-8"))
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        self.sesion = ort.InferenceSession(
            str(ruta_modelo),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        self.input_name = self.sesion.get_inputs()[0].name
        self.output_name = self.sesion.get_outputs()[0].name

        # Warmup inicial para evitar latencia en frío en la primera petición
        n_feat = int(self.preproc["n_features"])
        dummy = np.zeros((1, n_feat), dtype=np.float32)
        self.sesion.run([self.output_name], {self.input_name: dummy})

        self.version = version_solicitada
        self.arquitectura = entrada_ver.get("arquitectura", "Red Neuronal")
        self.sha256_verificado = verificar_sha and (sha_real == sha_esperado)
        self.sha256_real = sha_real
        self.ruta_modelo = ruta_modelo

    def predecir_lote(self, casos: list[EntradaPrediccion]) -> list[float]:
        assert self.sesion is not None, "Modelo no inicializado"
        vectores = []
        anclas = []
        for c in casos:
            vec, mu = construir_vector_entrada(
                c.fecha_parseada, c.historial, c.temp_c, c.lluvia_mm, c.feriado, self.preproc
            )
            vectores.append(vec)
            anclas.append(mu)

        matriz = np.stack(vectores, axis=0).astype(np.float32)
        deltas = self.sesion.run([self.output_name], {self.input_name: matriz})[0].reshape(-1)
        preds = [max(1.0, float(mu + d)) for mu, d in zip(anclas, deltas)]
        return preds


ESTADO = EstadoServicio()


class EntradaPrediccion(BaseModel):
    fecha: str = Field(..., description="Fecha a predecir en formato AAAA-MM-DD", examples=["2026-02-01"])
    historial: list[float] = Field(
        ...,
        min_length=28,
        max_length=28,
        description="Demanda diaria (m³) de los 28 días anteriores ordenados de t-28 a t-1",
    )
    temp_c: float = Field(..., description="Temperatura media esperada del día (°C)", examples=[13.2])
    lluvia_mm: float = Field(..., ge=0.0, description="Precipitación esperada del día (mm, >= 0)", examples=[0.0])
    feriado: Literal[0, 1] = Field(..., description="1 si es feriado nacional o Semana Santa, 0 si no", examples=[0])

    @field_validator("fecha")
    @classmethod
    def validar_fecha(cls, v: str) -> str:
        if not isinstance(v, str) or len(v) != 10:
            raise ValueError("La fecha debe tener formato exacto AAAA-MM-DD")
        try:
            datetime.strptime(v, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError(f"Fecha imposible o formato inválido: {v}") from exc
        return v

    @field_validator("historial")
    @classmethod
    def validar_historial(cls, v: list[float]) -> list[float]:
        if len(v) != 28:
            raise ValueError("El historial debe contener exactamente 28 valores numéricos")
        for x in v:
            if not math.isfinite(x) or x < 0:
                raise ValueError("Todos los valores del historial deben ser números finitos no negativos")
        return v

    @field_validator("temp_c", "lluvia_mm")
    @classmethod
    def validar_finitos(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("El valor numérico debe ser finito")
        return float(v)

    @field_validator("feriado", mode="before")
    @classmethod
    def validar_feriado_estricto(cls, v: Any) -> int:
        if isinstance(v, bool) or not isinstance(v, int) or v not in (0, 1):
            raise ValueError("feriado debe ser exactamente 0 o 1")
        return v

    @property
    def fecha_parseada(self) -> date:
        return datetime.strptime(self.fecha, "%Y-%m-%d").date()


class SalidaPrediccion(BaseModel):
    demanda_m3: float
    modelo: str


class EntradaLote(BaseModel):
    casos: list[EntradaPrediccion] = Field(..., min_length=1, max_length=256)


class SalidaLote(BaseModel):
    n: int
    resultados: list[SalidaPrediccion]


@asynccontextmanager
async def lifespan(_: FastAPI):
    ESTADO.cargar_una_vez()
    yield


app = FastAPI(
    title="API de Pronóstico de Demanda de Agua Potable — Sector A (El Tambo)",
    description=(
        "Servicio en producción de Inteligencia Artificial II (UPLA 2026-II). "
        "Despliega una red neuronal exportada en ONNX con verificación previa de huella SHA-256."
    ),
    version="2.0.0",
    lifespan=lifespan,
)

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/salud", tags=["Contrato Oficial"])
def salud():
    return {"estado": "ok", "modelo": ESTADO.version}


@app.post("/predecir", response_model=SalidaPrediccion, tags=["Contrato Oficial"])
def predecir(entrada: EntradaPrediccion):
    pred = ESTADO.predecir_lote([entrada])[0]
    return SalidaPrediccion(demanda_m3=round(pred, 3), modelo=ESTADO.version)


@app.post("/predecir_lote", response_model=SalidaLote, tags=["Contrato Oficial"])
def predecir_lote(entrada: EntradaLote):
    preds = ESTADO.predecir_lote(entrada.casos)
    resultados = [SalidaPrediccion(demanda_m3=round(p, 3), modelo=ESTADO.version) for p in preds]
    return SalidaLote(n=len(resultados), resultados=resultados)


@app.get("/api/info", tags=["Dashboard y MLOps"])
def info_mlops():
    return {
        "estado": "ok",
        "version_activa": ESTADO.version,
        "arquitectura_activa": ESTADO.arquitectura,
        "sha256_verificado": ESTADO.sha256_verificado,
        "sha256_activo": ESTADO.sha256_real,
        "archivo_modelo": ESTADO.ruta_modelo.name if ESTADO.ruta_modelo else "",
        "registro": ESTADO.registro,
    }


@app.get("/api/dashboard-data", tags=["Dashboard y MLOps"])
def obtener_datos_dashboard():
    ruta = BASE_DIR / "dashboard_data.json"
    if not ruta.exists():
        raise HTTPException(status_code=404, detail="Archivo dashboard_data.json no generado aún")
    return json.loads(ruta.read_text(encoding="utf-8"))


@app.get("/", include_in_schema=False)
def dashboard_index():
    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        return {"mensaje": "API de Pronóstico de Demanda de Agua activa. Visita /docs"}
    return FileResponse(str(index_file))
