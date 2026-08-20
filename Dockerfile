FROM python:3.11-slim

WORKDIR /app

# install deps first so this layer is cached across code-only changes
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Render (and most PaaS targets) inject PORT at runtime; default it for
# local `docker run` where no PORT is set.
ENV PORT=8420
EXPOSE 8420

# 2 workers is a sane default for a free/small instance; bump via the
# WEB_CONCURRENCY env var on a bigger plan without touching this file.
CMD ["sh", "-c", "gunicorn -w ${WEB_CONCURRENCY:-2} -b 0.0.0.0:${PORT} --timeout 30 run:app"]
