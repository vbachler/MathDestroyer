extends TestCase
## Port of tests/enemies.test.ts (the core part; "faction ship art" tests src/fx/assets and belongs to
## the scripts/fx port).


func cfg(planet_id: String, over: Dictionary = {}) -> Dictionary:
	var c := {
		"planet_id": planet_id, "total_waves": Battle.MISSION_WAVES, "stats": {}, "planets": {}, "modules": {"hull": 3},
		"now": NOW, "seed": 1, "speed_scale": 1,
	}
	c.merge(over, true)
	return c


static func _like(actual: Variant, partial: Dictionary) -> bool:
	for k in partial.keys():
		if not actual.has(k) or not deep_eq(actual[k], partial[k]):
			return false
	return true


func like(actual: Variant, partial: Dictionary, msg: String = "") -> bool:
	if actual is Dictionary and _like(actual, partial):
		return true
	fail("%sexpected %s to match %s" % ["" if msg == "" else msg + ": ", show(actual), show(partial)])
	return false


## Makes `e` the lowest enemy, so an answer shared with another enemy goes to it.
static func lowest(sim: BattleSim, e: Dictionary) -> void:
	var y: float = e.y
	for o in sim.state.enemies:
		if o.id != e.id:
			y = maxf(y, o.y + 1)
	e.y = y


static func answer(sim: BattleSim, n: Variant) -> Array:
	for ch in str(absi(int(n))):
		sim.type_digit(int(ch))
	if n < 0:
		sim.toggle_sign()
	return sim.submit()


## Plays until an enemy of `cls` spawns (answering every other enemy so the domes hold) and returns
## {sim, enemy}; tries seeds until one shows the class.
func sim_with(planet_id: String, cls: String, over: Dictionary = {}) -> Dictionary:
	for seed in range(1, 40):
		var o := over.duplicate()
		o["seed"] = seed
		var sim := BattleSim.new(cfg(planet_id, o))
		for i in 6000:
			var p: String = sim.state.phase
			if p == "waveCleared":
				sim.next_wave()
				continue
			if p == "won" or p == "lost":
				break
			if p == "contact":
				sim.end_contact()
				continue
			for ev in sim.update(16):
				if ev.type == "spawn" and ev.enemy.cls == cls and ev.launched_by == null:
					return {"sim": sim, "enemy": ev.enemy}
			if sim.state.phase != "spawning":
				continue
			for e in sim.state.enemies:
				if e.y > 300 and e.cls != cls:
					answer(sim, e.fact.answer)
					break
	fail("no %s in %s" % [cls, planet_id])
	return {}


func test_factions_by_skill() -> void:
	eq(Enemies.faction_for_sector("type-1"), "raider")
	eq(Enemies.faction_for_sector("add-50"), "raider")
	eq(Enemies.faction_for_sector("sub-10"), "hive")
	eq(Enemies.faction_for_sector("neg-20"), "hive")
	eq(Enemies.faction_for_sector("mul-b"), "machine")
	eq(Enemies.faction_for_sector("miss-div"), "machine")
	eq(Enemies.faction_for_sector("div-c"), "void")
	eq(Enemies.faction_for_sector("core"), "void")


func test_unlock_order_follows_the_galaxy_order_typing_is_scouts_only_the_core_has_everything() -> void:
	eq(Enemies.unlocked_classes("type-3"), ["scout"])
	eq(Enemies.unlocked_classes("add-5"), ["scout"])
	eq(Enemies.unlocked_classes("add-10"), ["scout", "gunship"])
	eq(Enemies.unlocked_classes("add-100"), ["scout", "gunship"])
	eq(Enemies.unlocked_classes("sub-5"), ["scout", "gunship", "frigate"])
	eq(Enemies.unlocked_classes("mul-a"), ["scout", "gunship", "frigate", "drone"])
	eq(Enemies.unlocked_classes("div-a"), Array(Enemies.ENEMY_CLASSES))
	eq(Enemies.unlocked_classes("neg-10"), Array(Enemies.ENEMY_CLASSES))
	eq(Enemies.unlocked_classes("core"), Array(Enemies.ENEMY_CLASSES))
	eq(Enemies.unlocked_classes("nope"), ["scout"])


