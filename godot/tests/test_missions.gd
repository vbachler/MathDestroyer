extends TestCase
## Port of tests/missions.test.ts

## A planet of the digits sector (type-1: every mission draws from 0..9); not a boss planet.
var DIGITS: String = planet_ids("type-1")[1]


func cfg(mission: Variant, over: Dictionary = {}) -> Dictionary:
	var c := {
		"planet_id": DIGITS, "total_waves": Battle.MISSION_WAVES, "stats": {}, "planets": {}, "modules": {}, "now": NOW,
		"seed": 7, "speed_scale": 1,
	}
	if mission != null:
		c["mission"] = mission
	c.merge(over, true)
	return c


static func types(ev: Array) -> Array:
	return ev.map(func(e): return e.type)


static func count(ev: Array, type: String) -> int:
	return ev.filter(func(e): return e.type == type).size()


static func find(ev: Array, type: String) -> Variant:
	for e in ev:
		if e.type == type:
			return e
	return null


static func answer(sim: BattleSim, n: Variant) -> Array:
	for ch in str(absi(int(n))):
		sim.type_digit(int(ch))
	if n < 0:
		sim.toggle_sign()
	return sim.submit()


## Plays a whole mission with a policy (target, is_pod) -> bool, 16 ms steps: waves continue without
## an upgrade, boardings are repelled, contact cards closed. Returns every event; stops at won / lost.
func play(sim: BattleSim, policy: Callable, max_ms: int = 900_000) -> Array:
	var all: Array = []
	var t := 0
	while t < max_ms:
		var s := sim.state
		if s.phase == "won" or s.phase == "lost":
			return all
		if s.phase == "waveCleared":
			all.append_array(sim.next_wave())
		elif s.phase == "boarding":
			all.append_array(sim.resolve_boarding({"repelled": true, "records": [], "kills": 0}))
		elif s.phase == "contact":
			all.append_array(sim.end_contact())
		elif s.phase == "bossIntro":
			all.append_array(sim.end_boss_intro())
		all.append_array(sim.update(16))
		for k in 8:
			if sim.state.phase != "spawning":
				break
			var pick = null
			for e in sim.state.enemies:
				if policy.call(e, false):
					pick = e
					break
			if pick == null:
				for p in sim.state.pods:
					if policy.call(p, true):
						pick = p
						break
			if pick == null:
				break
			all.append_array(answer(sim, pick.fact.answer))
		t += 16
	fail("mission did not end (phase %s)" % sim.state.phase)
	return all


static func ALL(_t, _pod) -> bool:
	return true


# ---------------------------------------------------------------- missionFor

func test_mission_for_is_deterministic_and_gives_the_warlord_to_every_boss_planet() -> void:
	for p in Content.planets():
		eq(Missions.mission_for(p.id), Missions.mission_for(p.id))
		eq(Missions.mission_for(p.id) == "warlord", Bosses.is_boss_planet(p.id), p.id)
	eq(Missions.mission_for("nope"), "defend")


func test_typing_sectors_only_defend_and_minefield_every_type_appears_in_the_galaxy() -> void:
	for s in Content.sectors_of_skill("typing"):
		for sys in s.systems:
			for p in sys.planets:
				has(Array(Missions.TYPING_MISSIONS), Missions.mission_for(p.id))
	var seen := {}
	for p in Content.planets():
		seen[Missions.mission_for(p.id)] = true
	for t in Missions.MISSION_TYPES:
		ok(seen.has(t), t)


func test_no_two_neighbouring_planets_of_a_system_share_a_type_defend_is_at_most_40_percent_of_a_sector() -> void:
	for sector in Content.sectors():
		var all := Content.planets_of_sector(sector.id)
		for sys in sector.systems:
			for i in range(1, sys.planets.size()):
				ne(Missions.mission_for(sys.planets[i].id), Missions.mission_for(sys.planets[i - 1].id), sys.planets[i].id)
		var defends := all.filter(func(p): return Missions.mission_for(p.id) == "defend").size()
		var share := 0.5 if sector.skill == "typing" else Missions.DEFEND_MAX_SHARE
		le(defends, floorf(share * all.size()), sector.id)


func test_domes_only_where_the_type_has_them_the_ace_has_a_stable_name() -> void:
	ok(Missions.has_domes("defend") and Missions.has_domes("rescue") and Missions.has_domes("ace") and Missions.has_domes("warlord"))
	no(Missions.has_domes("convoy") or Missions.has_domes("minefield"))
	eq(Missions.ace_name_for(DIGITS), Missions.ace_name_for(DIGITS))
	gt(Missions.ace_name_for(DIGITS).length(), 1)


# ---------------------------------------------------------------- mission config

