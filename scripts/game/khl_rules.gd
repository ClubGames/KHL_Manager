class_name KhlRules
extends RefCounted

## KHL Salary Cap, RFA/UFA, Legionnaires, VHL Farm Relief, and LTIR rules ported from khlRules.ts & cap.ts.

const UFA_MIN_AGE: int = 28
const MAX_VHL_RELIEF_PER_PLAYER: int = 35_000_000
const VHL_RELIEF_SHARE: float = 0.60
const MAX_VHL_PLAYERS: int = 10
const WAIVER_EXEMPT_MAX_AGE: int = 22
const CAP_GRACE_DAYS: int = 7
const BUYOUT_DEAD_CAP_SHARE: float = 0.20

const EAEU_COUNTRIES := {
	"россия": true, "рф": true, "rus": true, "russia": true,
	"беларусь": true, "белоруссия": true, "blr": true, "belarus": true,
	"казахстан": true, "kaz": true, "kazakhstan": true,
	"армения": true, "arm": true, "armenia": true,
	"киргизия": true, "кыргызстан": true, "kgz": true,
}


static func status_tag(p: Dictionary) -> String:
	return "ОСА" if int(p.get("age", 26)) < UFA_MIN_AGE else "НСА"


static func is_legionnaire(p: Dictionary, club_country: String = "Россия") -> bool:
	var c: String = str(p.get("country", "Россия")).strip_edges().to_lower()
	if c.is_empty():
		return false
	if c == club_country.strip_edges().to_lower():
		return false
	return not EAEU_COUNTRIES.has(c)


static func count_legionnaires(player_ids: Array, players: Dictionary, include_vhl: bool = false) -> int:
	var n: int = 0
	for pid_var: Variant in player_ids:
		var p: Dictionary = players.get(str(pid_var), {})
		if p.is_empty():
			continue
		if not include_vhl and bool(p.get("inVhl", false)):
			continue
		if is_legionnaire(p):
			n += 1
	return n


static func has_two_way_contract(p: Dictionary) -> bool:
	var c: Dictionary = p.get("contract", {})
	if c.has("twoWay"):
		return bool(c["twoWay"])
	return int(p.get("age", 26)) <= WAIVER_EXEMPT_MAX_AGE


static func vhl_player_cap_relief(p: Dictionary) -> int:
	if p.is_empty() or not bool(p.get("inVhl", false)):
		return 0
	var sal: int = int(p.get("contract", {}).get("salary", 0))
	if sal <= 0:
		return 0
	if has_two_way_contract(p):
		return sal
	var raw_relief: int = roundi((float(sal) * VHL_RELIEF_SHARE) / 100_000.0) * 100_000
	return mini(MAX_VHL_RELIEF_PER_PLAYER, raw_relief)


static func is_unavailable(p: Dictionary) -> bool:
	if bool(p.get("inLtir", false)) or bool(p.get("inVhl", false)):
		return true
	var inj: Variant = p.get("injury", null)
	if typeof(inj) == TYPE_DICTIONARY and int((inj as Dictionary).get("days", 0)) > 0:
		return not bool(p.get("playingThroughInjury", false))
	return false


static func buyout_cost(p: Dictionary) -> int:
	var c: Dictionary = p.get("contract", {})
	var sal: int = int(c.get("salary", 0))
	var yrs: int = maxi(1, int(c.get("years", 1)))
	return roundi(float(sal * yrs) * 0.35 / 100_000.0) * 100_000


static func buyout_dead_cap(salary: int) -> int:
	return roundi((float(salary) * BUYOUT_DEAD_CAP_SHARE) / 100_000.0) * 100_000


static func get_cap_summary(team: Dictionary, players: Dictionary, salary_cap: int, phase: String = "season") -> Dictionary:
	var ids: Array = team.get("players", [])
	var base_payroll: int = 0
	var vhl_relief: int = 0
	var ltir_relief: int = 0
	for pid_var: Variant in ids:
		var p: Dictionary = players.get(str(pid_var), {})
		if p.is_empty():
			continue
		var c: Dictionary = p.get("contract", {})
		var sal: int = int(c.get("salary", 0))
		var yrs: int = int(c.get("years", 1))
		if phase == "offseason" and yrs <= 0:
			continue
		base_payroll += sal
		if phase != "offseason":
			if bool(p.get("inVhl", false)):
				vhl_relief += vhl_player_cap_relief(p)
			elif bool(p.get("inLtir", false)):
				ltir_relief += sal

	var dead_cap: int = 0 if phase == "offseason" else int(team.get("deadCap", 0))
	var total_payroll: int = maxi(0, base_payroll - vhl_relief - ltir_relief + dead_cap)
	var space: int = salary_cap - total_payroll
	var excess: int = maxi(0, total_payroll - salary_cap)
	return {
		"basePayroll": base_payroll,
		"vhlRelief": vhl_relief,
		"ltirRelief": ltir_relief,
		"deadCap": dead_cap,
		"totalPayroll": total_payroll,
		"cap": salary_cap,
		"space": space,
		"excess": excess,
		"over": excess > 0,
	}


static func recompute_points(rec: Dictionary) -> int:
	var earned: int = 2 * (int(rec.get("w", 0)) + int(rec.get("otw", 0)) + int(rec.get("sow", 0))) + int(rec.get("otl", 0)) + int(rec.get("sol", 0))
	return maxi(0, earned - int(rec.get("capPenaltyPoints", 0)))
