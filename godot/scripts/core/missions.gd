class_name Missions
## Port of src/core/missions.ts (ARCHITECTURE.md "v13: liberated sectors and mission types").
## MissionType = "defend" | "convoy" | "rescue" | "minefield" | "ace" | "warlord". Every planet is one
## distinct mission, chosen deterministically from its id; BattleSim runs the rules with these constants.

const MISSION_TYPES: Array[String] = ["defend", "convoy", "rescue", "minefield", "ace", "warlord"]
## Types a normal (non-boss) planet can get; typing sectors only TYPING_MISSIONS.
const PLANET_MISSIONS: Array[String] = ["defend", "convoy", "rescue", "minefield", "ace"]
const TYPING_MISSIONS: Array[String] = ["defend", "minefield"]
## At most this share of a sector's planets is "defend".
const DEFEND_MAX_SHARE := 0.4

# ---------------------------------------------------------------------- convoy
const FREIGHTER_HP := 5
## Sim y of the freighter; enemies at or below CONVOY_SHOT_Y shoot it (instead of a dome).
const FREIGHTER_Y := 560
const CONVOY_SHOT_Y := 520
const FREIGHTER_START_X := 165
## Furthest x before wave 3 is cleared; then it speeds up and leaves past FREIGHTER_EXIT_X (won).
const FREIGHTER_HOLD_X := 1040
const FREIGHTER_EXIT_X := 1480
## Crawl speed (px/s at speedScale 1) and departure speed.
const FREIGHTER_SPEED := 30
const FREIGHTER_EXIT_SPEED := 300
## Bonus per freighter hp left when it arrives.
const CONVOY_HP_POINTS := 40

# ---------------------------------------------------------------------- rescue
const PODS_PER_WAVE := 2
## Pods drift across the middle band (sim y) from one edge to the other in POD_CROSS_MS / speedScale.
const POD_Y_MIN := 300
const POD_Y_MAX := 400
const POD_X_FROM := 40
const POD_X_TO := 1240
const POD_CROSS_MS := 17000
const POD_POINTS := 40

# ---------------------------------------------------------------------- minefield
## Chance that a mine is a chain mine (2 problems), by wave (index 0 = wave 1).
const CHAIN_MINE_CHANCE: Array[float] = [0.15, 0.25, 0.35]
const MINE_SPEED := 0.8
const MINE_SIZE := 1.25
const CHAIN_MINE_SIZE := 1.55

# ---------------------------------------------------------------------- ace
const ACE_HP := 3
## One appearance per wave; it charges for ACE_STAY_MS / speedScale, fires a parting shot and warps out.
const ACE_APPEARANCES := 3
const ACE_STAY_MS := 6000
## After its stay (when its parting shot fires) it lingers this long, then warps out.
const ACE_LINGER_MS := 400
## It arrives once this share of the wave's queue has spawned.
const ACE_ARRIVE_SHARE := 0.35
const ACE_SIZE := 1.3
const ACE_Y_MIN := 150
const ACE_Y_MAX := 300
## Each ace problem scores this many times a kill; shooting it down adds ACE_BONUS.
const ACE_POINTS_MULT := 2
const ACE_BONUS := 300

static var _assignments := {}


## Assigns every planet of a sector (in sector order) once and caches the result.
static func _assign_sector(sector_id: String) -> void:
	var sector = Content.sector_by_id(sector_id)
	if sector == null:
		return
	var planets := Content.planets_of_sector(sector_id)
	var typing: bool = sector.skill == "typing"
	var max_defend := int(floorf(DEFEND_MAX_SHARE * planets.size()))
	var defends := 0
	for si in sector.systems.size():
		var system: Dictionary = sector.systems[si]
		var prev = null
		for pi in system.planets.size():
			var p: Dictionary = system.planets[pi]
			var type: String
			if Bosses.is_boss_planet(p.id):
				type = "warlord"
			elif typing:
				type = "defend" if prev == "minefield" else "minefield"
			elif si == 0 and pi == 0:
				type = "defend"
			else:
				var pid: String = p.id
				var ranked := Js.sorted(Array(PLANET_MISSIONS),
					func(a, b): return Names.stable_hash("%s:%s" % [pid, a]) - Names.stable_hash("%s:%s" % [pid, b]))
				type = "ace"
				for t in ranked:
					if t != prev and (t != "defend" or defends < max_defend):
						type = t
						break
			if type == "defend":
				defends += 1
			_assignments[p.id] = type
			prev = type


## The mission of a planet: "warlord" on the boss planet, else deterministic from the id ("defend" for unknown ids).
static func mission_for(planet_id: String) -> String:
	if _assignments.has(planet_id):
		return _assignments[planet_id]
	var sector = Content.sector_of_planet(planet_id)
	if sector == null:
		return "defend"
	_assign_sector(sector.id)
	return _assignments.get(planet_id, "defend")


## Domes stand on the planet (defend, rescue, ace, warlord); convoy and minefield have none.
static func has_domes(type: String) -> bool:
	return type != "convoy" and type != "minefield"


## Where the freighter should be at a mission progress 0..1.
static func freighter_target_x(progress: float) -> float:
	return FREIGHTER_START_X + (FREIGHTER_HOLD_X - FREIGHTER_START_X) * minf(1.0, maxf(0.0, progress))


## Pods needed to win: half of them, rounded up.
static func pods_needed(total: int) -> int:
	return int(ceilf(total / 2.0))


## Pod k (0-based) of a wave spawns once this share of the wave's queue has spawned.
static func pod_spawn_share(k: int) -> float:
	return (k + 1) / (PODS_PER_WAVE + 1.5)


static func chain_mine_chance(wave: int) -> float:
	return CHAIN_MINE_CHANCE[mini(maxi(1, wave), CHAIN_MINE_CHANCE.size()) - 1]


## Rough difficulty of a problem (bigger numbers, an unknown operand): the ace takes the hardest.
static func fact_difficulty(f: Dictionary) -> float:
	return absf(f.result) + absf(f.a) + absf(f.b) + (0.0 if f.unknown == "result" else 20.0) \
		+ (10.0 if (f.op == "mul" or f.op == "div") else 0.0)


## The ace's call sign, stable for a planet.
static func ace_name_for(planet_id: String) -> String:
	for i in 20:
		var name = Names.name_from_seed(Names.stable_hash("ace:%s#%d" % [planet_id, i]))
		if name != null:
			return name
	return "Vex"
