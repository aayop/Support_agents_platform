"""Embeddeurs : transforment un texte en vecteur. Deux implémentations derrière la même interface.

- HashingEmbedder : sans modèle ni téléchargement. Compare les MOTS (et leurs racines approchées), pas le sens.
  Sert au développement, aux tests et de solution de repli. Ne comprend pas les synonymes.
- SentenceTransformerEmbedder : modèle sémantique multilingue (par défaut multilingual-e5-small). À installer
  avec requirements-ml.txt ; le modèle (~470 Mo) est téléchargé au premier lancement.
"""
import hashlib
import math
import re
import unicodedata
from collections import Counter
from typing import Protocol

_STOPWORDS = frozenset(
    "le la les un une des du de d l et ou a au aux en dans sur sous pour par avec sans est sont etre ce cet cette ces "
    "il elle ils elles on nous vous je tu ne pas que qui quoi quel quelle quels quelles se sa son ses leur leurs mon "
    "ma mes ton ta tes y the an of to in on at for and or is are be this that these those it its with without as by "
    "from do does did how what which who when where".split()
)


class EmbeddingUnavailable(RuntimeError):
    """Le modèle d'embeddings n'est pas utilisable (dépendance absente, téléchargement impossible...)."""


class Embedder(Protocol):
    name: str
    dim: int
    default_thresholds: tuple[float, float]  # (confiance haute, confiance basse), cosinus

    def embed_passages(self, texts: list[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


def _slug(value: str) -> str:
    return re.sub(r"[^a-zA-Z0-9]+", "-", value).strip("-").lower()


def normalize_text(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def _singular(token: str) -> str:
    """Retire le pluriel (« livraisons » -> « livraison », « délais » -> « délai »)."""
    return token[:-1] if len(token) > 3 and token.endswith(("s", "x")) else token


def tokenize(text: str) -> list[str]:
    return [_singular(t) for t in re.findall(r"[a-z0-9]+", normalize_text(text)) if len(t) > 1 and t not in _STOPWORDS]


class HashingEmbedder:
    """« Hashing trick » : chaque mot est projeté sur une dimension du vecteur par une fonction de hachage.
    Les n-grammes de caractères rendent la comparaison tolérante aux pluriels et conjugaisons (livraison / livraisons)."""

    # Mesuré sur un petit corpus français (4 documents, 16 questions) : pertinent 0,06 à 0,39, sans rapport jusqu'à 0,07.
    # Les questions sans mot en commun avec le document (synonymes, autre langue) obtiennent ~0 : ce baseline lexical
    # ne remplace pas un modèle sémantique. À recalibrer sur vos documents (scripts/calibrate_thresholds.py).
    default_thresholds = (0.25, 0.10)

    def __init__(self, dim: int = 1024):
        self.dim = dim
        self.name = f"hashing-{dim}"

    def _add(self, vector: list[float], feature: str, weight: float) -> None:
        h = int.from_bytes(hashlib.blake2b(feature.encode(), digest_size=8).digest(), "big")
        vector[h % self.dim] += weight if (h >> 63) & 1 else -weight

    def _embed(self, text: str) -> list[float]:
        vector = [0.0] * self.dim
        for token, count in Counter(tokenize(text)).items():
            weight = 1.0 + math.log(count)
            self._add(vector, token, weight)
            if len(token) >= 5:
                for i in range(len(token) - 3):
                    self._add(vector, "#" + token[i : i + 4], 0.35 * weight)
        norm = math.sqrt(sum(v * v for v in vector))
        return [v / norm for v in vector] if norm else vector  # texte sans mot utile : vecteur nul

    def embed_passages(self, texts: list[str]) -> list[list[float]]:
        return [self._embed(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed(text)


class SentenceTransformerEmbedder:
    # Seuils indicatifs pour multilingual-e5-small : les similarités e5 sont groupées entre 0,7 et 0,9, même pour des
    # textes sans rapport. Ces valeurs DOIVENT être calibrées sur vos documents (voir NFR et évaluation).
    default_thresholds = (0.86, 0.80)

    def __init__(self, model_name: str, batch_size: int = 16):
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError as exc:
            raise EmbeddingUnavailable(
                "sentence-transformers n'est pas installé : exécutez « pip install -r requirements-ml.txt », "
                "ou mettez EMBEDDING_PROVIDER=hashing."
            ) from exc
        try:
            self._model = SentenceTransformer(model_name, device="cpu")
        except Exception as exc:  # téléchargement impossible, nom de modèle invalide...
            raise EmbeddingUnavailable(f"Impossible de charger le modèle « {model_name} » : {exc}") from exc
        self._model.max_seq_length = min(getattr(self._model, "max_seq_length", 512) or 512, 512)
        self._batch_size = batch_size
        self._e5 = "e5" in model_name.lower()  # les modèles e5 exigent des préfixes « query: » et « passage: »
        self.dim = int(self._model.get_sentence_embedding_dimension())
        self.name = f"st-{_slug(model_name.split('/')[-1])}-{self.dim}"

    def _encode(self, texts: list[str]) -> list[list[float]]:
        vectors = self._model.encode(texts, normalize_embeddings=True, batch_size=self._batch_size, show_progress_bar=False)
        return [[float(x) for x in v] for v in vectors]

    def embed_passages(self, texts: list[str]) -> list[list[float]]:
        return self._encode([f"passage: {t}" for t in texts] if self._e5 else texts)

    def embed_query(self, text: str) -> list[float]:
        return self._encode([f"query: {text}" if self._e5 else text])[0]
