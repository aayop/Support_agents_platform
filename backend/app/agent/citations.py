"""Vérification et renumérotation des citations [n] (BR-03 : aucune réponse factuelle sans source valide)."""
import re

_GROUP = re.compile(r"\[(\d+(?:\s*,\s*\d+)+)\]")
_MARKER = re.compile(r"\[(\d+)\]")


def _expand_groups(text: str) -> str:
    """« [1, 2] » devient « [1][2] »."""
    return _GROUP.sub(lambda m: "".join(f"[{n.strip()}]" for n in m.group(1).split(",")), text)


def renumber(answer: str, declared: list[int], source_count: int) -> tuple[str, list[int]] | None:
    """Retourne (texte, numéros d'origine des sources dans l'ordre d'apparition) ou None si les citations sont invalides.

    Les marqueurs sont renumérotés 1..k : si le LLM ne cite que l'extrait [3], le client voit [1] et une seule source."""
    text = _expand_groups(answer.strip())
    found: list[int] = []
    for number in map(int, _MARKER.findall(text)):
        if not 1 <= number <= source_count:
            return None  # source inexistante : le LLM invente une référence
        if number not in found:
            found.append(number)
    if not found:
        valid = [n for n in dict.fromkeys(declared) if isinstance(n, int) and 1 <= n <= source_count]
        if not valid or len(valid) != len(set(declared)):
            return None
        text = text + " " + "".join(f"[{n}]" for n in valid)
        found = valid
    mapping = {old: new for new, old in enumerate(found, start=1)}
    return _MARKER.sub(lambda m: f"[{mapping[int(m.group(1))]}]", text), found
