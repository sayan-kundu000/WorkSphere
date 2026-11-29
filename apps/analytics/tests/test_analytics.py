from datetime import datetime, timedelta, timezone
from pathlib import Path
import time

from fastapi.testclient import TestClient

from app.main import SERVICE_AUTH_TOKEN, app
from worksphere_analytics import (
    ExportValidationError,
    TaskActivityRecord,
    process_task_stream,
    stream_csv_records,
    write_streaming_reports,
)

client = TestClient(app)


def test_health_and_readiness():
    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200


def test_analytics_requires_valid_service_token():
    resp = client.post(
        "/api/v1/analytics/compute",
        json={"organization_id": "org-1", "tasks": []},
    )
    assert resp.status_code == 401


def test_analytics_compute_success_and_validation_error():
    now = datetime.now(timezone.utc)
    resp = client.post(
        "/api/v1/analytics/compute",
        headers={"x-service-token": SERVICE_AUTH_TOKEN},
        json={
            "organization_id": "org-acme",
            "tasks": [
                {
                    "id": "t1",
                    "project_id": "p1",
                    "status": "done",
                    "priority": "high",
                    "estimated_hours": 4,
                    "created_at": (now - timedelta(hours=10)).isoformat(),
                    "completed_at": now.isoformat(),
                },
                {
                    "id": "t2",
                    "project_id": "p1",
                    "status": "in_progress",
                    "priority": "urgent",
                    "estimated_hours": 6,
                    "created_at": (now - timedelta(days=3)).isoformat(),
                    "due_date": (now - timedelta(days=1)).isoformat(),
                },
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["total_tasks"] == 2
    assert body["completed_tasks"] == 1
    assert body["overdue_tasks"] == 1
    assert body["overdue_task_ids"] == ["t2"]
    assert body["avg_cycle_time_hours"] == 10.0

    bad = client.post(
        "/api/v1/analytics/compute",
        headers={"x-service-token": SERVICE_AUTH_TOKEN},
        json={"organization_id": "org-acme", "tasks": [{"id": "t3", "project_id": "p1", "status": "invalid", "priority": "high", "estimated_hours": 1, "created_at": now.isoformat()}]},
    )
    assert bad.status_code == 422


def test_streaming_csv_processor_and_benchmark(tmp_path: Path):
    csv_file = tmp_path / "export.csv"
    now = datetime.now(timezone.utc)
    lines = ["task_id,organization_id,project_id,status,priority,estimated_hours,created_at,due_date,completed_at,assignee_id"]
    for i in range(2500):
        status = "done" if i % 2 == 0 else "todo"
        due = (now - timedelta(days=1)).isoformat() if status == "todo" else ""
        comp = now.isoformat() if status == "done" else ""
        lines.append(f"t-{i},org-1,p-1,{status},medium,2.5,{(now - timedelta(hours=5)).isoformat()},{due},{comp},u-1")
    csv_file.write_text("\n".join(lines), encoding="utf-8")

    t0 = time.perf_counter()
    metrics, overdue = process_task_stream(stream_csv_records(csv_file), now=now)
    elapsed = time.perf_counter() - t0

    assert metrics.total_rows == 2500
    assert metrics.completed_tasks == 1250
    assert metrics.overdue_tasks == 1250
    assert elapsed < 2.0

    outputs = write_streaming_reports(metrics, overdue, tmp_path / "out")
    assert outputs["json"].exists()
    assert outputs["csv"].exists()


def test_streaming_invalid_csv_raises(tmp_path: Path):
    bad_csv = tmp_path / "bad.csv"
    bad_csv.write_text("task_id,organization_id,project_id,status,priority,estimated_hours,created_at\n,org-1,p-1,todo,low,1,2026-01-01T00:00:00Z", encoding="utf-8")
    try:
        process_task_stream(stream_csv_records(bad_csv), strict=True)
        assert False, "Expected ExportValidationError"
    except ExportValidationError:
        pass
