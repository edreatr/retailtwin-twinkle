"""Zone names whose words text reading ran together get their spaces back; real words and unknown names stay as read."""
import pytest

from app.mapping.zones import display


@pytest.mark.parametrize("read, shown", [
    ("GROCERYAISLES", "Grocery Aisles"),
    ("FRESHPRODUCE", "Fresh Produce"),
    ("BACKOFHOUSE", "Back Of House"),
    ("Groceryaisles", "Grocery aisles"),
    ("Zone 3 · HEALTHBEAUTY", "Health Beauty"),
])
def test_run_together_words_are_split(read, shown):
    assert display(read) == shown


@pytest.mark.parametrize("read, shown", [
    ("STOREROOM", "Storeroom"),
    ("CHECKOUT", "Checkout"),
    ("HOMEWARES", "Homewares"),
    ("MAKEUP PRESTIGE", "Makeup Prestige"),
    ("SUNSCREEN", "Sunscreen"),
    ("UNIQLO", "Uniqlo"),
    ("BOH", "BOH"),
    ("CHILLED, FROZEN & DELI", "Chilled, Frozen & Deli"),
])
def test_words_and_unknown_names_stay(read, shown):
    assert display(read) == shown
