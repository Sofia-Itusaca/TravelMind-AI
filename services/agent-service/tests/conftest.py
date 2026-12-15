import pytest
from agent_fakes import FakeTravelData


@pytest.fixture
def travel_data():
    return FakeTravelData()
