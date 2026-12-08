import pytest

from crawler import run, sources
from crawler.normalize import dedupe_hash

# Trimmed real-shaped response from https://data.usajobs.gov/api/search
PAYLOAD = {
    "LanguageCode": "EN",
    "SearchParameters": {},
    "SearchResult": {
        "SearchResultCount": 3,
        "SearchResultCountAll": 3,
        "SearchResultItems": [
            {
                "MatchedObjectId": "812345600",
                "MatchedObjectDescriptor": {
                    "PositionID": "VA-26-1234",
                    "PositionTitle": "IT Specialist (APPSW)",
                    "PositionURI": "https://www.usajobs.gov:443/job/812345600",
                    "ApplyURI": ["https://www.usajobs.gov:443/job/812345600/apply"],
                    "PositionLocationDisplay": "Washington, District of Columbia",
                    "PositionLocation": [{"LocationName": "Washington, District of Columbia",
                                          "CityName": "Washington, District of Columbia"}],
                    "OrganizationName": "Veterans Affairs, Veterans Health Administration",
                    "DepartmentName": "Department of Veterans Affairs",
                    "QualificationSummary": "One year of specialized experience...",
                    "PublicationStartDate": "2026-12-06T00:00:00.0000",
                    "UserArea": {"Details": {"JobSummary": "Develops and maintains Python services."}},
                },
            },
            {
                "MatchedObjectId": "812345601",
                "MatchedObjectDescriptor": {
                    "PositionTitle": "Data Scientist",
                    "PositionURI": "https://www.usajobs.gov:443/job/812345601",
                    "PositionLocationDisplay": "Multiple Locations",
                    "PositionLocation": [{"LocationName": "Denver, Colorado"},
                                         {"LocationName": "Austin, Texas"}],
                    "OrganizationName": "U.S. Census Bureau",
                    "QualificationSummary": "Statistics and machine learning.",
                    "PublicationStartDate": "2026-12-05T00:00:00.0000",
                },
            },
            {
                "MatchedObjectId": "812345602",
                "MatchedObjectDescriptor": {
                    "PositionTitle": "Software Developer",
                    "ApplyURI": ["https://www.usajobs.gov:443/job/812345602/apply"],
                    "PositionLocationDisplay": "Anywhere in the U.S. (remote job)",
                    "PositionLocation": [],
                    "DepartmentName": "Department of Energy",
                },
            },
        ],
    },
}


def test_parse_usajobs_maps_fields():
    jobs = sources.parse_usajobs(PAYLOAD)
    assert len(jobs) == 3
    va = jobs[0]
    assert va["source"] == "usajobs"
    assert va["source_job_id"] == "812345600"
    assert va["title"] == "IT Specialist (APPSW)"
    assert va["company"] == "Veterans Affairs, Veterans Health Administration"
    assert va["location"] == "Washington, District of Columbia"
    assert va["url"] == "https://www.usajobs.gov:443/job/812345600"
    assert va["posted_at"] == "2026-12-06T00:00:00.0000"
    assert va["description"] == "Develops and maintains Python services."
    assert va["dedupe_hash"] == dedupe_hash(va["company"], va["title"], va["location"])


def test_parse_usajobs_fallbacks():
    _, multi, remote = sources.parse_usajobs(PAYLOAD)
    assert multi["location"] == "Multiple Locations"
    assert multi["description"] == "Statistics and machine learning."
    assert remote["company"] == "Department of Energy"
    assert remote["url"] == "https://www.usajobs.gov:443/job/812345602/apply"
    assert remote["posted_at"] is None


def test_parse_usajobs_empty_or_missing_result():
    assert sources.parse_usajobs({}) == []
    assert sources.parse_usajobs({"SearchResult": {"SearchResultItems": []}}) == []


class FakeResponse:
    def __init__(self, payload, status=200):
        self.payload, self.status_code = payload, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        return self.payload


def test_fetch_usajobs_sends_required_headers(monkeypatch):
    seen = {}

    def fake_get(url, params=None, headers=None, timeout=None):
        seen.update(url=url, params=params, headers=headers)
        return FakeResponse(PAYLOAD)

    monkeypatch.setattr(sources.requests, "get", fake_get)
    payload, jobs = sources.fetch_usajobs("test-key", "me@example.com", "software")
    assert payload is PAYLOAD and len(jobs) == 3
    assert seen["url"] == "https://data.usajobs.gov/api/search"
    assert seen["params"]["Keyword"] == "software"
    assert seen["headers"]["Authorization-Key"] == "test-key"
    assert seen["headers"]["User-Agent"] == "me@example.com"
    assert seen["headers"]["Host"] == "data.usajobs.gov"


def _only_usajobs(monkeypatch):
    monkeypatch.setenv("GREENHOUSE_BOARDS", "")
    monkeypatch.setenv("LEVER_COMPANIES", "")
    monkeypatch.delenv("ADZUNA_APP_ID", raising=False)
    monkeypatch.setenv("CRAWL_KEYWORDS", "engineer")


def test_crawl_uses_usajobs_settings_and_skips_title_filter(monkeypatch):
    _only_usajobs(monkeypatch)
    monkeypatch.setenv("USAJOBS_API_KEY", "test-key")
    monkeypatch.setenv("USAJOBS_USER_AGENT", "me@example.com")
    monkeypatch.setenv("USAJOBS_KEYWORDS", "software,data")
    calls = []

    def fake_fetch(key, agent, keyword):
        calls.append((key, agent, keyword))
        return PAYLOAD, sources.parse_usajobs(PAYLOAD)

    monkeypatch.setattr(run.sources, "fetch_usajobs", fake_fetch)
    snapshot, jobs = run.crawl()
    assert calls == [("test-key", "me@example.com", "software"),
                     ("test-key", "me@example.com", "data")]
    # none of the titles contain "engineer", but USAJobs results are kept
    assert len(jobs) == 6
    assert [s["source"] for s in snapshot["sources"]] == ["usajobs", "usajobs"]


@pytest.mark.parametrize("missing", ["USAJOBS_API_KEY", "USAJOBS_USER_AGENT"])
def test_crawl_skips_usajobs_without_credentials(monkeypatch, missing):
    _only_usajobs(monkeypatch)
    monkeypatch.setenv("USAJOBS_API_KEY", "test-key")
    monkeypatch.setenv("USAJOBS_USER_AGENT", "me@example.com")
    monkeypatch.delenv(missing)
    monkeypatch.setattr(run.sources, "fetch_usajobs",
                        lambda *a: pytest.fail("USAJobs should not be called"))
    _, jobs = run.crawl()
    assert jobs == []


def test_usajobs_failure_does_not_stop_the_crawl(monkeypatch):
    _only_usajobs(monkeypatch)
    monkeypatch.setenv("USAJOBS_API_KEY", "bad-key")
    monkeypatch.setenv("USAJOBS_USER_AGENT", "me@example.com")
    monkeypatch.setenv("USAJOBS_KEYWORDS", "software")

    def fail(*a):
        raise RuntimeError("HTTP 401")

    monkeypatch.setattr(run.sources, "fetch_usajobs", fail)
    snapshot, jobs = run.crawl()
    assert jobs == []
    assert snapshot["errors"] == [{"source": "usajobs", "target": "software", "error": "HTTP 401"}]
