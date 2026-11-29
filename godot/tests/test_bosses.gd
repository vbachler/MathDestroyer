extends TestCase
## Port of tests/bosses.test.ts (the core part; "boss art fallback" tests src/fx/assets and belongs to
## the scripts/fx port).


func _boss_planet() -> String:
	return Bosses.boss_planet_of_sector("add-5")


func cfg(planet_id: String, over: Dictionary = {}) -> Dictionary:
	var c := {
		"planet_id": planet_id, "total_waves": Battle.MISSION_WAVES, "stats": {}, "planets": {}, "modules": {"hull": 3},
		"now": NOW, "seed": 1, "speed_scale": 1,
	}
	c.merge(over, true)
	return c


static func answer(sim: BattleSim, n: Variant) -> Array:
	for ch in str(absi(int(n))):
		sim.type_digit(int(ch))
	if n < 0:
		sim.toggle_sign()
	return sim.submit()


## A sim at the start of the boss fight (intro done).
func boss_fight(planet_id: String = "", over: Dictionary = {}) -> BattleSim:
	var sim := BattleSim.new(cfg(planet_id if planet_id != "" else _boss_planet(), over))
	sim.skip_to_wave(Battle.MISSION_WAVES)
	sim.update(16)
	sim.end_boss_intro()
	return sim


## Steps `ms` in 50 ms steps, removing every escort so only the boss acts.
static func step_alone(sim: BattleSim, ms: float) -> Array:
	var ev: Array = []
	var t := 0.0
	while t < ms:
		ev.append_array(sim.update(50))
		sim.state.enemies.clear()
		t += 50
	return ev


static func types(ev: Array) -> Array:
	return ev.map(func(e): return e.type)


static func find(ev: Array, type: String) -> Variant:
	for e in ev:
		if e.type == type:
			return e
	return null


## Answers boss targets until `done` is true; returns every event.
static func hit_until(sim: BattleSim, done: Callable) -> Array:
	var ev: Array = []
	for i in 100:
		if done.call():
			break
		sim.state.enemies.clear()
		var t: Dictionary = sim.boss_targets()[0]
		ev.append_array(answer(sim, t.fact.answer))
	return ev


# ---------------------------------------------------------------- boss planets and definitions

func test_one_boss_planet_per_non_typing_sector_the_last_planet_of_its_last_system_the_core_hosts_the_final_boss() -> void:
	for s in Content.sectors():
		var planets := Content.planets_of_sector(s.id)
		var boss: Array = planets.filter(func(p): return Bosses.is_boss_planet(p.id))
		if s.skill == "typing":
			eq(boss, [], s.id)
			is_null(Bosses.boss_planet_of_sector(s.id))
			continue
		eq(boss.map(func(p): return p.id), [planets[planets.size() - 1].id], s.id)
		eq(boss[0].system_id, s.systems[s.systems.size() - 1].id)
	eq(Bosses.boss_planet_of_sector("core"), Content.CORE_PLANET_ID)
	eq(Bosses.boss_planets().size(), Content.sectors().filter(func(s): return s.skill != "typing").size())
	eq(Content.planets().filter(func(p): return Bosses.is_boss_planet(p.id)).size(), Bosses.boss_planets().size())
	is_null(Bosses.boss_for(Content.planets_of_sector("add-5")[0].id))
	is_null(Bosses.boss_for("nope"))


func test_tiers_by_index_within_the_faction_the_final_boss_is_tier_6() -> void:
	var tier := func(sector: String): return Bosses.boss_for(Bosses.boss_planet_of_sector(sector)).tier
	eq(["add-5", "add-10", "add-15", "add-50", "add-100"].map(tier), [1, 2, 3, 4, 5])
	eq(["sub-5", "sub-100", "neg-10"].map(tier), [1, 5, 6])
	eq(["mul-a", "mul-d", "miss-add"].map(tier), [1, 4, 5])
	eq(["div-a", "div-d"].map(tier), [1, 4])
	var final = Bosses.boss_for(Content.CORE_PLANET_ID)
	eq(final.faction, "final")
	eq(final.tier, Bosses.FINAL_BOSS_TIER)
	eq(Bosses.boss_for(Bosses.boss_planet_of_sector("sub-10")).faction, "hive")


