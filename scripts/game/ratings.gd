class_name Ratings
extends RefCounted

## Player & Lineup rating formulas ported from src/game/ratings.ts and src/game/playStyle.ts.

const POS_MAP := {
	"C": "C", "Ц": "C", "CENTER": "C", "ЦН": "C",
	"LW": "LW", "ЛК": "LW", "ЛН": "LW", "LEFT": "LW",
	"RW": "RW", "ПК": "RW", "ПН": "RW", "RIGHT": "RW",
	"D": "D", "З": "D", "ЗАЩ": "D", "DEF": "D", "LD": "D", "RD": "D", "ЛЗ": "D", "ПЗ": "D",
	"G": "G", "В": "G", "ВР": "G", "GOALIE": "G", "ВРАТАРЬ": "G",
}

const POS_RU := {
	"C": "Ц",
	"LW": "ЛК",
	"RW": "ПК",
	"D": "З",
	"G": "В",
}

const POS_NAME_RU := {
	"C": "Центральный нападающий",
	"LW": "Левый крайний",
	"RW": "Правый крайний",
	"D": "Защитник",
	"G": "Вратарь",
}

const SKATER_KEYS: Array[String] = ["skating", "shooting", "passing", "puckControl", "checking", "defense"]
const GOALIE_KEYS: Array[String] = ["reflexes", "positioning", "reboundControl", "puckHandling", "endurance"]

const SKILL_LABELS := {
	"skating": "Катание",
	"shooting": "Бросок",
	"passing": "Пас",
	"puckControl": "Руки / Дриблинг",
	"checking": "Силовая игра",
	"defense": "Оборона",
	"reflexes": "Рефлексы",
	"positioning": "Позиция",
	"reboundControl": "Контроль отскоков",
	"puckHandling": "Игра клюшкой",
	"endurance": "Выносливость",
}

const F_WEIGHTS := {"skating": 0.20, "shooting": 0.25, "passing": 0.20, "puckControl": 0.20, "checking": 0.07, "defense": 0.08}
const D_WEIGHTS := {"skating": 0.15, "shooting": 0.10, "passing": 0.15, "puckControl": 0.15, "checking": 0.20, "defense": 0.25}
const G_WEIGHTS := {"reflexes": 0.30, "positioning": 0.30, "reboundControl": 0.20, "puckHandling": 0.10, "endurance": 0.10}


static func is_goalie(p: Dictionary) -> bool:
	return str(p.get("position", "C")) == "G"


static func is_defense(p: Dictionary) -> bool:
	return str(p.get("position", "C")) == "D"


static func is_forward(p: Dictionary) -> bool:
	var pos: String = str(p.get("position", "C"))
	return pos == "C" or pos == "LW" or pos == "RW"


static func compute_overall(p: Dictionary) -> int:
	var weights: Dictionary = G_WEIGHTS if is_goalie(p) else (D_WEIGHTS if is_defense(p) else F_WEIGHTS)
	var sk: Dictionary = p.get("skills", {})
	var total: float = 0.0
	for k: String in weights.keys():
		total += float(sk.get(k, 65)) * float(weights[k])
	return clampi(roundi(total), 1, 99)


static func attack_rating(p: Dictionary) -> float:
	if p.is_empty() or is_goalie(p):
		return 20.0
	var s: Dictionary = p.get("skills", {})
	var inj_pen: float = 3.0 if (p.get("injury", null) != null and bool(p.get("playingThroughInjury", false))) else 0.0
	return maxf(20.0,
		0.25 * float(s.get("skating", 65))
		+ 0.30 * float(s.get("shooting", 65))
		+ 0.25 * float(s.get("passing", 65))
		+ 0.20 * float(s.get("puckControl", 65))
		- inj_pen
	)


static func defense_rating(p: Dictionary) -> float:
	if p.is_empty() or is_goalie(p):
		return 20.0
	var s: Dictionary = p.get("skills", {})
	var inj_pen: float = 3.0 if (p.get("injury", null) != null and bool(p.get("playingThroughInjury", false))) else 0.0
	return maxf(20.0,
		0.35 * float(s.get("defense", 65))
		+ 0.30 * float(s.get("checking", 65))
		+ 0.20 * float(s.get("skating", 65))
		+ 0.15 * float(s.get("passing", 65))
		- inj_pen
	)


static func unit_attack(ids: Array, count: int, players: Dictionary) -> float:
	var sum_v: float = 0.0
	for i in range(count):
		var pid: String = str(ids[i]) if i < ids.size() and ids[i] != null else ""
		var p: Dictionary = players.get(pid, {})
		if not p.is_empty() and not is_goalie(p) and not bool(p.get("inLtir", false)):
			sum_v += attack_rating(p)
		else:
			sum_v += 50.0
	return sum_v / float(maxi(1, count))


static func unit_defense(ids: Array, count: int, players: Dictionary) -> float:
	var sum_v: float = 0.0
	for i in range(count):
		var pid: String = str(ids[i]) if i < ids.size() and ids[i] != null else ""
		var p: Dictionary = players.get(pid, {})
		if not p.is_empty() and not is_goalie(p) and not bool(p.get("inLtir", false)):
			sum_v += defense_rating(p)
		else:
			sum_v += 50.0
	return sum_v / float(maxi(1, count))


static func goalie_save_pct(ovr: int) -> float:
	return clampf(0.923 + float(ovr - 75) * 0.0016, 0.865, 0.948)


static func fair_salary(ovr: int) -> int:
	var base: float = pow(float(maxi(1, ovr - 50)), 2.0) * 0.045
	return maxi(3_000_000, roundi(base) * 1_000_000)


static func format_money(rubles: int) -> String:
	var sign_str: String = "-" if rubles < 0 else ""
	var v: float = absf(float(rubles))
	if v >= 1_000_000_000.0:
		return "%s%.2f млрд ₽" % [sign_str, v / 1_000_000_000.0]
	if v >= 1_000_000.0:
		var m: float = v / 1_000_000.0
		if absf(m - roundf(m)) < 0.05:
			return "%s%d млн ₽" % [sign_str, roundi(m)]
		return "%s%.1f млн ₽" % [sign_str, m]
	return "%s%d тыс. ₽" % [sign_str, roundi(v / 1000.0)]


static func overall_color(ovr: int) -> Color:
	if ovr >= 85:
		return Color("#F2B544")
	if ovr >= 80:
		return Color("#FF5A65")
	if ovr >= 75:
		return Color("#6FD4F8")
	if ovr >= 70:
		return Color("#C6D4E6")
	return Color("#7F90A8")


static func archetype_label(p: Dictionary) -> String:
	if is_goalie(p):
		var s: Dictionary = p.get("skills", {})
		return "Атлетичный" if int(s.get("reflexes", 70)) >= int(s.get("positioning", 70)) + 3 else "Позиционный"
	var sk: Dictionary = p.get("skills", {})
	var sh: int = int(sk.get("shooting", 70))
	var pa: int = int(sk.get("passing", 70))
	var df: int = int(sk.get("defense", 70))
	var ch: int = int(sk.get("checking", 70))
	if is_defense(p):
		if sh + pa >= df + ch + 4:
			return "Атакующий З"
		if df >= 78 and ch >= 76:
			return "Домосед"
		return "Двусторонний З"
	if sh >= pa + 4 and sh >= 76:
		return "Снайпер"
	if pa >= sh + 4 and pa >= 76:
		return "Плеймейкер"
	if ch >= 78 and df >= 74:
		return "Силовой форвард"
	if df >= 77:
		return "Двусторонний"
	return "Универсал"
