"""Calibration des seuils de confiance (hypothèse H9 du cahier des charges).

Principe : on soumet au système des questions AUXQUELLES LES DOCUMENTS RÉPONDENT et des questions AUXQUELLES ILS NE
RÉPONDENT PAS, on relève le meilleur score de chaque question, puis on choisit un seuil qui accepte le plus de bonnes
questions possible sans accepter les mauvaises. Une réponse inventée coûtant plus cher qu'une escalade inutile, on
impose un taux de fausses acceptations maximal."""
from dataclasses import dataclass
from statistics import median


@dataclass
class Point:
    threshold: float
    recall: float            # part des questions répondables dont le meilleur score atteint le seuil
    false_accept: float      # part des questions non répondables qui l'atteignent aussi (à minimiser)


@dataclass
class Recommendation:
    low: float
    high: float
    recall_at_low: float
    false_accept_at_low: float
    answerable_count: int
    unanswerable_count: int
    warnings: list[str]


def sweep(answerable: list[float], unanswerable: list[float]) -> list[Point]:
    points = []
    for t in sorted(set(answerable) | set(unanswerable)):
        points.append(Point(
            threshold=t,
            recall=sum(s >= t for s in answerable) / len(answerable) if answerable else 0.0,
            false_accept=sum(s >= t for s in unanswerable) / len(unanswerable) if unanswerable else 0.0))
    return points


def recommend(answerable: list[float], unanswerable: list[float], *, max_false_accept: float = 0.05) -> Recommendation:
    if not answerable or not unanswerable:
        raise ValueError("Il faut au moins une question répondable et une question non répondable")
    warnings = []
    if len(answerable) < 20 or len(unanswerable) < 20:
        warnings.append("Moins de 20 questions par catégorie : les seuils seront peu fiables. Visez 100 et 30 (cahier des charges).")

    candidates = [p for p in sweep(answerable, unanswerable) if p.false_accept <= max_false_accept]
    if candidates:
        best = max(candidates, key=lambda p: (p.recall, -p.threshold))  # rappel maximal sous la contrainte, seuil le plus bas
        low, recall, false_accept = best.threshold, best.recall, best.false_accept
    else:  # même le meilleur score répondable n'est pas assez isolé : on place le seuil juste au-dessus des mauvaises
        low = max(unanswerable)
        recall = sum(s > low for s in answerable) / len(answerable)
        false_accept = 0.0
        warnings.append("Aucun seuil ne respecte le taux de fausses acceptations demandé.")

    if recall < 0.5:
        warnings.append(f"Seulement {recall:.0%} des questions répondables dépassent le seuil bas : le modèle sépare mal "
                        "les bonnes des mauvaises questions (revoir le modèle, le découpage ou les documents).")
    high = max(low, median(answerable))  # « confiant » : au-dessus de la médiane des bonnes questions
    return Recommendation(low=round(low, 4), high=round(high, 4), recall_at_low=round(recall, 4),
                          false_accept_at_low=round(false_accept, 4), answerable_count=len(answerable),
                          unanswerable_count=len(unanswerable), warnings=warnings)