func test_wave_composition_80_60_45_percent_scouts_the_rest_even_no_draw_when_only_scouts() -> void:
	var all := Array(Enemies.ENEMY_CLASSES)
	for pair in [[1, 0.8], [2, 0.6], [3, 0.45], [5, 0.45]]:
		var wave: int = pair[0]
		var share: float = pair[1]
		var rng := Rng.new(wave * 7)
		var counts := {}
		var n := 20000
		for i in n:
			var c := Enemies.class_for_spawn(rng, wave, all)
			counts[c] = counts.get(c, 0) + 1
		close(float(counts.scout) / n, share, 1)
		for c in all.slice(1):
			close(float(counts.get(c, 0)) / n, (1 - share) / 4, 1, c)
	var a := Rng.new(5)
	var b := Rng.new(5)
	eq(Enemies.class_for_spawn(a, 3, ["scout"]), "scout")
	eq(a.next(), b.next())
	var seq := func(seed: int) -> Array:
		var r := Rng.new(seed)
		var out: Array = []
		for i in 30:
			out.append(Enemies.class_for_spawn(r, 2, all))
		return out
	eq(seq.call(9), seq.call(9))


func test_points_class_multiplier_at_least_1() -> void:
	eq(Enemies.class_points("scout", 12), 12)
	eq(Enemies.class_points("gunship", 12), 24)
	eq(Enemies.class_points("carrier", 10), 50)
	eq(Enemies.class_points("drone", 1), 1)
	eq(Enemies.class_points("drone", 15), 8)


func test_enemies_carry_class_faction_hp_and_size_early_sectors_stay_raider_scouts() -> void:
	var sim := BattleSim.new(cfg(planet_ids("add-5")[0]))
	var spawns: Array = []
	for i in 3000:
		if spawns.size() >= 8:
			break
		for ev in sim.update(16):
			if ev.type == "spawn":
				spawns.append(ev.enemy)
		for e in sim.state.enemies:
			if e.y > 200:
				answer(sim, e.fact.answer)
				break
	eq(spawns.size(), 8)
	for e in spawns:
		like(e, {"cls": "scout", "faction": "raider", "hp": 1, "max_hp": 1, "size": 1})


func test_gunships_are_always_armed_except_a_first_enemy_and_use_1_35_size() -> void:
	var r := sim_with(planet_ids("add-10")[0], "gunship")
	var enemy: Dictionary = r.enemy
	eq(enemy.faction, "raider")
	eq(enemy.size, Enemies.CLASS_DEFS.gunship.size)
	if enemy.id > 1:
		eq(enemy.armed, true)


func test_multi_hp_armor_hit_with_the_next_problem_records_and_score_per_problem_class_bonus_on_the_kill() -> void:
	var r := sim_with(planet_ids("sub-5")[2], "frigate")
	var sim: BattleSim = r.sim
	var enemy: Dictionary = r.enemy
	like(enemy, {"faction": "hive", "hp": 2, "max_hp": 2, "size": 1.7})
	has(Array(Enemies.HEAVY_LANES), enemy.lane)
	var first: Dictionary = enemy.fact
	var nrec := sim.records.size()
	var score: int = sim.state.score
	var streak: int = sim.state.streak
	var kills: int = sim.state.kills
	lowest(sim, enemy)
	var hit = null
	for e in answer(sim, first.answer):
		if e.type == "armorHit" and e.enemy.id == enemy.id:
			hit = e
	if not not_null(hit, "armorHit"):
		return
	eq(hit.hp_left, 1)
	eq(hit.by_turret, false)
	eq(enemy.hp, 1)
	ne(enemy.fact.id, first.id)
	ok(sim.state.enemies.any(func(e): return is_same(e, enemy)))
	eq(sim.records.size(), nrec + 1)
	eq(sim.records[-1].fact_id, first.stat_id)
	eq(sim.state.score, score + hit.points)
	eq(sim.state.streak, streak + 1)
	eq(sim.state.kills, kills)
	eq(sim.state.enemies.filter(func(e): return e.fact.id == enemy.fact.id).size(), 1)

	var second: Dictionary = enemy.fact
	lowest(sim, enemy)
	var kill = null
	for e in answer(sim, second.answer):
		if e.type == "kill" and e.enemy.id == enemy.id:
			kill = e
	if not not_null(kill, "kill"):
		return
	no(sim.state.enemies.any(func(e): return is_same(e, enemy)))
	eq(sim.records.size(), nrec + 2)
	eq(sim.records[-1].fact_id, second.stat_id)
	eq(sim.state.kills, kills + 1)
	eq(kill.points % 3, 0)


