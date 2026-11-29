class_name Enemies
## Port of src/core/enemies.ts: enemy factions and classes (ARCHITECTURE.md "v10: progression").
## Faction = "raider" | "hive" | "machine" | "void"; EnemyClass = "scout" | "gunship" | "frigate" | "drone" | "carrier".
## ClassDef = {hp, size, speed, armed: "wave" | "always" | "never", points, unlock: sector id or null}

const FACTIONS: Array[String] = ["raider", "hive", "machine", "void"]
const ENEMY_CLASSES: Array[String] = ["scout", "gunship", "frigate", "drone", "carrier"]

const CLASS_DEFS := {
	"scout": {"hp": 1, "size": 1, "speed": 1, "armed": "wave", "points": 1, "unlock": null},
	"gunship": {"hp": 1, "size": 1.35, "speed": 0.85, "armed": "always", "points": 2, "unlock": "add-10"},
	"frigate": {"hp": 2, "size": 1.7, "speed": 0.7, "armed": "wave", "points": 3, "unlock": "sub-5"},
	"drone": {"hp": 1, "size": 0.6, "speed": 1.45, "armed": "never", "points": 0.5, "unlock": "mul-a"},
	"carrier": {"hp": 3, "size": 2.1, "speed": 0.55, "armed": "never", "points": 5, "unlock": "div-a"},
}

## Drones spawn as a swarm of this many, in the same lane, SWARM_GAP_MS apart.
const SWARM_SIZE := 3
const SWARM_GAP_MS := 450
## Lanes (indices into LANE_X) of the big hulls, so they fit on screen: the two centre lanes.
const HEAVY_LANES: Array[int] = [2, 3]
## Classes limited to one alive at a time.
const SINGLE_ALIVE: Array[String] = ["frigate", "carrier"]
## Share of scouts by wave (index 0 = wave 1); later waves use the last value.
const SCOUT_SHARE: Array[float] = [0.8, 0.6, 0.45]

const FACTION_BY_SKILL := {
	"typing": "raider", "addition": "raider",
	"subtraction": "hive", "negatives": "hive",
	"multiplication": "machine", "missing": "machine",
	"division": "void", "mixed": "void",
}

## Contacts every player has already met (today's raider scouts).
const INITIAL_CONTACTS: Array[String] = ["raider:scout"]


static func faction_for_skill(skill: String) -> String:
	return FACTION_BY_SKILL.get(skill, "raider")


## Faction of a sector by its skill ("raider" for an unknown id).
static func faction_for_sector(sector_id: String) -> String:
	var s = Content.sector_by_id(sector_id)
	return faction_for_skill(s.skill) if s != null else "raider"


static func _sector_order(id: String) -> int:
	var sectors := Content.sectors()
	for i in sectors.size():
		if sectors[i].id == id:
			return i
	return -1


## Classes that can appear in a sector, in ENEMY_CLASSES order: typing sectors scouts only, the
## core everything, else every class whose unlock sector is not later in galaxy order.
static func unlocked_classes(sector_id: String) -> Array:
	var sector = Content.sector_by_id(sector_id)
	if sector == null or sector.skill == "typing":
		return ["scout"]
	if sector.id == Content.CORE_SECTOR_ID:
		return Array(ENEMY_CLASSES)
	var idx := _sector_order(sector.id)
	var out: Array = []
	for c in ENEMY_CLASSES:
		var u = CLASS_DEFS[c].unlock
		if u == null or _sector_order(u) <= idx:
			out.append(c)
	return out


static func scout_share(wave: int) -> float:
	return SCOUT_SHARE[mini(maxi(1, wave), SCOUT_SHARE.size()) - 1]


## Class of the next spawn: scouts with scout_share(wave), the rest split evenly over the unlocked
## non-scout classes. Draws nothing from the Rng when only scouts are unlocked.
static func class_for_spawn(rng: Rng, wave: int, unlocked: Array) -> String:
	var others: Array = unlocked.filter(func(c): return c != "scout")
	if others.is_empty():
		return "scout"
	var share := scout_share(wave)
	var r := rng.next()
	if r < share:
		return "scout"
	var i := int(floorf(((r - share) / (1.0 - share)) * others.size()))
	return others[mini(others.size() - 1, i)]


## Points of the destroying hit: base points times the class multiplier, at least 1.
static func class_points(cls: String, base: float) -> int:
	return maxi(1, Js.round(base * CLASS_DEFS[cls].points))


## Save key of a met enemy type, e.g. "hive:frigate".
static func contact_key(faction: String, cls: String) -> String:
	return "%s:%s" % [faction, cls]