func test_definition_formulas() -> void:
	eq(Bosses.boss_for(_boss_planet()), {
		"id": "boss:add-5", "faction": "raider", "tier": 1, "name_key": "battle.boss.raider.name",
		"generators": 2, "chain": 2, "core_hp": 4, "enrage": false, "barrage_ms": 8100,
	})
	var t4: Dictionary = Bosses.boss_for(Bosses.boss_planet_of_sector("add-50"))
	eq([t4.generators, t4.chain, t4.core_hp, t4.enrage, t4.barrage_ms], [4, 3, 7, true, 5400])
	var t5: Dictionary = Bosses.boss_for(Bosses.boss_planet_of_sector("add-100"), 1.25)
	eq([t5.generators, t5.chain, t5.core_hp, t5.barrage_ms], [4, 3, 8, 4500 / 1.25])
	var t2: Dictionary = Bosses.boss_for(Bosses.boss_planet_of_sector("add-10"))
	eq([t2.generators, t2.chain, t2.core_hp, t2.enrage], [3, 2, 5, true])


# ---------------------------------------------------------------- boss fight in the battle sim

func test_waves_1_2_are_normal_the_last_wave_opens_the_boss_intro_which_waits_for_end_boss_intro() -> void:
	var sim := BattleSim.new(cfg(_boss_planet()))
	eq(sim.is_boss_wave(), false)
	no(types(sim.update(5000)).has("bossIntro"))
	sim.skip_to_wave(2)
	no(types(sim.update(5000)).has("bossIntro"))
	sim.skip_to_wave(3)
	eq(sim.is_boss_wave(), true)
	eq(types(sim.update(16)), ["bossIntro"])
	eq(sim.state.phase, "bossIntro")
	eq(sim.state.boss.phase, "intro")
	eq(sim.update(10_000), [])
	eq(sim.state.enemies, [])
	eq(sim.end_boss_intro(), [{"type": "bossIntroEnd"}])
	eq(sim.end_boss_intro(), [])
	var b: Dictionary = sim.state.boss
	eq(sim.state.phase, "spawning")
	eq(b.phase, "shields")
	eq(b.generators.size(), 2)
	ok(b.generators.all(func(g): return g.y == Battle.BOSS_Y and g.hp == 2 and g.max_hp == 2))
	ne(b.generators[0].fact.id, b.generators[1].fact.id)
	# A normal planet never gets a boss.
	var plain := BattleSim.new(cfg(Content.planets_of_sector("add-5")[0].id))
	plain.skip_to_wave(3)
	no(types(plain.update(3000)).has("bossIntro"))


func test_generators_generator_hit_per_problem_generator_down_on_the_last_then_the_core_scoring_and_records() -> void:
	var sim := boss_fight()
	var s := sim.state
	var g: Dictionary = s.boss.generators[0]
	var first: Dictionary = g.fact
	var score: int = s.score
	var nrec := sim.records.size()
	var hit = find(answer(sim, first.answer), "generatorHit")
	if not not_null(hit, "generatorHit"):
		return
	ok(is_same(hit.target, g))
	eq(hit.hp_left, 1)
	ne(g.fact.id, first.id)
	eq(s.score - score, hit.points)
	eq(hit.points, 15)   # normal kill points: 10 + fast 5 + streak 0
	eq(sim.records.size(), nrec + 1)
	eq(sim.records[-1].fact_id, first.stat_id)

	var down = find(answer(sim, g.fact.answer), "generatorDown")
	if not not_null(down, "generatorDown"):
		return
	eq(g.hp, 0)
	eq(down.points, 10 + 5 + 1 + Bosses.GENERATOR_DOWN_POINTS)
	eq(sim.boss_targets().size(), 1)

	var ev := hit_until(sim, func(): return s.boss.phase == "core")
	var core = find(ev, "bossCore")
	if not not_null(core, "bossCore"):
		return
	eq(core.target.hp, 4)
	eq(sim.boss_targets().size(), 1)
	ok(is_same(sim.boss_targets()[0], core.target))
	ok(core.target.fact.answer is int or core.target.fact.answer is float)