func test_at_most_one_frigate_and_one_carrier_alive() -> void:
	for pid in [Content.CORE_PLANET_ID, planet_ids("div-a")[0]]:
		for seed in range(1, 4):
			var sim := BattleSim.new(cfg(pid, {"seed": seed, "density": 1.25}))
			for i in 8000:
				var p: String = sim.state.phase
				if p == "waveCleared":
					sim.next_wave()
					continue
				if p == "won" or p == "lost":
					break
				for ev in sim.update(20):
					if ev.type != "spawn" or ev.launched_by != null:
						continue
					# Nothing spawns into the lane of a living big hull (it would catch up and overlap).
					var big: Array = sim.state.enemies.filter(func(e): return e.id != ev.enemy.id and e.lane == ev.enemy.lane \
						and (e.cls == "frigate" or e.cls == "carrier"))
					eq(big, [])
				for c in ["frigate", "carrier"]:
					le(sim.state.enemies.filter(func(e): return e.cls == c and e.hp > 0).size(), 1)
				for e in sim.state.enemies:
					if e.y > 420:
						if sim.state.phase == "spawning":
							answer(sim, e.fact.answer)
						break


func test_drones_spawn_as_a_swarm_of_3_in_one_lane_450_ms_apart() -> void:
	var r := sim_with(planet_ids("mul-a")[0], "drone")
	var sim: BattleSim = r.sim
	var enemy: Dictionary = r.enemy
	like(enemy, {"faction": "machine", "hp": 1, "size": 0.6, "armed": false})
	var swarm: Array = [enemy]
	for t in range(0, 1200, 10):
		for ev in sim.update(10):
			if ev.type == "spawn" and ev.enemy.cls == "drone":
				swarm.append(ev.enemy)
	ge(swarm.size(), 3)
	var three := swarm.slice(0, 3)
	eq(three[1].lane, three[0].lane)
	eq(three[2].lane, three[0].lane)
	ge(three[1].spawned_at - three[0].spawned_at, Enemies.SWARM_GAP_MS)
	le(three[1].spawned_at - three[0].spawned_at, Enemies.SWARM_GAP_MS + 20)
	ge(three[2].spawned_at - three[1].spawned_at, Enemies.SWARM_GAP_MS)
	var ids := {}
	for e in three:
		ids[e.fact.id] = true
	eq(ids.size(), 3)


func test_a_carrier_launches_a_drone_in_a_neighbouring_lane_on_every_non_final_hit() -> void:
	var r := sim_with(planet_ids("div-a")[0], "carrier")
	var sim: BattleSim = r.sim
	var enemy: Dictionary = r.enemy
	like(enemy, {"faction": "void", "hp": 3, "max_hp": 3, "size": 2.1, "armed": false})
	for hp_left in [2, 1]:
		lowest(sim, enemy)
		var ev := answer(sim, enemy.fact.answer)
		var hit = null
		var launch = null
		for e in ev:
			if e.type == "armorHit" and hit == null:
				hit = e
			if e.type == "spawn" and launch == null:
				launch = e
		ok(hit != null and hit.hp_left == hp_left, "armorHit %d" % hp_left)
		if not not_null(launch, "launch"):
			return
		eq(launch.launched_by, enemy.id)
		eq(launch.enemy.cls, "drone")
		eq(absi(launch.enemy.lane - enemy.lane), 1)
		eq(launch.enemy.x, Battle.LANE_X[launch.enemy.lane])
		eq(launch.enemy.y, enemy.y)
		gt(launch.enemy.y, Battle.SPAWN_Y - 1)
	lowest(sim, enemy)
	var last := answer(sim, enemy.fact.answer)
	ok(last.any(func(e): return e.type == "kill" and e.enemy.id == enemy.id))
	no(last.any(func(e): return e.type == "spawn"))


