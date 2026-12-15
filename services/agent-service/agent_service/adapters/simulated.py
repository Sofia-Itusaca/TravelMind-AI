"""LLM SIMULADO: no es inteligencia artificial.

Ocupa el lugar del modelo detrás del mismo puerto que el proveedor real: recibe los mismos mensajes, solicita
herramientas, lee sus resultados y responde con el mismo esquema. Permite desarrollar y demostrar el sistema sin
clave ni gasto. Los planes que genera se marcan como simulados en la API y en la interfaz.
"""

import json
import re
from itertools import count

from tm_common.text import join_and, plural

from agent_service.harness.core import LLMRequest, LLMResponse, Message, ToolCall

ORDER = {"bajo": 0, "medio": 1, "alto": 2}
LABEL = {
    "historia": "historia", "naturaleza": "naturaleza", "aventura": "aventura",
    "gastronomia": "gastronomía", "cultura": "cultura", "relajacion": "descanso",
}  # fmt: skip
CHEAPER = {"confort": ["estandar", "economico"], "estandar": ["economico"], "economico": []}
STYLE = {"economico": "económico", "estandar": "estándar", "confort": "confort"}


def _data(messages: list[Message]) -> dict:
    return json.loads(re.search(r"<datos>\n(.*)\n</datos>", messages[0].text, re.S).group(1))


def _results(messages: list[Message]) -> list[tuple[dict, bool]]:
    return [(json.loads(r.content), r.is_error) for m in messages for r in m.results]