func test_defaults_defend_on_a_normal_planet_warlord_on_a_boss_planet_a_forced_type_on_a_boss_planet_has_no_boss() -> void:
	eq(BattleSim.new(cfg(null)).state.mission, "defend")
	var boss_planet: String = Bosses.boss_planet_of_sector("add-5")
	var boss := BattleSim.new(cfg(null, {"planet_id": boss_planet}))
	eq(boss.state.mission, "warlord")
	not_null(boss.boss_definition())
	is_null(BattleSim.new(cfg("convoy", {"planet_id": boss_planet})).boss_definition())
	eq(BattleSim.new(cfg("warlord")).state.mission, "defend")


# ---------------------------------------------------------------- convoy

func test_convoy_the_freighter_crawls_right_speeds_off_after_wave_3_and_the_mission_is_won() -> void:
	var sim := BattleSim.new(cfg("convoy"))
	eq([sim.state.freighter.x, sim.state.freighter.hp], [Missions.FREIGHTER_START_X, Missions.FREIGHTER_HP])
	var ev := play(sim, ALL)
	var ty := types(ev)
	ok(ty.has("convoyLeaving"))
	eq(ty[-1], "won")
	lt(ty.find("convoyLeaving"), ty.rfind("won"))
	gt(find(ev, "convoyLeaving").points, 0)
	ok(sim.state.domes.all(func(d): return d.hp == d.max_hp))


func test_convoy_enemies_at_the_shot_line_hit_the_freighter_not_a_dome_at_hp_0_the_mission_is_lost() -> void:
	var sim := BattleSim.new(cfg("convoy"))
	var ev := play(sim, func(_t, _p): return false)
	var hits := ev.filter(func(e): return e.type == "freighterHit")
	eq(hits.size(), Missions.FREIGHTER_HP)
	for h in hits:
		eq(h.enemy.y, Missions.CONVOY_SHOT_Y)
	no(types(ev).has("impact"))
	eq(types(ev)[-1], "lost")
	eq(sim.state.freighter.hp, 0)


# ---------------------------------------------------------------- rescue

func test_rescue_answering_pods_tractors_them_in_all_saved_and_survived_is_won() -> void:
	var sim := BattleSim.new(cfg("rescue"))
	var ev := play(sim, ALL)
	var saved := ev.filter(func(e): return e.type == "podRescued")
	eq(saved.size(), Missions.PODS_PER_WAVE * Battle.MISSION_WAVES)
	for r in saved:
		ge(r.points, Missions.POD_POINTS + 10)
	var rs: Dictionary = sim.state.rescue
	eq([rs.saved, rs.lost, rs.total, rs.needed], [6, 0, 6, 3])
	eq(types(ev)[-1], "won")


func test_rescue_pods_left_alone_reach_the_far_edge_and_are_lost_under_half_saved_is_lost_at_the_end() -> void:
	var sim := BattleSim.new(cfg("rescue"))
	var ev := play(sim, func(_t, pod): return not pod)
	eq(count(ev, "podLost"), 6)
	eq(sim.state.rescue.lost, 6)
	eq(sim.domes_standing(), 4)
	eq(types(ev)[-1], "lost")


func test_rescue_half_the_pods_is_enough() -> void:
	var rescued := [0]
	var sim := BattleSim.new(cfg("rescue"))
	var policy := func(_t, pod) -> bool:
		if not pod:
			return true
		if rescued[0] >= 3:
			return false
		rescued[0] += 1
		return true
	var ev := play(sim, policy)
	eq(sim.state.rescue.saved, 3)
	eq(types(ev)[-1], "won")


# ---------------------------------------------------------------- minefield

func test_minefield_only_mines_spawn_never_armed_some_are_chain_mines_all_cleared_is_won() -> void:
	var sim := BattleSim.new(cfg("minefield"))
	var ev := play(sim, ALL)
	var spawns: Array = []
	for e in ev:
		if e.type == "spawn":
			spawns.append(e.enemy)
	gt(spawns.size(), 20)
	for e in spawns:
		eq([e.role, e.armed], ["mine", false])
	ok(spawns.any(func(e): return e.max_hp == 2))
	no(types(ev).has("shipHit"))
	eq(types(ev)[-1], "won")


func test_minefield_a_mine_reaching_the_bottom_blasts_the_hull_no_dome_hull_0_is_a_boarding() -> void:
	var sim := BattleSim.new(cfg("minefield"))
	var ev: Array = []
	var t := 0
	while t < 300_000 and not types(ev).has("breach"):
		ev.append_array(sim.update(16))
		t += 16
	var blasts := ev.filter(func(e): return e.type == "mineBlast")
	eq(blasts.size(), 2)
	for b in blasts:
		eq(b.enemy.y, Battle.IMPACT_Y)
	no(types(ev).has("impact"))
	eq(sim.state.phase, "boarding")
	eq(sim.domes_standing(), 4)


