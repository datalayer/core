# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""
The status of the platform's services, as the web application's
``/admin/services`` page reads it.

Each service is asked its status route with the caller's own token (the
routes are reserved to platform administrators); a service with no status
route is asked its ping. Redis answers no HTTP: IAM reports it.
"""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

import requests


@dataclass(frozen=True)
class ServiceStatusTarget:
    """A service, the route it is asked at, and whose URL that route is under."""

    id: str
    label: str
    endpoint: str
    #: The attribute of ``DatalayerURLs`` the endpoint is asked at.
    url_attribute: str


#: The services, in the order the ``/admin/services`` page shows them.
SERVICE_STATUS_TARGETS: tuple[ServiceStatusTarget, ...] = (
    ServiceStatusTarget("iam", "IAM", "/api/iam/v1/status", "iam_url"),
    ServiceStatusTarget(
        "runtimes", "Runtimes", "/api/runtimes/v1/status", "runtimes_url"
    ),
    ServiceStatusTarget("spacer", "Spacer", "/api/spacer/v1/status", "spacer_url"),
    ServiceStatusTarget("library", "Library", "/api/library/v1/status", "library_url"),
    ServiceStatusTarget(
        "contents", "Contents", "/api/contents/v1/status", "contents_url"
    ),
    ServiceStatusTarget(
        "aiAgents", "AI Agents", "/api/ai-agents/v1/ping", "ai_agents_url"
    ),
    ServiceStatusTarget(
        "aiInference", "AI Inference", "/api/ai-inference/v1/ping", "ai_inference_url"
    ),
    ServiceStatusTarget(
        "scheduler", "Scheduler", "/api/scheduler/v1/status", "scheduler_url"
    ),
    ServiceStatusTarget("growth", "Growth", "/api/growth/v1/ping", "growth_url"),
    ServiceStatusTarget("manager", "Manager", "/api/manager/v1/status", "manager_url"),
    ServiceStatusTarget("redis", "Redis", "/api/iam/v1/redis/status", "iam_url"),
    ServiceStatusTarget("otel", "OTEL", "/api/otel/v1/ping", "otel_url"),
)

#: How long one service is given to answer, in seconds.
SERVICE_STATUS_TIMEOUT = 15


def service_payload_healthy(service_id: str, payload: Any) -> bool:
    """
    Whether a service's answer says it is healthy.

    An answer is healthy unless it says ``success: false``; the Runtimes
    service is down only when its ``status.status`` names a failure (its
    optional registries may be empty).
    """
    if not isinstance(payload, dict):
        return True
    if service_id != "runtimes":
        return payload.get("success") is not False
    status = payload.get("status")
    status_value = status.get("status") if isinstance(status, dict) else None
    return str(status_value or "").strip().lower() not in {
        "error",
        "failed",
        "down",
        "unhealthy",
    }


def service_version(payload: Any) -> Optional[str]:
    """The version a service said: at the top of its answer, or under ``data``."""
    if not isinstance(payload, dict):
        return None
    version = payload.get("version")
    if version in (None, "") and isinstance(payload.get("data"), dict):
        version = payload["data"].get("version")
    return None if version in (None, "") else str(version)


def _error_message(error: Exception) -> str:
    """What a failed request says, the service's own message when it gave one."""
    cause = error.__cause__ if error.__cause__ is not None else error
    response = getattr(cause, "response", None)
    if response is not None:
        detail = None
        try:
            body = response.json()
            if isinstance(body, dict):
                detail = body.get("message") or body.get("detail")
        except ValueError:
            detail = None
        reason = f"HTTP {response.status_code}"
        return f"{reason}: {detail}" if detail else reason
    if isinstance(cause, requests.exceptions.Timeout):
        return f"No answer within {SERVICE_STATUS_TIMEOUT}s"
    if isinstance(cause, requests.exceptions.ConnectionError):
        return "Connection failed"
    return str(error) or type(error).__name__


class ServicesMixin:
    """The status of the platform's services."""

    def _check_service(self, target: ServiceStatusTarget) -> dict[str, Any]:
        base = str(getattr(self.urls, target.url_attribute, "") or "").rstrip("/")  # type: ignore[attr-defined]
        url = f"{base}{target.endpoint}" if base else ""
        row: dict[str, Any] = {
            "id": target.id,
            "service": target.label,
            "ok": False,
            "status": "Down",
            "version": None,
            "duration_ms": None,
            "url": url,
            "error": None,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }
        if not url:
            row["error"] = f"{target.label} URL is not configured"
            return row
        started = time.monotonic()
        try:
            response = self._fetch(url, timeout=SERVICE_STATUS_TIMEOUT)  # type: ignore[attr-defined]
            payload = response.json()
        except Exception as error:
            row["duration_ms"] = round((time.monotonic() - started) * 1000)
            row["error"] = _error_message(error)
            return row
        row["duration_ms"] = round((time.monotonic() - started) * 1000)
        ok = service_payload_healthy(target.id, payload)
        row["ok"] = ok
        row["status"] = "Operational" if ok else "Down"
        row["version"] = service_version(payload)
        if not ok and isinstance(payload, dict):
            row["error"] = payload.get("message")
        return row

    def get_services_status(self) -> list[dict[str, Any]]:
        """
        Ask every platform service its status, all at once.

        The status routes are reserved to platform administrators: another
        caller sees every one of them refused.

        Returns
        -------
        list[dict[str, Any]]
            One row per service, in the order of ``SERVICE_STATUS_TARGETS``:
            ``id``, ``service``, ``ok``, ``status`` (Operational or Down),
            ``version``, ``duration_ms``, ``url``, ``error`` and ``checked_at``.
        """
        with ThreadPoolExecutor(max_workers=len(SERVICE_STATUS_TARGETS)) as pool:
            return list(pool.map(self._check_service, SERVICE_STATUS_TARGETS))