func test_core_boss_hit_per_answer_2x_points_defeat_bonus_boss_defeated_then_won_no_enrage_at_tier_1() -> void:
	var sim := boss_fight()
	var s := sim.state
	hit_until(sim, func(): return s.boss.phase == "core")
	var core: Dictionary = s.boss.core
	var streak: int = s.streak
	var score: int = s.score
	var hit = find(answer(sim, core.fact.answer), "bossHit")
	if not not_null(hit, "bossHit"):
		return
	eq(hit.hp_left, 3)
	eq(hit.points, Bosses.CORE_HIT_MULT * (10 + 5 + mini(streak, 20)))
	eq(s.score - score, hit.points)
	var rest := hit_until(sim, func(): return s.phase == "won")
	no(types(rest).has("bossEnrage"))
	eq(types(rest).slice(-3), ["bossHit", "bossDefeated", "won"])
	eq(find(rest, "bossDefeated").points, Bosses.BOSS_DEFEAT_POINTS_PER_TIER * 1)
	eq(s.boss.phase, "dead")
	eq(s.enemies, [])
	eq(sim.boss_targets(), [])


func test_enrage_at_half_core_hp_event_once_faster_barrage_and_escorts() -> void:
	var sim := boss_fight(Bosses.boss_planet_of_sector("add-10"))   # tier 2: core 5
	var s := sim.state
	hit_until(sim, func(): return s.boss.phase == "core")
	var ev := hit_until(sim, func(): return s.boss.enraged)
	eq(types(ev).filter(func(t): return t == "bossEnrage").size(), 1)
	eq(s.boss.core.hp, 2)   # 5 -> 2 is the first value <= 2.5
	close(s.boss.barrage_timer_ms, s.boss.def.barrage_ms * Bosses.ENRAGE_FACTOR)
	no(types(hit_until(sim, func(): return s.phase == "won")).has("bossEnrage"))


func test_barrage_charge_after_barrage_ms_hull_hit_after_the_charge_answers_do_not_cancel_it_last_generator_and_core_hits_reset_it() -> void:
	var sim := boss_fight()
	var s := sim.state
	var b: Dictionary = s.boss
	var charge := Bosses.boss_charge_ms(1)
	var ev := step_alone(sim, b.def.barrage_ms - 100)
	no(types(ev).has("bossCharge"))
	ev = step_alone(sim, 150)
	ok(types(ev).has("bossCharge"))
	eq(b.charging, true)
	ev = step_alone(sim, charge - 200)
	no(types(ev).has("bossBarrage"))
	# Answering a generator problem during the charge does not cancel it.
	answer(sim, b.generators[0].fact.answer)
	eq(b.charging, true)
	ev = step_alone(sim, 300)
	eq(ev.filter(func(e): return e.type == "bossBarrage"), [{"type": "bossBarrage", "hull": Battle.HULL_MAX - 1}])
	eq(s.hull, Battle.HULL_MAX - 1)
	eq(b.charging, false)

	# Charging again; destroying the last generator resets the charge.
	step_alone(sim, b.def.barrage_ms + 500)
	eq(b.charging, true)
	hit_until(sim, func(): return b.phase == "core")
	eq(b.charging, false)
	eq(b.charge, 0)
	eq(b.barrage_timer_ms, b.def.barrage_ms)

	# A core hit resets it too.
	step_alone(sim, b.def.barrage_ms + 500)
	eq(b.charging, true)
	answer(sim, b.core.fact.answer)
	eq(b.charging, false)
	eq(b.barrage_timer_ms, b.def.barrage_ms)
	eq(s.hull, Battle.HULL_MAX - 1)


func test_barrage_at_hull_0_breach_and_boarding_repelled_resets_the_charge_lost_ends_the_mission() -> void:
	var sim := boss_fight()
	var s := sim.state
	var b: Dictionary = s.boss
	s.hull = 1
	var ev := step_alone(sim, b.def.barrage_ms + Bosses.boss_charge_ms(1) + 200)
	eq(types(ev).slice(-2), ["bossBarrage", "breach"])
	eq(s.phase, "boarding")
	sim.resolve_boarding({"repelled": true, "records": [], "kills": 0})
	eq(s.phase, "spawning")
	eq(s.hull, Battle.HULL_MAX)
	eq(b.charging, false)
	s.hull = 1
	step_alone(sim, b.def.barrage_ms + Bosses.boss_charge_ms(1) + 200)
	eq(sim.resolve_boarding({"repelled": false, "records": [], "kills": 0}), [{"type": "lost"}])
	eq(s.phase, "lost")


