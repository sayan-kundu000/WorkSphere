FROM python:3.12-slim AS runner
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN addgroup --system worksphere && adduser --system --ingroup worksphere worksphere
COPY pyproject.toml ./
COPY worksphere_analytics ./worksphere_analytics
COPY app ./app
RUN pip install --no-cache-dir .
USER worksphere
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')" || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
