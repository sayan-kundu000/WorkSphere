from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from worksphere_analytics import TaskActivityRecord, process_task_stream

SERVICE_AUTH_TOKEN = os.getenv("SERVICE_AUTH_TOKEN", "dev_internal_service_token_worksphere")

app = FastAPI(
    title="WorkSphere FastAPI Analytics Service",
    version="1.0.0",
    description="Bounded Python analytics service for project health, cycle-time, workload, and overdue work.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def verify_service_token(x_service_token: Optional[str] = Header(default=None)) -> None:
    if not x_service_token or x_service_token != SERVICE_AUTH_TOKEN:
        raise HTTPException(status_code=401, detail="Invalid or missing internal service auth token")


class TaskPayload(BaseModel):
    id: str
    project_id: str
    status: str = Field(pattern="^(todo|in_progress|in_review|done|blocked)$")
    priority: str = Field(pattern="^(low|medium|high|urgent)$")
    estimated_hours: float = Field(ge=0)
    due_date: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    assignee_id: Optional[str] = None


class AnalyticsComputeRequest(BaseModel):
    organization_id: str
    tasks: List[TaskPayload]


class AnalyticsComputeResponse(BaseModel):
    organization_id: str
    total_tasks: int
    completed_tasks: int
    blocked_tasks: int
    overdue_tasks: int
    completion_rate_pct: float
    avg_cycle_time_hours: float
    health_score: int
    status_breakdown: Dict[str, int]
    overdue_task_ids: List[str]


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "service": "worksphere-analytics"}


@app.get("/ready")
def ready() -> Dict[str, str]:
    return {"status": "ready", "service": "worksphere-analytics"}


@app.post(
    "/api/v1/analytics/compute",
    response_model=AnalyticsComputeResponse,
    dependencies=[Depends(verify_service_token)],
)
def compute_analytics(payload: AnalyticsComputeRequest) -> AnalyticsComputeResponse:
    records = (
        TaskActivityRecord(
            task_id=t.id,
            organization_id=payload.organization_id,
            project_id=t.project_id,
            status=t.status,
            priority=t.priority,
            estimated_hours=t.estimated_hours,
            created_at=t.created_at if t.created_at.tzinfo else t.created_at.replace(tzinfo=timezone.utc),
            due_date=t.due_date,
            completed_at=t.completed_at,
            assignee_id=t.assignee_id,
        )
        for t in payload.tasks
    )
    metrics, overdue_ids = process_task_stream(records)
    return AnalyticsComputeResponse(
        organization_id=payload.organization_id,
        total_tasks=metrics.total_rows,
        completed_tasks=metrics.completed_tasks,
        blocked_tasks=metrics.blocked_tasks,
        overdue_tasks=metrics.overdue_tasks,
        completion_rate_pct=metrics.completion_rate_pct,
        avg_cycle_time_hours=metrics.avg_cycle_time_hours,
        health_score=metrics.health_score,
        status_breakdown={
            "todo": metrics.status_counts.get("todo", 0),
            "in_progress": metrics.status_counts.get("in_progress", 0),
            "in_review": metrics.status_counts.get("in_review", 0),
            "done": metrics.status_counts.get("done", 0),
            "blocked": metrics.status_counts.get("blocked", 0),
        },
        overdue_task_ids=overdue_ids,
    )