class SimulatedLLM:
    provider = "simulado"
    model = "simulado-v1"
    simulated = True

    def __init__(self) -> None:
        self._ids = count(1)

    def _call(self, name: str, **args) -> ToolCall:
        return ToolCall(f"sim_{next(self._ids)}", name, args)

    async def complete(self, request: LLMRequest) -> LLMResponse:
        handler = getattr(self, f"_{request.agent}_{request.step}")
        answer = handler(_data(request.messages), _results(request.messages))
        if isinstance(answer, list):
            return LLMResponse(tool_calls=answer)
        return LLMResponse(text=json.dumps(answer, ensure_ascii=False))

    # --- Travel Planner ---

    def _travel_planner_analyze(self, data: dict, _: list) -> dict:
        note, place = data["trip"]["note"].lower(), data["destination"]
        calm = re.search(r"(evit|sin |no ).{0,25}(camin|esfuerzo|subid)|tranquil|adulto mayor|niñ", note)
        active = re.search(r"trek|intens|aventur|caminatas largas", note) and not calm
        notes = []
        if place["altitude_m"] >= 3000:
            notes.append(f"{place['name']} está a {place['altitude_m']} m de altitud: conviene un primer día suave.")
        return {
            "priorities": data["trip"]["interests"] or ["cultura", "gastronomia", "naturaleza"],
            "pace": "tranquilo" if calm else "intenso" if active else "moderado",
            "max_effort": "bajo" if calm else "alto" if active else "medio",
            "constraints": ["Evitar actividades de esfuerzo alto."] if calm else [],
            "destination_notes": notes,
        }

    def _travel_planner_itinerary(self, data: dict, results: list) -> dict | list:
        if not results:
            return [self._call("get_destination_activities")]
        brief, days = data["brief"], data["days"]
        priorities = brief["priorities"]
        rain = {d["date"]: (d["rain_probability_pct"] or 0) for d in data["forecast"]}
        left = float(data["activities_limit_per_person"])
        pool = [a for a in results[0][0]["activities"] if ORDER[a["effort"]] <= ORDER[brief["max_effort"]]]
        if "aventura" in priorities and brief["max_effort"] != "bajo":
            pool = results[0][0]["activities"]
        pool = sorted(pool, key=lambda a: priorities.index(a["category"]) if a["category"] in priorities else 9)
        per_day = min(3, max(1, -(-len(pool) // len(days))))
        cap = {"tranquilo": 5, "moderado": 7, "intenso": 9}[brief["pace"]]
        planned = []
        for n, day in enumerate(days, 1):
            wet = rain.get(day, 0) >= 60
            soft = n == 1 and data["destination"]["altitude_m"] >= 3000
            chosen, hours = [], 0

            while len(chosen) < per_day and hours < cap:
                room = (cap if chosen else 10) - hours
                options = [a for a in pool if a["hours"] <= room and float(a["cost_pen"]) <= left]
                if soft:
                    options = [a for a in options if a["effort"] == "bajo" and a["hours"] <= 4]
                if not options:
                    break
                dry = [a for a in options if not wet or a["setting"] != "exterior"]
                pick = (dry or options)[0]
                pool.remove(pick)
                left -= float(pick["cost_pen"])
                hours += pick["hours"]
                chosen.append(pick)
            planned.append(self._day(n, day, chosen, priorities, wet, soft))
        names = join_and([LABEL[p] for p in priorities[:3]])
        return {
            "overview": f"{plural(len(days), 'día', 'días')} en {data['destination']['name']} a ritmo {brief['pace']}, "
            f"con énfasis en {names}.",
            "days": planned,
        }

    @staticmethod
    def _day(n: int, day: str, chosen: list, priorities: list, wet: bool, soft: bool) -> dict:
        items = []
        for slot, a in zip(("MANANA", "TARDE", "NOCHE"), chosen, strict=False):
            if a["category"] in priorities:
                reason = f"Responde a tu interés en {LABEL[a['category']]}."
            else:
                reason = f"Añade variedad al viaje con una propuesta de {LABEL[a['category']]}."
            if wet and a["setting"] != "exterior":
                reason += " Es adecuada para un día con lluvia probable."
            if soft:
                reason += " Su esfuerzo bajo ayuda a adaptarse a la altitud."
            full_day = a["hours"] >= 8
            items.append({"activity_id": a["id"], "slot": "DIA_COMPLETO" if full_day else slot, "reason": reason})
        if not chosen:
            theme, tip = "Día libre", "Aprovecha para descansar o volver al lugar que más te gustó."
        else:
            theme = f"Día de {LABEL[chosen[0]['category']]}"
            tip = (
                "Lleva impermeable y confirma horarios." if wet else "Confirma los horarios de atención antes de salir."
            )
            if soft:
                tip = "Camina despacio, hidrátate y come ligero el primer día."
        return {"day": n, "theme": theme, "activities": items, "tip": tip}

    # --- Weather ---

    def _weather_advise(self, data: dict, results: list) -> dict | list:
        if not results:
            return [self._call("get_weather")]
        report, failed = results[-1]
        if failed:
            return {"summary": "No fue posible consultar el clima en este momento.", "recommendations": []}
        if report["coverage"] == "SIN_PRONOSTICO":
            return {
                "summary": "Aún no hay pronóstico para tus fechas. Vuelve a consultarlo unos 15 días antes de viajar.",
                "recommendations": [],
            }
        days, tips = report["days"], []
        wet = [d for d in days if (d["rain_probability_pct"] or 0) >= 50]
        cold = [d for d in days if d["temp_min_c"] is not None and d["temp_min_c"] <= 10]
        hot = [d for d in days if d["temp_max_c"] is not None and d["temp_max_c"] >= 28]
        if wet:
            peak = max(d["rain_probability_pct"] for d in wet)
            reason = f"La probabilidad de lluvia llega a {peak:.0f} %."
            tips.append({"text": "Lleva impermeable y calzado con buen agarre.", "reason": reason,
                         "dates": [d["date"] for d in wet]})  # fmt: skip
        if cold:
            low = min(d["temp_min_c"] for d in cold)
            tips.append({"text": "Viste por capas y abrígate al amanecer y por la noche.",
                         "reason": f"La mínima prevista baja hasta {low:.0f} °C.",
                         "dates": [d["date"] for d in cold]})  # fmt: skip
        if hot:
            high = max(d["temp_max_c"] for d in hot)
            tips.append({"text": "Usa protector solar, hidrátate y evita el mediodía al aire libre.",
                         "reason": f"La máxima prevista alcanza {high:.0f} °C.",
                         "dates": [d["date"] for d in hot]})  # fmt: skip
        summary = f"Al inicio del viaje se espera: {days[0]['description'].lower()}."
        if wet:
            summary += f" Hay lluvia probable en {len(wet)} de {plural(len(days), 'día', 'días')} con pronóstico."
        if report["missing_dates"]:
            summary += f" Faltan datos para {plural(len(report['missing_dates']), 'fecha', 'fechas')}."
        return {"summary": summary, "recommendations": tips}

    # --- Budget ---

    def _budget_advise(self, data: dict, results: list) -> dict | list:
        base = data["estimate"]
        tried = [r for r, failed in results if not failed]
        if base["status"] != "DENTRO" and not results:
            # Decide qué escenarios explorar según el caso.
            calls = [self._call("estimate_budget", style=s, days=base["days"]) for s in CHEAPER[base["style"]]]
            if len(calls) < 2 and base["days"] > 1:
                style = (CHEAPER[base["style"]] or [base["style"]])[-1]
                shorter = max(1, base["days"] - max(1, base["days"] // 3))
                calls.append(self._call("estimate_budget", style=style, days=shorter))
            if calls:
                return calls[:2]
        cheaper = [e for e in tried if float(e["total"]) < float(base["total"])]
        alternatives = []
        for e in cheaper:
            fits = "sí entraría en tu presupuesto" if e["status"] != "EXCEDIDO" else "reduce la diferencia"
            days = f" y {plural(e['days'], 'día', 'días')}" if e["days"] != base["days"] else ""
            alternatives.append({"estimate_id": e["estimate_id"],
                                 "reason": f"Con estilo {STYLE[e['style']]}{days}, el viaje {fits}."})  # fmt: skip
        cats = {k: float(v) for k, v in base["categories"].items()}
        top = max(cats, key=cats.get)
        share = round(100 * cats[top] / float(base["total"]))
        tips = {
            "transport": ("Compara horarios y compra los pasajes con anticipación.", "El transporte"),
            "lodging": ("Busca alojamiento algo más lejos del centro.", "El alojamiento"),
            "food": ("Alterna restaurantes con menús del día y mercados.", "La alimentación"),
            "activities": ("Prioriza las actividades gratuitas del itinerario.", "El gasto en actividades"),
        }
        text, name = tips[top]
        summary = {
            "DENTRO": "El costo estimado entra con margen en tu presupuesto.",
            "AJUSTADO": "El costo estimado entra en tu presupuesto, pero con poco margen para imprevistos.",
            "EXCEDIDO": "El costo estimado supera tu presupuesto.",
        }[base["status"]]
        if base["status"] == "EXCEDIDO" and not alternatives:
            summary += " No encontramos una variante más económica; considera ampliar el presupuesto."
        return {
            "summary": summary,
            "recommendations": [{"text": text, "reason": f"{name} concentra cerca del {share} % del total."}],
            "alternatives": alternatives,
        }
