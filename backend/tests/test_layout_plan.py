from types import SimpleNamespace

from app.layout.plan import PlanItem, PlanRequest, PlanZone, plan_moves


def _req():
    return PlanRequest(
        storeType="Beauty store",
        brief=[PlanItem(id="cold-a", text="Few shoppers walk past Display 1")],
        customGoal="I want more people to see wellness",
        categories=[PlanItem(id="cat-w", text="Wellness"), PlanItem(id="cat-s", text="Skincare")],
        zones=[PlanZone(id="z1", name="Wellness zone", categoryId="cat-w", metresFromEntrance=14)],
        moves=[PlanItem(id="m1", text="Swap Wellness and Skincare zones"), PlanItem(id="m2", text="Turn Display 1")],
    )


def test_falls_back_without_a_client():
    def broken():
        raise TypeError("Could not resolve authentication method")
    out = plan_moves(_req(), client_factory=broken)
    assert out.status == "default-fallback" and out.order == [] and out.error


def test_keeps_only_known_ids_and_categories():
    payload = '{"order":["m2","zz","m1","m2"],"reasons":[{"id":"m1","why":"Brings Wellness forward"},{"id":"zz","why":"x"}],"goals":[{"kind":"more-footfall","categoryId":"cat-w"},{"kind":"more-footfall","categoryId":"nope"}]}'
    msg = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=payload)], model="test-model")
    client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **k: msg)))
    out = plan_moves(_req(), client_factory=lambda: client)
    assert out.order == ["m2", "m1"]
    assert [r.id for r in out.reasons] == ["m1"]
    assert [(g.kind, g.categoryId) for g in out.goals] == [("more-footfall", "cat-w")]


def test_interpret_keeps_known_actions_and_drops_contradictions():
    from app.layout.plan import InterpretRequest, interpret_note
    payload = '{"actions":["seen","quieter","lock","bogus","seen"],"untestable":"Lighting cannot be simulated."}'
    msg = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=payload)], model="m")
    client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **k: msg)))
    out = interpret_note(InterpretRequest(target="fixture", name="Display 4", text="new launch, keep it facing the door, brighter lights"), client_factory=lambda: client)
    assert out.actions == ["seen", "lock"]
    assert out.untestable == "Lighting cannot be simulated."


def test_brief_chat_keeps_only_known_ids():
    from app.layout.plan import BriefChatRequest, ChatZone, PlanItem, brief_chat
    payload = '{"reply":"Added.","storeGoals":[{"kind":"less-crowding","categoryId":null},{"kind":"more-footfall","categoryId":"nope"}],"zoneGoals":[{"zoneId":"z1","aim":"stops"},{"zoneId":"zz","aim":"seen"}],"lockZones":["z2","bad","z2"],"untestable":null}'
    msg = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=payload)], model="m")
    client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **k: msg)))
    req = BriefChatRequest(message="busier cafe, less crowding, keep skincare", categories=[PlanItem(id="c1", text="Cafe")], zones=[ChatZone(id="z1", name="cafe", categoryId="c1"), ChatZone(id="z2", name="skincare")])
    out = brief_chat(req, client_factory=lambda: client)
    assert [g.kind for g in out.storeGoals] == ["less-crowding"]
    assert [(g.zoneId, g.aim) for g in out.zoneGoals] == [("z1", "stops")]
    assert out.lockZones == ["z2"]
