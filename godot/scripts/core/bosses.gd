class_name Bosses
## Port of src/core/bosses.ts (ARCHITECTURE.md "v11: bosses"). Every non-typing sector has one boss
## planet: the last planet of its last system; the core sector's only planet hosts the final boss.
## BossFaction = Faction | "final".
## BossDef = {id ("boss:<sector>"), faction, tier, name_key, generators, chain, core_hp, enrage, barrage_ms}

const BOSS_FACTIONS: Array[String] = ["raider", "hive", "machine", "void", "final"]

const FINAL_BOSS_TIER := 6
## Charge time of a barrage at speedScale 1.
const BOSS_CHARGE_MS := 2500
## Escort spawn interval = spawn_interval_ms(wave) times this.
const BOSS_ESCORT_INTERVAL := 1.6
## Enrage: barrage and escort intervals times this.
const ENRAGE_FACTOR := 0.6
## Score: bonus for a destroyed generator, core hit multiplier, defeat bonus per tier.
const GENERATOR_DOWN_POINTS := 50
const CORE_HIT_MULT := 2
const BOSS_DEFEAT_POINTS_PER_TIER := 200
## Credits of a boss win: this many times a normal win.
const BOSS_CREDITS_MULT := 3


static func boss_generators(tier: int) -> int:
	return mini(2 + int(floorf(tier / 2.0)), 4)


static func boss_chain(tier: int) -> int:
	return 3 if tier >= 4 else 2


static func boss_core_hp(tier: int) -> int:
	return 3 + tier


static func boss_barrage_ms(tier: int, speed_scale: float = 1.0) -> float:
	return maxf(4500.0, 9000.0 - 900.0 * tier) / speed_scale


static func boss_charge_ms(speed_scale: float = 1.0) -> float:
	return BOSS_CHARGE_MS / speed_scale


## Boss planet of a sector (null for typing sectors and unknown ids).
static func boss_planet_of_sector(sector_id: String) -> Variant:
	var sector = Content.sector_by_id(sector_id)
	if sector == null or sector.skill == "typing":
		return null
	if sector.id == Content.CORE_SECTOR_ID:
		return Content.CORE_PLANET_ID
	if sector.systems.is_empty():
		return null
	var last: Dictionary = sector.systems[sector.systems.size() - 1]
	if last.planets.is_empty():
		return null
	return last.planets[last.planets.size() - 1].id


static func is_boss_planet(planet_id: String) -> bool:
	var sector = Content.sector_of_planet(planet_id)
	return sector != null and boss_planet_of_sector(sector.id) == planet_id


## Tier of a sector's boss: its index among the faction's boss sectors (galaxy order), 1-based.
static func _tier_of(sector_id: String) -> int:
	if sector_id == Content.CORE_SECTOR_ID:
		return FINAL_BOSS_TIER
	var faction := Enemies.faction_for_sector(sector_id)
	var i := 0
	for s in Content.sectors():
		if s.id == Content.CORE_SECTOR_ID or s.skill == "typing" or Enemies.faction_for_sector(s.id) != faction:
			continue
		if s.id == sector_id:
			return i + 1
		i += 1
	return 0


## The boss of a boss planet (null for any other planet).
static func boss_for(planet_id: String, speed_scale: Variant = 1.0) -> Variant:
	if not is_boss_planet(planet_id):
		return null
	var sector = Content.sector_of_planet(planet_id)
	if sector == null:
		return null
	var scale: float = speed_scale if Js.is_finite_num(speed_scale) and speed_scale > 0 else 1.0
	var faction: String = "final" if sector.id == Content.CORE_SECTOR_ID else Enemies.faction_for_sector(sector.id)
	var tier := _tier_of(sector.id)
	return {
		"id": "boss:" + sector.id,
		"faction": faction,
		"tier": tier,
		"name_key": "battle.boss.%s.name" % faction,
		"generators": boss_generators(tier),
		"chain": boss_chain(tier),
		"core_hp": boss_core_hp(tier),
		"enrage": tier >= 2,
		"barrage_ms": boss_barrage_ms(tier, scale),
	}


## Every boss planet, in galaxy order.
static func boss_planets() -> Array:
	var out: Array = []
	for s in Content.sectors():
		var p = boss_planet_of_sector(s.id)
		if p != null:
			out.append(p)
	return out
