from app.ai.personality import FRIENDLY, PERSONALITIES, PROFESSIONAL, get_personality
from app.models.enums import PersonalityStyle


def test_every_personality_style_is_defined() -> None:
    assert set(PERSONALITIES) == set(PersonalityStyle)


def test_get_personality_returns_matching_style_and_falls_back() -> None:
    assert get_personality(PersonalityStyle.PROFESSIONAL) is PROFESSIONAL
    assert get_personality("professional") is PROFESSIONAL
    assert get_personality("warm_friend") is FRIENDLY  # unknown / legacy values
    assert get_personality(None) is FRIENDLY


def test_personas_name_the_assistant_and_store() -> None:
    for personality in PERSONALITIES.values():
        assert "{name}" in personality.persona and "{store}" in personality.persona
        rules = " ".join(personality.style_rules).lower()
        assert "lead with the answer" in rules
        assert "markdown" in rules
