NBSP = " "


def plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def join_and(items: list[str]) -> str:
    """Une con comas y una conjunción final: «historia, cultura y naturaleza»."""
    if len(items) < 2:
        return "".join(items)
    last = items[-1]
    return f"{', '.join(items[:-1])} {'e' if last.lower().startswith(('i', 'hi')) else 'y'} {last}"
