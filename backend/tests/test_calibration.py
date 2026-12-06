import pytest

from app.rag.calibration import recommend, sweep


def test_sweep_reports_recall_and_false_accept():
    points = {p.threshold: p for p in sweep([0.8, 0.6, 0.4], [0.5, 0.2])}
    assert points[0.2].recall == 1.0 and points[0.2].false_accept == 1.0
    assert points[0.5].recall == pytest.approx(2 / 3) and points[0.5].false_accept == 0.5
    assert points[0.8].recall == pytest.approx(1 / 3) and points[0.8].false_accept == 0.0


def test_recommend_separable_scores():
    answerable = [0.9, 0.85, 0.88, 0.92, 0.81] * 5
    unanswerable = [0.70, 0.74, 0.72, 0.76, 0.69] * 5
    rec = recommend(answerable, unanswerable)
    assert 0.76 < rec.low <= 0.81 and rec.recall_at_low == 1.0 and rec.false_accept_at_low == 0.0
    assert rec.high >= rec.low and rec.high == 0.88  # médiane des bonnes questions
    assert not rec.warnings


def test_recommend_accepts_the_allowed_false_accept_rate():
    answerable = [0.9] * 10 + [0.6] * 10
    unanswerable = [0.5] * 19 + [0.65]   # 1 fausse acceptation sur 20 = 5 %
    rec = recommend(answerable, unanswerable, max_false_accept=0.05)
    assert rec.low == 0.6 and rec.recall_at_low == 1.0 and rec.false_accept_at_low == 0.05
    strict = recommend(answerable, unanswerable, max_false_accept=0.0)
    assert strict.low == 0.9 and strict.recall_at_low == 0.5 and strict.false_accept_at_low == 0.0


def test_recommend_warns_when_scores_overlap_heavily():
    answerable = [0.30, 0.20, 0.25, 0.10] * 6
    unanswerable = [0.40, 0.35, 0.30, 0.28] * 6
    rec = recommend(answerable, unanswerable)
    assert rec.false_accept_at_low == 0.0
    assert any("fausses acceptations" in w or "sépare mal" in w for w in rec.warnings)
    assert rec.low >= max(unanswerable)


def test_recommend_warns_on_small_samples_and_requires_both_lists():
    rec = recommend([0.9, 0.8], [0.1, 0.2])
    assert any("Moins de 20 questions" in w for w in rec.warnings)
    with pytest.raises(ValueError):
        recommend([0.9], [])
    with pytest.raises(ValueError):
        recommend([], [0.1])
