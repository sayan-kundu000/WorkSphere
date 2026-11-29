from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from worksphere_analytics import process_task_stream, stream_csv_records, write_streaming_reports


def main() -> None:
    examples_dir = Path(__file__).resolve().parent
    sample_csv = examples_dir / "sample_tasks.csv"
    out_dir = examples_dir / "output"

    metrics, overdue = process_task_stream(stream_csv_records(sample_csv))
    reports = write_streaming_reports(metrics, overdue, out_dir)
    print("Sample summary:", metrics.to_dict())
    print("Generated reports:", {k: str(v) for k, v in reports.items()})

    # 25,000-row streaming benchmark
    bench_csv = out_dir / "benchmark_25k.csv"
    now = datetime.now(timezone.utc)
    with bench_csv.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["task_id", "organization_id", "project_id", "status", "priority", "estimated_hours", "created_at", "due_date", "completed_at", "assignee_id"])
        created = (now - timedelta(hours=8)).isoformat()
        due_past = (now - timedelta(days=2)).isoformat()
        comp_now = now.isoformat()
        for i in range(25000):
            status = "done" if i % 3 == 0 else "in_progress"
            writer.writerow([f"b-{i}", "org-acme", "proj-bench", status, "medium", "2.0", created, due_past if status != "done" else "", comp_now if status == "done" else "", f"u-{i % 10}"])

    t0 = time.perf_counter()
    b_metrics, b_overdue = process_task_stream(stream_csv_records(bench_csv), now=now)
    elapsed = time.perf_counter() - t0
    print(f"Benchmark 25,000 rows processed in {elapsed:.3f}s -> completion={b_metrics.completion_rate_pct}%, overdue={len(b_overdue)}")


if __name__ == "__main__":
    main()
