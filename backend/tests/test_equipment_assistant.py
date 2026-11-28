"""New equipment through the plan assistant: the prompt, and answers that add equipment and exercises."""

import json

import pytest
from fastapi.testclient import TestClient

from app import config
from app.routers import plan_assistant
from tests.test_plan_assistant import AS_ABBY, _export, _reply, _workout


def _prompt(client: TestClient, text: str, headers: dict | None = None) -> str:
    response = client.post("/api/plan-assistant/prompt", json={"request": text, "kind": "equipment"}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["prompt"]


def _rope_plan(client: TestClient) -> dict:
    """What an AI might send for a new tricep rope: a new attachment, one new exercise, the fly
    in Upper A swapped for it and a cue added to the existing bench press."""
    doc = _export(client)
    doc["summary"] = "Added the tricep rope; rope pushdowns replace the cable fly in Upper A."
    doc["new_equipment"] = [{"name": "Tricep rope", "equipment_type": "attachment", "attaches_to": "goimu wm1",
                             "notes": "Nylon rope with rubber ends."}]
    doc["new_exercises"] = [{"id": "NEW1", "name": "Cable rope tricep pushdown", "primary_muscle_group": "Triceps",
                             "secondary_muscles": "Forearms", "equipment": "Goimu WM1",
                             "equipment_detail": "Goimu WM1 + tricep rope", "attachment": "Tricep rope",
                             "tracking_type": "strength", "load_type": "plates_loaded", "pulley_ratio": "2:1"}]
    upper = _workout(doc, "Upper A")
    upper["exercises"][1] = {"exercise_id": "new1", "exercise_name": "Cable rope tricep pushdown", "sets": 3,
                             "reps_or_duration": "10-12", "weight": 10, "rest_seconds": 75}
    return doc


def test_equipment_prompt_asks_to_update_existing_workouts(client: TestClient) -> None:
    prompt = _prompt(client, "A tricep rope for the cable machine")
    assert "A tricep rope for the cable machine" in prompt
    assert "helping Trey make the most of\nnew equipment" in prompt
    assert "Go through EVERY workout in the current plan" in prompt
    assert "This is not only about\n   adding new exercises" in prompt
    assert '"name": "Upper A"' in prompt  # the current plan
    assert "EX0300 | Chest; Triceps dip" in prompt  # the library, to avoid duplicates
    assert '"new_equipment"' in prompt and '"id": "NEW1"' in prompt
    assert "COMPLETE plan" in prompt
    # The plain plan prompt doesn't mention any of this.
    plan_prompt = client.post("/api/plan-assistant/prompt", json={"request": "More core"}).json()["prompt"]
    assert "new_equipment" not in plan_prompt


def test_equipment_prompt_without_plan(client: TestClient) -> None:
    prompt = _prompt(client, "Adjustable kettlebell 10-40 lb", headers=AS_ABBY)
    assert "helping Abby" in prompt
    assert 'so leave "workouts" as []' in prompt
    assert "COMPLETE plan" not in prompt


def test_preview_shows_additions_without_saving_them(client: TestClient) -> None:
    preview = client.post("/api/plan-assistant/preview", json={"document": _reply(_rope_plan(client))}).json()
    assert preview["ok"], preview["errors"]
    assert preview["new_equipment"] == [{"name": "Tricep rope", "details": "attachment",
                                         "notes": "Attachment for Goimu WM1. Nylon rope with rubber ends."}]
    assert preview["new_exercises"] == [{"name": "Cable rope tricep pushdown",
                                         "details": "Triceps · Goimu WM1 + tricep rope", "used_in": ["Upper A"]}]
    upper = next(w for w in preview["workouts"] if w["name"] == "Upper A")
    assert [(e["exercise_name"], e["status"]) for e in upper["exercises"]] == [
        ("Flat dumbbell bench press", "unchanged"), ("Cable rope tricep pushdown", "added"),
        ("Single-arm cable fly mid-height", "removed")]
    # Nothing was saved.
    assert "Tricep rope" not in [e["name"] for e in client.get("/api/equipment").json()]
    assert client.get("/api/exercises", params={"search": "rope"}).json() == []


def test_apply_adds_equipment_exercises_and_updates_plan(client: TestClient) -> None:
    response = client.post("/api/plan-assistant/apply", json={"document": _reply(_rope_plan(client))})
    assert response.status_code == 200, response.text

    rope = next(e for e in client.get("/api/equipment").json() if e["name"] == "Tricep rope")
    assert rope["equipment_type"] == "attachment" and rope["slug"] == "tricep-rope"
    [exercise] = client.get("/api/exercises", params={"search": "rope"}).json()
    assert exercise["id"].startswith("CX") and exercise["is_custom"]
    assert exercise["equipment_name"] == "Goimu WM1"
    assert exercise["attachment"] == "Tricep rope"
    assert exercise["secondary_muscles"] == ["Forearms"]
    assert exercise["pulley_ratio"] == "2:1"
    assert exercise["scheduled_in"] == ["Upper A"]

    plan = _export(client)
    assert [e["exercise_id"] for e in _workout(plan, "Upper A")["exercises"]] == ["EX0001", exercise["id"]]
    # The new equipment shows up in later prompts.
    assert "- Tricep rope (Attachment for Goimu WM1." in _prompt(client, "Ankle straps")

    # Undo puts the plan back; the library keeps the additions.
    revision = response.json()["id"]
    assert client.post(f"/api/plan-assistant/revisions/{revision}/undo").status_code == 200
    assert "EX0021" in [e["exercise_id"] for e in _workout(_export(client), "Upper A")["exercises"]]
    assert client.get(f"/api/exercises/{exercise['id']}").status_code == 200


def test_second_profile_reuses_what_was_added(client: TestClient) -> None:
    doc = _rope_plan(client)
    client.post("/api/plan-assistant/apply", json={"document": _reply(doc)})
    # Abby gets the same answer: nothing is added twice.
    preview = client.post("/api/plan-assistant/apply", json={"document": _reply(doc)}, headers=AS_ABBY)
    assert preview.status_code == 200, preview.text
    assert [e["name"] for e in client.get("/api/equipment").json()].count("Tricep rope") == 1
    assert len(client.get("/api/exercises", params={"search": "rope"}).json()) == 1
    abby = client.get("/api/workout-templates", headers=AS_ABBY).json()
    assert "Cable rope tricep pushdown" in [e["exercise"]["name"] for t in abby for e in t["exercises"]]


def test_additions_only_for_profile_without_plan(client: TestClient) -> None:
    doc = {"summary": "Added kettlebells.", "workouts": [],
           "new_equipment": [{"name": "Kettlebells", "equipment_type": "kettlebell",
                              "available_weights": [20, 10, 15, 10]}],
           "new_exercises": [{"id": "NEW1", "name": "Kettlebell swing", "primary_muscle_group": "Glutes",
                              "equipment": "Kettlebells", "load_type": "single_dumbbell"}]}
    preview = client.post("/api/plan-assistant/preview", json={"document": _reply(doc)}, headers=AS_ABBY).json()
    assert preview["ok"], preview["errors"]
    assert preview["new_equipment"][0]["details"] == "kettlebell · 10, 15, 20 lb"
    assert preview["new_exercises"][0]["used_in"] == []
    assert client.post("/api/plan-assistant/apply", json={"document": _reply(doc)}, headers=AS_ABBY).status_code == 200
    assert "- Kettlebells: 10, 15, 20 lb (only these weights exist)" in _prompt(client, "x" * 5)
    # For a profile with a plan, an empty workout list would still delete it.
    preview = client.post("/api/plan-assistant/preview", json={"document": _reply(doc)}).json()
    assert not preview["ok"] and "delete the whole plan" in preview["errors"][0]


def test_problems_with_additions_are_explained(client: TestClient) -> None:
    doc = _rope_plan(client)
    doc["new_exercises"][0]["equipment"] = "Rope machine"
    doc["new_exercises"].append({"id": "EX0300", "name": "Rope face pull"})
    doc["new_exercises"].append({"id": "NEW3", "name": "chest; triceps DIP"})  # already in the library
    doc["new_equipment"].append({"name": "Dumbbells"})  # already in the gym
    _workout(doc, "Lower A")["exercises"].append({"exercise_id": "NEW2", "sets": 2, "reps_or_duration": "10"})
    preview = client.post("/api/plan-assistant/preview", json={"document": _reply(doc)}).json()
    assert not preview["ok"]
    errors = "\n".join(preview["errors"])
    assert "there is no equipment named 'Rope machine'" in errors
    assert "use a temporary id like NEW1 (not EX0300)" in errors
    assert "NEW1 isn't one of the new_exercises" in errors  # its exercise couldn't be added
    assert "NEW2 isn't one of the new_exercises" in errors
    warnings = "\n".join(preview["warnings"])
    assert "Dumbbells is already in the gym's equipment" in warnings
    assert "already in the library as EX0300" in warnings
    assert client.post("/api/plan-assistant/apply", json={"document": _reply(doc)}).status_code == 422
    assert "Tricep rope" not in [e["name"] for e in client.get("/api/equipment").json()]


def test_bad_addition_fields_name_the_item(client: TestClient) -> None:
    doc = _rope_plan(client)
    doc["new_exercises"][0]["load_type"] = "kilos"
    preview = client.post("/api/plan-assistant/preview", json={"document": json.dumps(doc)}).json()
    assert not preview["ok"]
    assert preview["errors"][0].startswith("new exercise #1 (Cable rope tricep pushdown) › load_type")


def test_email_uses_equipment_wording(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    sent = []
    monkeypatch.setattr(plan_assistant, "send_email", lambda *args: sent.append(args))
    monkeypatch.setenv("WORKOUT_APP_URL", "http://raspberrypi.local:8080")
    config.get_settings.cache_clear()
    client.patch("/api/profiles/1", json={"email": "trey@example.com"})

    response = client.post("/api/plan-assistant/email", json={"request": "A tricep rope", "kind": "equipment"})
    assert response.json() == {"sent_to": "trey@example.com"}
    [(to, subject, body, attachments)] = sent
    assert subject == "Your Workout Pal equipment prompt"
    assert "putting your new equipment to use" in body
    assert "http://raspberrypi.local:8080/exercises/new-equipment" in body
    assert "Go through EVERY workout" in attachments[0][1]
