"""Labels that mark a counter as the checkout (where shoppers pay). Whole words only: POSTER is not a POS."""
import pytest

from app.mapping.objects import TILL


@pytest.mark.parametrize("label", ["CHECKOUT", "Check out", "check-outs", "CASHIER", "CASH DESK", "cash-wrap", "Cash point", "POS", "Tills", "point of sale", "Kasir"])
def test_till_labels(label):
    assert TILL.search(label)


@pytest.mark.parametrize("label", ["POSTER", "Position", "Tiller", "DISPOSAL", "Counter", "Display table"])
def test_not_till_labels(label):
    assert not TILL.search(label)