# ---------------------------------------------------------------- ace

func test_ace_appears_once_per_wave_each_hit_costs_it_1_of_3_hp_shot_down_is_bonus() -> void:
	var sim := BattleSim.new(cfg("ace"))
	var ev := play(sim, ALL)
	ge(count(ev, "aceArrive"), 1)
	eq(count(ev, "aceHit"), Missions.ACE_HP - 1)
	var down = find(ev, "aceDown")
	ok(down != null and down.points > Missions.ACE_BONUS)
	eq(sim.state.ace.down, true)
	eq(types(ev)[-1], "won")


func test_ace_left_alone_it_comes_3_times_fires_a_parting_shot_and_warps_out_the_waves_still_win() -> void:
	var sim := BattleSim.new(cfg("ace"))
	var ev := play(sim, func(t, pod): return pod or t.role != "ace")
	eq(count(ev, "aceArrive"), Missions.ACE_APPEARANCES)
	eq(count(ev, "aceEscape"), Missions.ACE_APPEARANCES)
	ge(ev.filter(func(e): return e.type == "shipHit" and e.enemy.role == "ace").size(), 1)
	var a: Dictionary = sim.state.ace
	eq([a.hp, a.down, a.appearances], [Missions.ACE_HP, false, Missions.ACE_APPEARANCES])
	eq(types(ev)[-1], "won")


# ---------------------------------------------------------------- liberation

func test_25_boss_sectors_typing_is_free_from_the_start_a_defeated_warlord_frees_its_sector() -> void:
	eq(Story.free_total(), 25)
	var save := Save.default_save()
	eq(Story.freed_count(save), 0)
	eq(Story.is_sector_free("type-1", save), true)
	eq(Story.is_sector_free("add-5", save), false)
	var won := save.duplicate()
	won.bosses_defeated = [Bosses.boss_for(Bosses.boss_planet_of_sector("add-5")).id]
	eq(Story.is_sector_free("add-5", won), true)
	eq(Story.freed_count(won), 1)
	eq(Story.sector_freed_by(Bosses.boss_planet_of_sector("add-5")), "add-5")
	is_null(Story.sector_freed_by(DIGITS))
	eq(Story.is_sector_free("nope", won), false)


func test_objective_typing_sectors_fly_on_once_the_current_system_is_won() -> void:
	var typing: Dictionary = Content.sectors_of_skill("typing")[0]
	var first: Dictionary = typing.systems[0]
	var save := Save.default_save()
	var planets := {}
	for p in first.planets:
		planets[p.id] = progress(1)
	save.planets = planets
	save.location = {"sector_id": typing.id, "system_id": first.id}
	eq(Story.objective_for(save).key, "meta.objective.nextSector")


# ---------------------------------------------------------------- mission locale

static func _read_json(path: String) -> Dictionary:
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(path))
	return parsed if parsed is Dictionary else {}


static func _dicts() -> Dictionary:
	var out := {}
	for l in ["hr", "en"]:
		var d := {}
		for f in ["battle", "meta", "story"]:
			d.merge(_read_json("res://locales/%s/%s.json" % [l, f]), true)
		out[l] = d
	return out


func test_every_mission_has_a_name_and_a_goal_of_at_most_50_characters_and_its_result_lines() -> void:
	for d in _dicts().values():
		for t in Missions.MISSION_TYPES:
			for k in ["mission.%s.name" % t, "mission.%s.goal" % t]:
				ok(str(d.get(k, "")) != "", k)
				le(str(d.get(k, "")).length(), 50, k)
		for k in ["mission.result.defend.won", "mission.result.defend.lost", "mission.result.convoy.won",
				"mission.result.convoy.lost", "mission.result.rescue", "mission.result.minefield.won", "mission.result.minefield.lost",
				"mission.result.ace.down", "mission.result.ace.escaped", "mission.ace.banner", "mission.hud.pods",
				"battle.results.freed", "meta.liberation.freed", "battle.hud.freighter", "battle.hud.mines"]:
			ok(str(d.get(k, "")) != "", k)


func test_the_sector_freed_lines_are_story_md_s_with_their_senders() -> void:
	var dicts := _dicts()
	eq(dicts.hr["story.freed.raider"], "Drednot je pao. Sektor je slobodan.")
	eq(dicts.en["story.freed.void"], "The colossus is shattered. The fleet's signal is whole again.")
	eq(Story.FREED_SENDERS, {"raider": "tarrow", "hive": "kito", "machine": "abacus", "void": "tarrow"})
	has(dicts.hr["meta.objective.boss"], "gospodara rata")
	has(dicts.en["meta.objective.boss"], "warlord")
