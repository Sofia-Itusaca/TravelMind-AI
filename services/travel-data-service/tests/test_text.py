from tm_common.text import join_and, plural


def test_plural():
    assert plural(1, "día", "días") == "1 día"
    assert plural(4, "día", "días") == "4 días"


def test_join_and():
    assert join_and([]) == ""
    assert join_and(["historia"]) == "historia"
    assert join_and(["cultura", "historia"]) == "cultura e historia"
    assert join_and(["historia", "cultura", "descanso"]) == "historia, cultura y descanso"
