from __future__ import annotations

import csv
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterable, Iterator, List, Optional


class ExportValidationError(ValueError):
    """Raised when an exported task activity record is malformed."""


@dataclass
class TaskActivityRecord:
    task_id: str
    organization_id: str
    project_id: str
    status: str
    priority: str
    estimated_hours: float
    created_at: datetime
    due_date: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    assignee_id: Optional[str] = None


@dataclass
class StreamingMetrics:
    total_rows: int = 0
    invalid_rows: int = 0
    completed_tasks: int = 0
    blocked_tasks: int = 0
    overdue_tasks: int = 0
    total_estimated_hours: float = 0.0
    cycle_time_hours_sum: float = 0.0
    cycle_time_count: int = 0
    status_counts: Dict[str, int] = field(default_factory=dict)
    assignee_load: Dict[str, int] = field(default_factory=dict)

    @property
    def completion_rate_pct(self) -> float:
        valid = self.total_rows - self.invalid_rows
        return round((self.completed_tasks / valid) * 100, 1) if valid > 0 else 0.0

    @property
    def avg_cycle_time_hours(self) -> float:
        return round(self.cycle_time_hours_sum / self.cycle_time_count, 2) if self.cycle_time_count > 0 else 0.0

    @property
    def health_score(self) -> int:
        penalty = self.overdue_tasks * 10 + self.blocked_tasks * 8
        raw = self.completion_rate_pct * 0.6 + max(0.0, 100.0 - penalty) * 0.4
        return max(0, min(100, round(raw)))

    def to_dict(self) -> Dict[str, object]:
        return {
            "total_rows": self.total_rows,
            "invalid_rows": self.invalid_rows,
            "completed_tasks": self.completed_tasks,
            "blocked_tasks": self.blocked_tasks,
            "overdue_tasks": self.overdue_tasks,
            "total_estimated_hours": round(self.total_estimated_hours, 2),
            "completion_rate_pct": self.completion_rate_pct,
            "avg_cycle_time_hours": self.avg_cycle_time_hours,
            "health_score": self.health_score,
            "status_counts": self.status_counts,
            "assignee_load": self.assignee_load,
        }


def _parse_dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def stream_csv_records(csv_path: Path) -> Iterator[TaskActivityRecord]:
    """Yield TaskActivityRecord items line-by-line without loading the entire CSV into memory."""
    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            task_id = (row.get("task_id") or "").strip()
            org_id = (row.get("organization_id") or "").strip()
            project_id = (row.get("project_id") or "").strip()
            status = (row.get("status") or "todo").strip()
            if not task_id or not org_id or not project_id:
                raise ExportValidationError("Missing required task_id, organization_id, or project_id")
            created_at = _parse_dt(row.get("created_at"))
            if not created_at:
                raise ExportValidationError(f"Invalid created_at for task {task_id}")
            yield TaskActivityRecord(
                task_id=task_id,
                organization_id=org_id,
                project_id=project_id,
                status=status,
                priority=(row.get("priority") or "medium").strip(),
                estimated_hours=float(row.get("estimated_hours") or 0.0),
                created_at=created_at,
                due_date=_parse_dt(row.get("due_date")),
                completed_at=_parse_dt(row.get("completed_at")),
                assignee_id=(row.get("assignee_id") or "").strip() or None,
            )


def process_task_stream(
    records: Iterable[TaskActivityRecord],
    now: Optional[datetime] = None,
    strict: bool = False,
) -> tuple[StreamingMetrics, List[str]]:
    """Aggregate productivity metrics, overdue task IDs, and cycle times in O(1) memory per row."""
    reference_now = now or datetime.now(timezone.utc)
    metrics = StreamingMetrics()
    overdue_ids: List[str] = []

    for rec in records:
        metrics.total_rows += 1
        try:
            if rec.estimated_hours < 0:
                raise ExportValidationError("Negative estimated_hours")
            metrics.total_estimated_hours += rec.estimated_hours
            metrics.status_counts[rec.status] = metrics.status_counts.get(rec.status, 0) + 1

            if rec.assignee_id:
                metrics.assignee_load[rec.assignee_id] = metrics.assignee_load.get(rec.assignee_id, 0) + 1

            if rec.status == "done":
                metrics.completed_tasks += 1
                if rec.completed_at and rec.completed_at >= rec.created_at:
                    delta_hours = (rec.completed_at - rec.created_at).total_seconds() / 3600.0
                    metrics.cycle_time_hours_sum += delta_hours
                    metrics.cycle_time_count += 1
            else:
                if rec.status == "blocked":
                    metrics.blocked_tasks += 1
                if rec.due_date and rec.due_date < reference_now:
                    metrics.overdue_tasks += 1
                    overdue_ids.append(rec.task_id)
        except Exception:
            metrics.invalid_rows += 1
            if strict:
                raise

    return metrics, overdue_ids


def write_streaming_reports(metrics: StreamingMetrics, overdue_ids: List[str], out_dir: Path) -> dict[str, Path]:
    """Emit JSON summary and CSV overdue report."""
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / "productivity_summary.json"
    csv_path = out_dir / "overdue_tasks.csv"

    json_path.write_text(json.dumps(metrics.to_dict(), indent=2), encoding="utf-8")
    with csv_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["overdue_task_id"])
        for tid in overdue_ids:
            writer.writerow([tid])

    return {"json": json_path, "csv": csv_path}