func test_escorts_from_the_wave_queue_at_1_6x_the_spawn_interval_one_fewer_alive_impacts_as_usual() -> void:
	var sim := boss_fight()
	var s := sim.state
	var spawns: Array = []
	var max_seen := 0
	var t := 0
	while t < 40_000 and s.phase == "spawning":
		for e in sim.update(50):
			if e.type == "spawn":
				spawns.append(s.time_ms)
		for e in s.enemies:
			e.speed = 0.0   # they stay on the field
		if s.boss != null:
			s.boss.barrage_timer_ms = 1e9
		max_seen = maxi(max_seen, s.enemies.size())
		t += 50
	var interval := Battle.spawn_interval_ms(3) * Bosses.BOSS_ESCORT_INTERVAL
	ge(spawns[1] - spawns[0], interval - 50)
	le(spawns[1] - spawns[0], interval + 50)
	eq(max_seen, Battle.max_alive(1) - 1)
	eq(s.phase, "spawning")   # a full field of escorts does not end the wave

	# An escort reaching a dome works as today.
	var fight := boss_fight()
	step_alone(fight, Battle.WAVE_START_DELAY_MS - 100)
	var ev := fight.update(200)
	var escort: Dictionary = fight.state.enemies[0]
	ok(types(ev).has("spawn"))
	escort.y = float(Battle.IMPACT_Y)
	var after := types(fight.update(16))
	ok(after.has("impact") and after.has("explainStart"), str(after))


func test_escorts_are_answered_before_boss_targets_when_lower_generator_answers_are_recorded_for_mastery() -> void:
	var sim := boss_fight()
	var s := sim.state
	var t := 0
	while t < 4000 and s.enemies.is_empty():
		sim.update(50)
		t += 50
	var escort: Dictionary = s.enemies[0]
	var g: Dictionary = sim.boss_targets()[0]
	escort.y = float(Battle.BOSS_Y + 10)
	# Give both the same answer: the lower escort takes it.
	var f: Dictionary = g.fact.duplicate()
	f.answer = escort.fact.answer
	g.fact = f
	ok(types(answer(sim, escort.fact.answer)).has("kill"))
	eq(g.hp, g.max_hp)


func test_the_boss_wave_does_not_end_when_the_queue_is_used() -> void:
	var sim := boss_fight()
	var s := sim.state
	var t := 0
	while t < 120_000 and s.phase == "spawning":
		sim.update(50)
		for e in s.enemies.duplicate():
			answer(sim, e.fact.answer)
		if s.boss != null:
			s.boss.barrage_timer_ms = 1e9
		t += 50
	eq(sim.remaining_to_spawn(), 0)
	eq(s.phase, "spawning")
	eq(s.boss.phase, "shields")


# ---------------------------------------------------------------- boss save and credits

func test_bosses_defeated_empty_by_default_and_for_older_saves_strings_kept() -> void:
	eq(Save.default_save().bosses_defeated, [])
	eq(Save.migrate({"version": 1}).bosses_defeated, [])
	eq(Save.migrate({"version": 1, "bossesDefeated": ["boss:add-5", 4, "boss:add-5", "boss:sub-5"]}).bosses_defeated,
		["boss:add-5", "boss:sub-5"])


func test_apply_mission_adds_a_won_boss_once_a_lost_fight_adds_nothing() -> void:
	var base := {"planet_id": _boss_planet(), "records": [], "credits": 0, "score": 0, "accuracy": 1, "now": NOW,
		"boss_id": "boss:add-5"}
	var merged := func(over: Dictionary) -> Dictionary:
		var a := base.duplicate()
		a.merge(over, true)
		return a
	eq(Save.apply_mission(Save.default_save(), merged.call({"won": false})).bosses_defeated, [])
	var won := Save.apply_mission(Save.default_save(), merged.call({"won": true}))
	eq(won.bosses_defeated, ["boss:add-5"])
	eq(Save.apply_mission(won, merged.call({"won": true})).bosses_defeated, ["boss:add-5"])
	eq(Save.apply_mission(won, merged.call({"won": true, "boss_id": null})).bosses_defeated, ["boss:add-5"])


func test_a_boss_win_pays_3x_a_normal_win() -> void:
	var args := {"score": 900, "won": true, "domes_standing": 3, "salvage_tier": 1}
	var merged := func(over: Dictionary) -> Dictionary:
		var a := args.duplicate()
		a.merge(over, true)
		return a
	eq(Economy.mission_credits(merged.call({"boss_win": true})), Economy.mission_credits(args) * Bosses.BOSS_CREDITS_MULT)
	eq(Economy.mission_credits(merged.call({"won": false, "boss_win": true})), Economy.mission_credits(merged.call({"won": false})))
