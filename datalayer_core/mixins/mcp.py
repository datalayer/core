# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""
Typed transport methods for the Jupyter MCP Server.

Also IAM's connected agents and the observability of a run.

The gateway's REST routes live under ``/api/mcp/v1`` on the host of the MCP
resource; the configured URL is the resource itself and ends in ``/mcp``, so
that segment is taken off first. Observability is read from the OTEL service
with the caller's own token — the gateway adds no telemetry route.
"""

from __future__ import annotations

from typing import Any, Mapping
from urllib.parse import urlencode

from datalayer_core.models.mcp import (
    ConnectedAgent,
    McpActivity,
    McpAlert,
    McpAlertList,
    McpAuditEventList,
    McpBinding,
    McpBindingList,
    McpEffectivePolicy,
    McpForwarding,
    McpJobSchedule,
    McpTask,
    McpTaskList,
)

#: The ``service.name`` the gateway exports under.
# The name the gateway registers under (`instrument(app, "jupyter-mcp-server")`),
# as `MCP_GATEWAY_SERVICE_NAME` in `src/api/mcp/observability.ts` has it. This
# copy had kept a `datalayer-` prefix, so a per-agent reading asked for the
# spans of a service that never exported one and always read nothing.
MCP_GATEWAY_SERVICE_NAME = "jupyter-mcp-server"


def mcp_gateway_origin(mcp_server_url: str) -> str:
    """The host of the gateway without the ``/mcp`` resource path."""
    trimmed = mcp_server_url.rstrip("/")
    return trimmed[: -len("/mcp")] if trimmed.endswith("/mcp") else trimmed


def _query(parameters: Mapping[str, Any]) -> str:
    present = {
        key: value
        for key, value in parameters.items()
        if value is not None and value != ""
    }
    return f"?{urlencode(present)}" if present else ""


class McpMixin:
    """Authenticated transport for the gateway, IAM's grants and the OTEL service."""

    def _mcp_url(self, path: str = "", **parameters: Any) -> str:
        origin = mcp_gateway_origin(self.urls.datalayer_mcp_server_url)  # type: ignore[attr-defined]
        return f"{origin}/api/mcp/v1{path}{_query(parameters)}"

    def _server_url(self, path: str = "", **parameters: Any) -> str:
        """One of Agent Server's routes on ai-agents: what the gateway wrote is read there."""
        origin = self.urls.ai_agents_url.rstrip("/")  # type: ignore[attr-defined]
        return f"{origin}/api/ai-agents/v1/server{path}{_query(parameters)}"

    def _mcp_service_url(self, path: str) -> str:
        origin = mcp_gateway_origin(self.urls.datalayer_mcp_server_url)  # type: ignore[attr-defined]
        return f"{origin}/api/mcp{path}"

    def _iam_url(self, path: str = "") -> str:
        return f"{self.urls.iam_url}/api/iam/v1{path}"  # type: ignore[attr-defined]

    # Gateway ----------------------------------------------------------------

    def get_mcp_gateway_version(self) -> dict[str, Any]:
        """The gateway's version and the resource it serves; no token needed."""
        response = self._fetch(self._mcp_service_url("/version"), method="GET")  # type: ignore[attr-defined]
        return dict(response.json())

    def list_mcp_tasks(
        self,
        *,
        notebook: str | None = None,
        sandbox: str | None = None,
        agent: str | None = None,
        status: str | None = None,
        org: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> McpTaskList:
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url(
                "/tasks",
                notebook=notebook,
                sandbox=sandbox,
                agent=agent,
                status=status,
                org=org,
                cursor=cursor,
                limit=limit,
            ),
            method="GET",
        )
        return McpTaskList.model_validate(response.json())

    def get_mcp_task(self, task_uid: str) -> McpTask:
        response = self._fetch(self._mcp_url(f"/tasks/{task_uid}"), method="GET")  # type: ignore[attr-defined]
        return McpTask.model_validate(response.json())

    def cancel_mcp_task(self, task_uid: str) -> McpTask:
        """Stop a task; idempotent, a finished task is answered as it is."""
        response = self._fetch(self._mcp_url(f"/tasks/{task_uid}"), method="DELETE")  # type: ignore[attr-defined]
        return McpTask.model_validate(response.json())

    def answer_mcp_task(
        self, task_uid: str, input: Mapping[str, Any], *, idempotency_key: str
    ) -> McpTask:
        """Answer a task that is ``input_required``; the input is the tool's own."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url(f"/tasks/{task_uid}/input"),
            method="POST",
            json={"input": dict(input)},
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
                "Idempotency-Key": idempotency_key,
            },
        )
        return McpTask.model_validate(response.json())

    def list_mcp_bindings(
        self,
        *,
        kind: str | None = None,
        state: str | None = None,
        agent: str | None = None,
        org: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> McpBindingList:
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url(
                "/bindings",
                kind=kind,
                state=state,
                agent=agent,
                org=org,
                cursor=cursor,
                limit=limit,
            ),
            method="GET",
        )
        return McpBindingList.model_validate(response.json())

    def terminate_mcp_binding(self, binding_uid: str) -> McpBinding:
        """Release a handle; a sandbox binding's runtime is terminated with it."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url(f"/bindings/{binding_uid}"), method="DELETE"
        )
        return McpBinding.model_validate(response.json())

    def get_mcp_activity(
        self, *, org: str | None = None, team: str | None = None
    ) -> McpActivity:
        """What is going on for the caller, or for an organization they own (Agent Server)."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._server_url("/activity", org=org, team=team), method="GET"
        )
        return McpActivity.model_validate(response.json())

    def list_mcp_audit_events(
        self,
        *,
        org: str | None = None,
        team: str | None = None,
        agent: str | None = None,
        user: str | None = None,
        tool: str | None = None,
        method: str | None = None,
        decision: str | None = None,
        outcome: str | None = None,
        since: str | None = None,
        until: str | None = None,
        task_id: str | None = None,
        trace_id: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> McpAuditEventList:
        response = self._fetch(  # type: ignore[attr-defined]
            self._server_url(
                "/audit",
                org=org,
                team=team,
                agent=agent,
                user=user,
                tool=tool,
                method=method,
                decision=decision,
                outcome=outcome,
                since=since,
                until=until,
                task=task_id,
                trace_id=trace_id,
                cursor=cursor,
                limit=limit,
            ),
            method="GET",
        )
        return McpAuditEventList.model_validate(response.json())

    def export_mcp_audit_events(
        self,
        *,
        format: str = "jsonl",
        org: str | None = None,
        team: str | None = None,
        agent: str | None = None,
        user: str | None = None,
        tool: str | None = None,
        decision: str | None = None,
        outcome: str | None = None,
        since: str | None = None,
        until: str | None = None,
    ) -> str:
        """The rows the filters select, whole, as one JSONL or CSV document."""
        accept = "text/csv" if format == "csv" else "application/x-ndjson"
        response = self._fetch(  # type: ignore[attr-defined]
            self._server_url(
                "/audit",
                org=org,
                team=team,
                agent=agent,
                user=user,
                tool=tool,
                decision=decision,
                outcome=outcome,
                since=since,
                until=until,
                export=format,
            ),
            method="GET",
            headers={"Accept": accept},
        )
        return str(response.text)

    def get_mcp_effective_policy(
        self,
        *,
        agent: str | None = None,
        org: str | None = None,
        team: str | None = None,
    ) -> McpEffectivePolicy:
        """What this token may do, rule by rule: Agent Server's report (`/server/policy`)."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._server_url("/policy", agent=agent, org=org, team=team), method="GET"
        )
        return McpEffectivePolicy.model_validate(response.json())

    def list_mcp_alerts(
        self,
        *,
        org: str | None = None,
        team: str | None = None,
        unacknowledged: bool = False,
    ) -> McpAlertList:
        """The alert rules that fired, for an organization's owners and auditors."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._server_url(
                "/alerts",
                org=org,
                scope=team,
                unacknowledged="true" if unacknowledged else None,
            ),
            method="GET",
        )
        return McpAlertList.model_validate(response.json())

    def acknowledge_mcp_alert(self, alert_uid: str) -> McpAlert:
        """Mark one alert as seen. Idempotent; the first acknowledgement stands."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._server_url(f"/alerts/{alert_uid}/acknowledge"), method="POST"
        )
        return McpAlert.model_validate(response.json())

    def get_mcp_audit_forwarding(self, *, org: str | None = None) -> McpForwarding:
        """Whether the audit is reaching the organization's own system of record."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url("/audit/forwarding", org=org), method="GET"
        )
        return McpForwarding.model_validate(response.json())

    def get_mcp_job_schedule(self) -> McpJobSchedule:
        """
        The periodic work of the replica that answers, and what it has done.

        Platform administrators only. Whichever replica the load balancer
        picks is the one that reports — the counts are that replica's, and
        `skipped` being high on it is the scheduler working rather than a
        problem.
        """
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url("/operations/jobs"), method="GET"
        )
        return McpJobSchedule.model_validate(response.json())

    # Connected agents (IAM) -------------------------------------------------

    def list_connected_agents(self) -> list[ConnectedAgent]:
        """The agents the caller connected: IAM's grants, one per client."""
        response = self._fetch(self._iam_url("/oauth/connected-agents"), method="GET")  # type: ignore[attr-defined]
        payload = response.json()
        return [
            ConnectedAgent.model_validate(agent)
            for agent in (
                payload.get("agents", []) if isinstance(payload, dict) else []
            )
        ]

    def disconnect_agent(self, grant_uid: str) -> dict[str, Any]:
        """Revoke one grant; the refresh token stops working at once."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/oauth/connected-agents/{grant_uid}"), method="DELETE"
        )
        return dict(response.json())

    # Policy layers (IAM) ----------------------------------------------------

    def get_mcp_policy_layer(
        self, scope: str, subject_uid: str
    ) -> dict[str, Any] | None:
        """
        One layer's rules, or ``None`` where nobody has written it.

        Distinct from :meth:`get_mcp_effective_policy`, which is every layer
        intersected with the layer that decided each rule. That one answers
        "what may my agent do"; this one answers "what does *this* layer
        narrow", which is the only thing that can be written back.

        ``None`` rather than an empty answer: "narrows nothing" and "does not
        exist" are the same in effect and different to edit.
        """
        try:
            response = self._fetch(  # type: ignore[attr-defined]
                self._iam_url(f"/mcp-policies/{scope}/{subject_uid}"), method="GET"
            )
        except Exception as error:  # noqa: BLE001 - a missing layer is an answer
            if "404" in str(error) or "not found" in str(error).lower():
                return None
            raise
        return dict(response.json())

    def set_mcp_policy_layer(
        self,
        scope: str,
        subject_uid: str,
        rules: dict[str, Any],
        *,
        expected_version: int | None = None,
    ) -> dict[str, Any]:
        """
        Replace one layer's rules.

        Replace, not merge: a policy is read whole and small, and merging
        would leave no way to express *removing* a rule — clearing a denylist
        would find it still there.

        ``expected_version`` is the version that was read. Passing it makes a
        write that would overwrite somebody else's fail instead of winning
        silently.
        """
        suffix = f"/mcp-policies/{scope}/{subject_uid}"
        if expected_version is not None:
            suffix = f"{suffix}?expected_version={expected_version}"
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(suffix), method="PUT", json=rules
        )
        return dict(response.json())

    def delete_mcp_policy_layer(self, scope: str, subject_uid: str) -> dict[str, Any]:
        """Remove one layer, so it narrows nothing again."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/mcp-policies/{scope}/{subject_uid}"), method="DELETE"
        )
        return dict(response.json()) if response.content else {}

    # Alert rules (IAM) and trying one (gateway) -----------------------------

    def list_mcp_alert_rules(self, org_uid: str) -> list[dict[str, Any]]:
        """One organization's rules, disabled ones included."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/mcp-alert-rules/{org_uid}"), method="GET"
        )
        payload = response.json()
        return [dict(rule) for rule in (payload.get("rules") or [])]

    def create_mcp_alert_rule(
        self, org_uid: str, rule: dict[str, Any]
    ) -> dict[str, Any]:
        """Write a rule. Refused when the evaluator could not evaluate it."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/mcp-alert-rules/{org_uid}"), method="POST", json=rule
        )
        return dict((response.json() or {}).get("rule") or {})

    def delete_mcp_alert_rule(self, org_uid: str, uid: str) -> dict[str, Any]:
        """Remove one rule. What it watched is unwatched from the next tick."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/mcp-alert-rules/{org_uid}/{uid}"), method="DELETE"
        )
        return dict(response.json()) if response.content else {}

    def test_mcp_alert_rule(self, rule: dict[str, Any]) -> dict[str, Any]:
        """What a rule would see now. Records nothing, tells nobody.

        Asked of the **gateway** rather than IAM: IAM holds the rule and has
        nothing to read it with.
        """
        response = self._fetch(  # type: ignore[attr-defined]
            self._mcp_url("/alerts/test"), method="POST", json=rule
        )
        return dict(response.json())

    # Where alerts go (IAM) --------------------------------------------------

    def get_mcp_alert_destinations(self, org_uid: str) -> dict[str, Any]:
        """Where an organization's fired alerts go, besides the app."""
        try:
            response = self._fetch(  # type: ignore[attr-defined]
                self._iam_url(f"/mcp-audit-settings/{org_uid}"), method="GET"
            )
        except Exception as error:  # noqa: BLE001 - having decided nothing is an answer
            if "404" in str(error) or "not found" in str(error).lower():
                return {}
            raise
        return dict((response.json() or {}).get("settings") or {})

    def set_mcp_alert_destinations(
        self,
        org_uid: str,
        *,
        webhook: str | None = None,
        slack: str | None = None,
        emails: str | None = None,
    ) -> dict[str, Any]:
        """
        Change some of them. Only what is passed is sent.

        IAM merges this document, and retention and SIEM forwarding live on
        it too — set by other people, on another surface. Sending the whole
        shape would clear them.
        """
        body: dict[str, Any] = {}
        if webhook is not None:
            body["alert_webhook_url"] = webhook
        if slack is not None:
            body["alert_slack_webhook_url"] = slack
        if emails is not None:
            body["alert_emails"] = emails
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/mcp-audit-settings/{org_uid}"), method="PUT", json=body
        )
        return dict((response.json() or {}).get("settings") or {})

    # Service agents (IAM) ---------------------------------------------------

    def list_service_agents(self, org_uid: str) -> list[dict[str, Any]]:
        """
        One organization's service agents, revoked ones included.

        Revoked ones included because hiding them makes a revoked agent
        invisible to whoever is deciding whether it is still needed, while
        its audit rows still name it.
        """
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/organizations/{org_uid}/mcp-service-agents"), method="GET"
        )
        payload = response.json()
        agents = payload.get("agents", []) if isinstance(payload, dict) else []
        return [dict(agent) for agent in agents]

    def create_service_agent(
        self,
        org_uid: str,
        *,
        name: str,
        scopes: str | list[str],
        description: str = "",
        team_uid: str = "",
    ) -> dict[str, Any]:
        """
        Create a service agent; the key is in this answer and no other.

        IAM stores a hash of it, so nothing can return it later: a caller
        that drops it rotates rather than recovers.
        """
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/organizations/{org_uid}/mcp-service-agents"),
            method="POST",
            json={
                "name": name,
                "scopes": scopes,
                "description": description,
                "team_uid": team_uid,
            },
        )
        payload = response.json()
        return dict(payload.get("agent") or {})

    def rotate_service_agent_key(self, org_uid: str, agent_uid: str) -> dict[str, Any]:
        """Give the agent a new key. The old one stops working at once."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(
                f"/organizations/{org_uid}/mcp-service-agents/{agent_uid}/rotate"
            ),
            method="POST",
        )
        payload = response.json()
        return dict(payload.get("agent") or {})

    def revoke_service_agent(self, org_uid: str, agent_uid: str) -> dict[str, Any]:
        """Stop the agent, keeping it readable for its audit."""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(
                f"/organizations/{org_uid}/mcp-service-agents/{agent_uid}/revoke"
            ),
            method="POST",
        )
        payload = response.json()
        return dict(payload.get("agent") or {})

    # Service principals (IAM, LOOP I-02) --------------------------------

    def list_service_principals(
        self, *, app_uid: str = "", org_uid: str = ""
    ) -> list[dict[str, Any]]:
        """
        The caller's service principals, revoked ones included.

        A deployed LOOP application acts in its own name: ai-agents makes its
        principal at the first deploy. An organization's are listed for its
        owners, with ``org_uid``.
        """
        params = {
            k: v for k, v in {"app_uid": app_uid, "org_uid": org_uid}.items() if v
        }
        query = "&".join(f"{k}={v}" for k, v in params.items())
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url("/service-principals" + (f"?{query}" if query else "")),
            method="GET",
        )
        payload = response.json()
        principals = payload.get("principals", []) if isinstance(payload, dict) else []
        return [dict(principal) for principal in principals]

    def rotate_service_principal_key(
        self, uid: str, *, org_uid: str = ""
    ) -> dict[str, Any]:
        """Give the principal a new key — answered once. The old one stops at once."""
        suffix = f"?org_uid={org_uid}" if org_uid else ""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/service-principals/{uid}/rotate{suffix}"), method="POST"
        )
        return dict((response.json() or {}).get("principal") or {})

    def revoke_service_principal(
        self, uid: str, *, org_uid: str = ""
    ) -> dict[str, Any]:
        """Stop the principal, keeping it readable for its audit."""
        suffix = f"?org_uid={org_uid}" if org_uid else ""
        response = self._fetch(  # type: ignore[attr-defined]
            self._iam_url(f"/service-principals/{uid}/revoke{suffix}"), method="POST"
        )
        return dict((response.json() or {}).get("principal") or {})

    # Observability (OTEL) ---------------------------------------------------

    def _otel_client(self) -> Any:
        from datalayer_core.otel.client import OtelClient

        return OtelClient(
            base_url=self.urls.otel_url,  # type: ignore[attr-defined]
            token=self._get_api_key(),  # type: ignore[attr-defined]
        )

    def get_mcp_run_trace(self, task_uid: str) -> dict[str, Any]:
        """
        The spans of a run: ``{task_uid, trace_id, spans}``.

        A task without a trace id yet has no spans, not an error.
        """
        task = self.get_mcp_task(task_uid)
        if not task.trace_id:
            return {"task_uid": task_uid, "trace_id": "", "spans": []}
        trace = self._otel_client().get_trace(task.trace_id)
        spans = trace.get("data", trace) if isinstance(trace, dict) else trace
        return {
            "task_uid": task_uid,
            "trace_id": task.trace_id,
            "spans": list(spans or []),
        }

    def get_mcp_run_logs(
        self, task_uid: str, *, limit: int = 200, severity: str | None = None
    ) -> dict[str, Any]:
        """The log lines of a run, gateway and worker alike, by its trace."""
        task = self.get_mcp_task(task_uid)
        if not task.trace_id:
            return {"task_uid": task_uid, "trace_id": "", "records": []}
        page = self._otel_client().query_logs(
            trace_id=task.trace_id, limit=limit, severity=severity
        )
        records = page.get("data", page) if isinstance(page, dict) else page
        return {
            "task_uid": task_uid,
            "trace_id": task.trace_id,
            "records": list(records or []),
        }

    def get_mcp_metrics(
        self,
        *,
        agent: str | None = None,
        org: str | None = None,
        since: str | None = None,
        limit: int = 500,
    ) -> dict[str, Any]:
        """
        The four SLIs, and which catalog metrics are reporting.

        Everyone's reading comes from the OTEL service's service levels
        dashboard, which summarises the metrics as they were exported. Metrics
        carry no agent or organization label by design, so a reading for one
        agent or organization is computed from the ``mcp.request`` spans, which
        carry ``client.id`` and ``org.uid``. ``since`` is an ISO 8601 instant
        or a span back from now (``1h``).
        """
        from datalayer_core.mcp import (
            METRIC_CATALOG,
            SERVICE_LEVELS_DASHBOARD,
            nanoseconds,
            since_instant,
            summarize_request_spans,
            summarize_service_levels,
        )

        otel = self._otel_client()
        instant = since_instant(since)
        spans: list[dict[str, Any]] = []
        if agent or org:
            page = otel.list_traces(service_name=MCP_GATEWAY_SERVICE_NAME, limit=limit)
            spans = list(page.get("data", []) if isinstance(page, dict) else page)
            slis = summarize_request_spans(
                spans,
                agent=agent,
                org=org,
                since=instant.isoformat() if instant else None,
            )
        else:
            slis = summarize_service_levels(
                otel.dashboard_data(
                    SERVICE_LEVELS_DASHBOARD,
                    start=nanoseconds(instant) if instant else None,
                )
            )
        names = otel.metric_names()
        rows = names.get("data", []) if isinstance(names, dict) else names
        reported = {str(row.get("metric_name")) for row in rows or []}
        return {
            "filters": {"agent": agent, "org": org, "since": since},
            "reporting": [name for name in METRIC_CATALOG if name in reported],
            "spans": spans,
            "slis": slis,
        }
