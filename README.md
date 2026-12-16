---
title: Pronostico Demanda Agua Sector A
emoji: 💧
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 8000
pinned: false
---

# Proyecto Final · IA II (3331A3) — Pronóstico de Demanda de Agua Potable (Sector A · El Tambo)

**Integrantes (Grupo):**
- Matos Huaman Elias
- Rios Romero Dayana
- Flores Lavada Nicole

**Curso:** Inteligencia Artificial II (3331A3) · UPLA 2026-II  
**Aviso:** Los datos de `demanda_sectorA_2021_2025.csv` son sintéticos con fines académicos y no deben usarse para decisiones reales.

---

## Estructura del proyecto

```text
.
├── informe.pdf                 # Informe técnico completo (≤ 8 páginas)
├── notebook.ipynb              # Experimentos ejecutados de principio a fin (compatible con Google Colab)
├── presentacion.pptx           # Presentación de apoyo para exposición (10 min)
├── Dockerfile                  # Imagen endurecida (python:3.11.11-slim, usuario no root, CMD exec)
├── requirements.txt            # Dependencias exactas de producción (FastAPI + ONNX Runtime)
├── .dockerignore               # Exclusiones para contexto de build liviano
├── README.md                   # Esta guía (también compatible con Hugging Face Spaces Docker)
└── servicio/
    ├── __init__.py
    ├── servicio.py             # API FastAPI (contrato oficial + verificación SHA-256 + dashboard)
    ├── registro.json           # Registro de versiones v1 (GRU) y v2 (MLP) con huellas SHA-256
    ├── dashboard_data.json     # Métricas y series reales para el dashboard web
    ├── modelos/
    │   ├── modelo_v1.onnx      # Versión v1 (GRU · respaldo para rollback)
    │   ├── preproc_v1.json
    │   ├── modelo_v2.onnx      # Versión v2 (MLP · producción por defecto)
    │   └── preproc_v2.json
    └── static/                 # Dashboard Web en HTML + CSS + JavaScript (editable en VS Code)
        ├── index.html
        ├── styles.css
        └── app.js
```

---

## 1. Ejecución local (PowerShell / Visual Studio Code)

### 1.1 Crear entorno e instalar dependencias del servicio
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 1.2 Levantar el servicio API + Dashboard Web (versión por defecto `v2`)
```powershell
uvicorn servicio.servicio:app --host 127.0.0.1 --port 8000
```
- **Dashboard Web (HTML/CSS/JS):** abrir `http://127.0.0.1:8000/`
- **Documentación OpenAPI interactiva:** `http://127.0.0.1:8000/docs`
- **Salud del servicio:** `http://127.0.0.1:8000/salud`

### 1.3 Ejecutar el autoverificador oficial del contrato (15/15)
En una segunda terminal (con `httpx`, `numpy` y `pandas` instalados):
```powershell
python autoverificar_contrato.py --url http://127.0.0.1:8000 --datos demanda_sectorA_2021_2025.csv
```

### 1.4 Demostración de rollback local (`v2` → `v1`) sin tocar código
```powershell
$env:MODELO_VERSION = "v1"
uvicorn servicio.servicio:app --host 127.0.0.1 --port 8000
```
Comprobar el cambio en `GET http://127.0.0.1:8000/salud` → `{"estado": "ok", "modelo": "v1"}`.

---

## 2. Construcción y ejecución con Docker

### 2.1 Construir la imagen
```bash
docker build -t demanda-agua-sectora:1.0 .
```

### 2.2 Ejecutar el contenedor en producción (`v2`)
```bash
docker run --rm -p 8000:8000 --name api-agua demanda-agua-sectora:1.0
```

### 2.3 Rollback en contenedor a `v1` mediante variable de entorno
```bash
docker run --rm -p 8000:8000 -e MODELO_VERSION=v1 --name api-agua-v1 demanda-agua-sectora:1.0
```

### 2.4 Verificar con `curl`
```bash
curl http://127.0.0.1:8000/salud
```

---

## 3. Despliegue gratuito del Dashboard + API en Hugging Face Spaces (Docker)

1. Crear una cuenta gratuita en [https://huggingface.co](https://huggingface.co).
2. Ir a **Spaces → Create new Space**:
   - **Space name:** `demanda-agua-sectora`
   - **SDK:** seleccionar **Docker** (plantilla *Blank*).
   - **Hardware:** `CPU basic · 2 vCPU · 16 GB RAM (Free)`.
3. Subir a la raíz del Space (desde la pestaña **Files → Add file → Upload files** o con `git push`):
   - `README.md` (ya incluye la cabecera YAML con `sdk: docker` y `app_port: 8000`)
   - `Dockerfile`
   - `requirements.txt`
   - `.dockerignore`
   - Toda la carpeta `servicio/`
4. Hugging Face construirá la imagen Docker automáticamente y publicará:
   - Dashboard interactivo en `https://<tu-usuario>-demanda-agua-sectora.hf.space/`
   - Endpoints del contrato en `/salud`, `/predecir`, `/predecir_lote` y `/docs`.

---

## 4. Reproducción de experimentos en Google Colab

1. Subir `notebook.ipynb` a [Google Colab](https://colab.research.google.com).
2. Ejecutar **Entorno de ejecución → Ejecutar todas**.
3. Al detectar Google Colab, el notebook instalará automáticamente `onnx` y `onnxruntime` y solicitará subir `demanda_sectorA_2021_2025.csv` si no se encuentra en el directorio.