func test_contact_phase_a_never_met_type_pauses_the_sim_until_end_contact_met_types_do_not() -> void:
	var sim := BattleSim.new(cfg(planet_ids("sub-5")[0], {"contacts": []}))
	var ev: Array = []
	for i in 500:
		if sim.state.phase != "spawning":
			break
		ev = sim.update(16)
	eq(sim.state.phase, "contact")
	var start = null
	for e in ev:
		if e.type == "contactStart":
			start = e
	if not not_null(start, "contactStart"):
		return
	eq(start.key, Enemies.contact_key("hive", start.enemy.cls))
	eq(sim.state.contact.key, start.key)
	var y: float = start.enemy.y
	var time: float = sim.state.time_ms
	eq(sim.update(2000), [])
	eq(start.enemy.y, y)
	eq(sim.state.time_ms, time)
	sim.type_digit(3)
	eq(sim.state.input, "")
	eq(sim.submit(), [])
	eq(sim.end_contact(), [{"type": "contactEnd"}])
	eq(sim.state.phase, "spawning")
	is_null(sim.state.contact)
	eq(sim.end_contact(), [])
	# The same type never opens a second card.
	var keys: Array = [start.key]
	for i in 4000:
		var p: String = sim.state.phase
		if p == "won" or p == "lost" or p == "waveCleared":
			break
		for e in sim.update(16):
			if e.type == "contactStart":
				keys.append(e.key)
		if sim.state.phase == "contact":
			sim.end_contact()
		for e in sim.state.enemies:
			if e.y > 300:
				if sim.state.phase == "spawning":
					answer(sim, e.fact.answer)
				break
	var unique := {}
	for k in keys:
		unique[k] = true
	eq(unique.size(), keys.size())


func test_no_contact_card_for_raider_scouts_for_met_types_or_when_contacts_are_omitted() -> void:
	var run := func(planet_id: String, contacts: Variant) -> int:
		var c := cfg(planet_id)
		if contacts != null:
			c["contacts"] = contacts
		var sim := BattleSim.new(c)
		var cards := 0
		for i in 1500:
			for e in sim.update(16):
				if e.type == "contactStart":
					cards += 1
			if sim.state.phase == "contact":
				sim.end_contact()
		return cards
	eq(run.call(planet_ids("type-1")[0], []), 0)
	eq(run.call(planet_ids("sub-5")[0], null), 0)
	eq(run.call(planet_ids("sub-5")[0], ["hive:scout", "hive:gunship", "hive:frigate"]), 0)


func test_save_contacts_default_and_migration_of_older_saves() -> void:
	eq(Save.default_save().contacts, ["raider:scout"])
	var old := Save.to_json_data(Save.default_save()).duplicate(true)
	old.erase("contacts")
	eq(Save.migrate(Save.parse_json(JSON.stringify(old))).contacts, ["raider:scout"])
	eq(Save.migrate({"version": 1, "contacts": ["hive:frigate", 3, "hive:frigate", null]}).contacts,
		["raider:scout", "hive:frigate"])
	eq(Save.migrate({"version": 1, "contacts": ["void:ark", "raider:scout"]}).contacts, ["void:ark", "raider:scout"])
	eq(Save.migrate({"version": 1, "contacts": "x"}).contacts, ["raider:scout"])
	var s := Save.add_contact(Save.default_save(), "hive:scout")
	eq(s.contacts, ["raider:scout", "hive:scout"])
	eq(Save.add_contact(s, "hive:scout").contacts, s.contacts)
