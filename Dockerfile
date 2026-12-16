# Imagen base con versión exacta fija (sin :latest)
FROM python:3.11.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MODELO_VERSION=v2 \
    REGISTRO_RUTA=/app/servicio/registro.json \
    VERIFICAR_SHA256=true

WORKDIR /app

# Dependencias instaladas ANTES de copiar el código para aprovechar caché de capas
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Código del servicio, modelos ONNX, registro y dashboard
COPY servicio /app/servicio

# Usuario sin privilegios (UID 1000 compatible con Hugging Face Spaces y buenas prácticas)
RUN useradd -m -u 1000 appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

# Arranque en forma exec (PID 1 recibe señales de cierre correctamente)
CMD ["uvicorn", "servicio.servicio:app", "--host", "0.0.0.0", "--port", "8000"]
