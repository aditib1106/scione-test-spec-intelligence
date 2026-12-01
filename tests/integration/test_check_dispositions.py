"""Negotiated agreements are separate, versioned records for a single frozen finding."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Barrier
from unicodedata import normalize
from uuid import uuid4

import pymupdf
import pytest
from fastapi import HTTPException
from test_authenticated_inference import PASSWORD
from test_authenticated_inference import authenticated_api as authenticated_api
from test_library_api import _machine_snapshot, _seed
from test_library_api import client as client

from scione.api.contracts import CheckDisposition
from scione.auth.passwords import hash_password
from scione.library.check_dispositions import CheckDispositions, actionable_check
from scione.library.store import LibraryConflict, LibraryStore


def _setup(client):
    http, root = client
    source, _run = _seed(root)
    path = f"/api/comparisons/{source.document_id}"
    report = http.get(path).json()
    req, check = next(
        (r, c)
        for r in report["requirements"]
        for c in r["comparison"]["checks"]
        if c["status"] in {"gap", "unknown"}
    )
    query = {
        "comparison_id": report["comparison_id"],
        "input_fingerprint": report["report_input_fingerprint"],
        "requirement_id": req["requirement_id"],
        "check_id": check["id"],
    }
    return http, root, path, report, query, check


def _write(query, **kwargs):
    return {
        **query,
        "client_request_id": str(uuid4()),
        "expected_version": 0,
        "disposition": "customer_waived",
        "note": "Customer agreed to waive <site A> for this order.",
        **kwargs,
    }


@pytest.mark.parametrize(
    "disposition, pdf_label",
    [
        ("customer_waived", "Customer waived this requirement"),
        ("clarified", "Resolved by clarification"),
        ("agreed_gap", "Agreed gap"),
    ],
)
def test_manual_agreement_idempotent_history_frozen_exports_and_reopen(
    client, disposition, pdf_label
):
    http, _root, path, report, query, check = _setup(client)
    route = path + "/check-dispositions"
    body = _write(query, disposition=disposition)
    earlier = http.get(f"/api/comparison-snapshots/{report['export_snapshot_id']}/json").json()
    assert "check_dispositions" not in earlier
    assert http.get(route, params=query).json()["events"] == []
    result = http.post(route, json=body)
    assert result.status_code == 200, result.text
    data = result.json()
    assert len(data["events"]) == 1
    event = data["events"][0]
    assert event["version"] == 1 and event["machine_status"] == check["status"]
    assert event["actor_label"] == "Local reviewer"
    assert datetime.fromisoformat(event["created_at"]).tzinfo is not None
    current = data["comparison"]
    assert current["comparison_id"] == report["comparison_id"]
    assert current["requirements"] == report["requirements"]
    assert current["summary"] == report["summary"]
    assert current["check_dispositions"] == {query["requirement_id"]: {query["check_id"]: event}}
    assert current["export_snapshot_id"] != report["export_snapshot_id"]
    assert http.post(route, json=body).json() == data
    assert http.post(route, json={**body, "note": "New detail."}).status_code == 409
    assert http.post(route, json=_write(query)).status_code == 409
    snapshot = f"/api/comparison-snapshots/{current['export_snapshot_id']}"
    frozen = http.get(snapshot + "/json").json()
    assert frozen["check_dispositions"] == current["check_dispositions"]
    pdf = http.get(snapshot + "/pdf")
    assert pdf.status_code == 200
    with pymupdf.open(stream=pdf.content, filetype="pdf") as doc:
        text = normalize("NFKC", " ".join(p.get_text() for p in doc))
    assert pdf_label in text and "<site A>" in text
    open_body = _write(query, expected_version=1, disposition="reopened", note="Customer reverted.")
    reopened = http.post(route, json=open_body).json()
    assert len(reopened["events"]) == 2
    most_recent = reopened["comparison"]["check_dispositions"][query["requirement_id"]][
        query["check_id"]
    ]
    assert most_recent["disposition"] == "reopened" and most_recent["version"] == 2
    assert reopened["comparison"]["requirements"] == report["requirements"]
    assert http.get(route, params=query).json()["events"] == reopened["events"]
    assert http.post(route, json=body).json()["events"] == reopened["events"]
    assert (
        http.post(route, json=_write(query, disposition="reopened", expected_version=2)).status_code
        == 409
    )
    assert http.get(snapshot + "/json").json() == frozen
    assert http.get(snapshot + "/pdf").content == pdf.content
    assert (
        http.get(f"/api/comparison-snapshots/{report['export_snapshot_id']}/json").json() == earlier
    )
    assert http.get(
        f"/api/comparison-snapshots/{report['comparison_id']}/json"
    ).json() == _machine_snapshot(report)


def test_maximum_agreement_note_can_be_exported_without_losing_the_last_words(client):
    http, _root, path, _report, query, _check = _setup(client)
    note = ("<customer wording> & " * 100)[:1976] + " Customer final decision"
    assert len(note) == 2000
    reply = http.post(path + "/check-dispositions", json=_write(query, note=note))
    assert reply.status_code == 200, reply.text
    frozen = reply.json()["comparison"]["export_snapshot_id"]
    result = http.get(f"/api/comparison-snapshots/{frozen}/pdf")
    assert result.status_code == 200, result.text if result.status_code != 200 else ""
    with pymupdf.open(stream=result.content, filetype="pdf") as doc:
        text = " ".join(normalize("NFKC", p.get_text()) for p in doc)
    assert "Customer final decision" in " ".join(text.split())
    assert (
        http.get(f"/api/comparison-snapshots/{frozen}/json").json()["check_dispositions"][
            query["requirement_id"]
        ][query["check_id"]]["note"]
        == note
    )


def test_invalid_scope_never_closes_check_or_carries_a_decision_across_recomparison(client):
    http, _root, path, report, query, _check = _setup(client)
    route = path + "/check-dispositions"
    for override, expected in [
        ({"note": "   "}, 422),
        ({"note": "x" * 2001}, 422),
        ({"actor": "spoof"}, 422),
        ({"requirement_id": "absent"}, 400),
        ({"check_id": "absent"}, 400),
        ({"expected_version": -1}, 422),
        ({"input_fingerprint": "old"}, 409),
        ({"disposition": "reopened"}, 409),
    ]:
        assert http.post(route, json=_write(query, **override)).status_code == expected
    assert http.post(route, json=_write(query, disposition="agreed_gap")).status_code == 200
    changed_lab = http.get("/api/lab").json()
    changed_lab["description"] = "A newly documented laboratory profile"
    assert http.put("/api/lab", json=changed_lab).status_code == 200
    changed = http.get(path).json()
    assert changed["comparison_id"] != report["comparison_id"]
    assert "check_dispositions" not in changed
    assert http.get(route, params=query).status_code == 409
    assert http.post(route, json=_write(query, expected_version=1)).status_code == 409


@pytest.mark.parametrize("ids", [[], ["x", "x"], [None], ["x"]])
def test_ambiguous_legacy_supported_and_excluded_checks_are_read_only(ids):
    row = {
        "requirement_id": "r",
        "comparison": {
            "status": "needs_information",
            "checks": [
                {"id": i, "status": "supported" if len(ids) == 1 else "unknown"} for i in ids
            ],
        },
    }
    assessment = {"requirements": [row]}
    with pytest.raises(HTTPException):
        actionable_check(assessment, "r", "x")
    row["comparison"].update(status="excluded", checks=[{"id": "x", "status": "gap"}])
    with pytest.raises(HTTPException):
        actionable_check(assessment, "r", "x")


def test_one_writer_wins_retries_return_once_and_tenants_do_not_share_events(client):
    _http, root, _path, report, query, check = _setup(client)
    store = LibraryStore(root)
    try:
        first = CheckDispositions(store, "lab-a")
        other = CheckDispositions(store, "lab-b")
        common = _write(query)
        commands = [CheckDisposition.model_validate(common) for _ in range(2)]
        barrier = Barrier(2)

        def write(command):
            barrier.wait(timeout=5)
            try:
                first.save(report, check, command)
            except LibraryConflict:
                return "conflict"
            return "saved"

        with ThreadPoolExecutor(max_workers=2) as pool:
            assert list(pool.map(write, commands)) == ["saved", "saved"]
        assert (
            len(
                first.history(
                    report["comparison_id"],
                    query["requirement_id"],
                    query["check_id"],
                    through_version=10,
                )
            )
            == 1
        )
        competing = [
            CheckDisposition.model_validate(
                _write(query, expected_version=1, disposition="reopened")
            ),
            CheckDisposition.model_validate(
                _write(query, expected_version=1, disposition="agreed_gap")
            ),
        ]
        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(write, competing)) == ["conflict", "saved"]
        assert not other.latest(report["comparison_id"])
        other.save(report, check, commands[0])
        assert (
            other.latest(report["comparison_id"])[query["requirement_id"]][query["check_id"]][
                "version"
            ]
            == 1
        )
        assert (
            first.latest(report["comparison_id"])[query["requirement_id"]][query["check_id"]][
                "version"
            ]
            == 2
        )
    finally:
        store.close()


def test_authenticated_staff_can_only_record_and_export_their_labs_decisions(authenticated_api):
    http, first_workspace, captured = authenticated_api
    auth = http.app.state.auth_manager.store
    registry = http.app.state.tenant_registry
    other = auth.create_lab("Independent check review lab")
    registry.provision(other.id)
    auth.mark_lab_provisioned(other.id)
    auth.create_user(
        "other.checks", "Other reviewer", "lab", hash_password(PASSWORD), lab_id=other.id
    )
    first_source, _ = _seed(first_workspace.settings.scione_workspace_dir)
    second_source, _ = _seed(registry.workspace_for(other.id).settings.scione_workspace_dir)
    assert second_source.document_id == first_source.document_id
    path = f"/api/comparisons/{first_source.document_id}"
    route = path + "/check-dispositions"

    def login(name):
        signed = http.post("/api/auth/login", json={"username": name, "password": PASSWORD})
        assert signed.status_code == 200
        return signed.json()["user"], {"X-CSRF-Token": signed.json()["csrf_token"]}

    user, headers = login("lab.account")
    assessment = http.get(path).json()
    requirement, check = next(
        (r, c)
        for r in assessment["requirements"]
        for c in r["comparison"]["checks"]
        if c["status"] in {"unknown", "gap"}
    )
    query = {
        "comparison_id": assessment["comparison_id"],
        "input_fingerprint": assessment["report_input_fingerprint"],
        "requirement_id": requirement["requirement_id"],
        "check_id": check["id"],
    }
    payload = _write(query)
    assert http.post(route, json=payload).status_code == 403
    saved = http.post(route, headers=headers, json=payload)
    assert saved.status_code == 200, saved.text
    result = saved.json()
    event = result["events"][0]
    assert event["actor"] == user["id"] and event["actor_label"] == user["display_name"]
    assert http.post("/api/auth/logout", headers=headers).status_code == 200
    _other, other_headers = login("other.checks")
    assert "check_dispositions" not in http.get(path).json()
    assert http.get(route, params=query).status_code == 409
    assert http.post(route, headers=other_headers, json=payload).status_code == 409
    response = http.get(
        f"/api/comparison-snapshots/{result['comparison']['export_snapshot_id']}/json"
    )
    assert response.status_code == 404
    assert not captured["factory"] and not captured["extraction"] and not captured["matching"]
