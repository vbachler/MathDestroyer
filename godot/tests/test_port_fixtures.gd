extends TestCase
## Port-only tests: the GDScript core reproduces the TS core exactly. Reference data in
## res://tests/fixtures/*.json was produced by running src/core with vitest (see tools/godot-fixtures.gen.ts.txt).


func _camel(key: String) -> String:
	var parts := key.split("_")
	var out := parts[0]
	for i in range(1, parts.size()):
		out += parts[i].capitalize().replace(" ", "")
	return out


func test_galaxy_layout_and_names_match_ts() -> void:
	var fx: Array = fixture("galaxy")
	var sectors := Content.sectors()
	eq(sectors.size(), fx.size(), "sector count")
	for i in mini(sectors.size(), fx.size()):
		var s: Dictionary = sectors[i]
		var t: Dictionary = fx[i]
		for k in ["id", "skill", "x", "y", "radius", "order"]:
			eq(s[k], t[k], "sector %s.%s" % [s.id, k])
		eq(s.name_key, t.nameKey)
		close(s.hue, t.hue, 9, "hue of %s" % s.id)
		eq(s.systems.size(), t.systems.size(), "systems of %s" % s.id)
		for j in mini(s.systems.size(), t.systems.size()):
			var sy: Dictionary = s.systems[j]
			var ty: Dictionary = t.systems[j]
			for k in ["id", "name", "x", "y"]:
				eq(sy[k], ty[k], "system %s.%s" % [sy.id, k])
			eq(sy.sun_hue, ty.sunHue, "sun hue of %s" % sy.id)
			eq(sy.planets.size(), ty.planets.size(), "planets of %s" % sy.id)
			for p in mini(sy.planets.size(), ty.planets.size()):
				var pp: Dictionary = sy.planets[p]
				var tp: Dictionary = ty.planets[p]
				eq([pp.id, pp.name, pp.orbit, pp.system_id, pp.sector_id], [tp.id, tp.name, tp.orbit, tp.systemId, tp.sectorId])
				eqf(pp.angle, tp.angle, "angle of %s" % pp.id)


func test_sector_pools_and_generated_problems_match_ts() -> void:
	var fx: Dictionary = fixture("facts")
	for s in Content.sectors():
		var kind = FactGen.sector_kind(s.id)
		if kind == "enumerated":
			var ids: Array = FactGen.sector_facts(s.id).map(func(f): return f.id)
			eq(ids, fx[s.id], "pool of %s" % s.id)
		elif kind == "generated":
			var r := Rng.new(99)
			var ids: Array = []
			for c in FactGen.sector_categories(s.id):
				for k in 5:
					ids.append(FactGen.generate_fact(s.id, c, r).id)
			eq(ids, fx[s.id], "generated problems of %s" % s.id)
		else:
			no(fx.has(s.id))


func test_scheduler_waves_match_ts() -> void:
	var fx: Dictionary = fixture("scheduler")
	for planet_id in fx.keys():
		var s := Scheduler.create_mission_scheduler({"planet_id": planet_id, "stats": {}, "planets": {}, "now": NOW, "rng": Rng.new(5)})
		var ids: Array = (s.wave(0, 8) + s.wave(1, 10) + s.wave(2, 12)).map(func(f): return f.id)
		eq(ids, fx[planet_id], "waves of %s" % planet_id)


# ---------------------------------------------------------------- scripted battles (battles.json)
# Line-by-line port of summary(), scriptedRun() and finalState() in tools/godot-fixtures.gen.ts.txt.

const _EVENT_KEYS := {
	"points": "points", "hull": "hull", "hp_left": "hpLeft", "launched_by": "launchedBy", "key": "key",
	"appearance": "appearance", "saved": "saved", "lost": "lost", "dome_index": "domeIndex", "destroyed": "destroyed",
	"by_turret": "byTurret", "fast": "fast", "wave": "wave", "typed": "typed",
}


static func _summary(step: int, e: Dictionary) -> Dictionary:
	var o := {"step": step, "type": e.type}
	if e.get("enemy") != null:
		var x: Dictionary = e.enemy
		o.merge({"enemy": x.id, "fact": x.fact.id, "cls": x.cls, "role": x.role, "hp": x.hp, "y": x.y}, true)
	if e.get("target") != null:
		var t: Dictionary = e.target
		o.merge({"target": t.id, "kind": t.kind, "fact": t.fact.id, "thp": t.hp}, true)
	if e.get("pod") != null:
		var p: Dictionary = e.pod
		o.merge({"pod": p.id, "fact": p.fact.id, "x": p.x, "y": p.y}, true)
	if e.get("boss") != null:
		o["bossPhase"] = e.boss.phase
	if e.type == "explainStart":
		o["fact"] = e.fact.id
	if e.type == "freighterHit" or e.type == "freighterRepair":
		o["fhp"] = e.hp
	for k in _EVENT_KEYS:
		if e.has(k):
			o[_EVENT_KEYS[k]] = e[k]
	return o


static func _scripted_run(sim: BattleSim, max_steps: int, answer_every: int) -> Array:
	var log: Array = []
	var i := 0
	while i < max_steps and sim.state.phase != "won" and sim.state.phase != "lost":
		if sim.state.phase == "contact":
			for e in sim.end_contact():
				log.append(_summary(i, e))
		if sim.state.phase == "bossIntro":
			for e in sim.end_boss_intro():
				log.append(_summary(i, e))
		for e in sim.update(120 if i % 3 == 0 else 33):
			log.append(_summary(i, e))
		if sim.state.phase == "waveCleared":
			var offers := sim.offers()
			var ev2 := sim.pick_upgrade(offers[i % offers.size()].def.id) if offers.size() > 0 else sim.next_wave()
			log.append({"step": i, "type": "picked", "ids": offers.map(func(o): return o.def.id), "n": ev2.size()})
		if sim.state.phase == "boarding":
			var bf := sim.boarding_facts()
			sim.resolve_boarding({"repelled": true, "records": [], "kills": 3})
			log.append({"step": i, "type": "boarded", "facts": bf.map(func(f): return f.id)})
		if sim.state.phase != "spawning":
			i += 1
			continue
		var targets := Js.sorted(sim.state.enemies + sim.boss_targets() + sim.state.pods,
			func(a, b): return (b.y - a.y) if b.y != a.y else (a.id - b.id))
		var step := i
		if i % answer_every == 0 and targets.size() > 0:
			var answer = targets[0].fact.answer
			for ch in Js.num_str(answer):
				if ch == "-":
					sim.toggle_sign()
				else:
					sim.type_digit(int(ch))
			if answer < 0 and not sim.state.input.begins_with("-"):
				sim.toggle_sign()
			log.append({"step": i, "type": "submit", "events": sim.submit().map(func(e): return _summary(step, e))})
		elif i % 23 == 0:
			sim.type_digit(9)
			sim.type_digit(9)
			sim.type_digit(9)
			log.append({"step": i, "type": "submitWrong", "events": sim.submit().map(func(e): return _summary(step, e))})
		i += 1
	return log


static func _final_state(sim: BattleSim) -> Dictionary:
	var st := sim.state
	var b = st.boss
	var f = st.freighter
	var r = st.rescue
	var a = st.ace
	return {
		"phase": st.phase, "timeMs": st.time_ms, "wave": st.wave, "score": st.score, "streak": st.streak,
		"bestStreak": st.best_streak, "kills": st.kills, "wrongAnswers": st.wrong_answers, "ownedUpgrades": st.owned_upgrades,
		"hull": st.hull, "boardings": st.boardings, "domes": st.domes.map(func(d): return {"hp": d.hp, "maxHp": d.max_hp}),
		"missed": st.missed.map(func(x): return x.id), "accuracy": sim.accuracy(), "mission": st.mission,
		"remaining": sim.remaining_to_spawn(),
		"enemies": st.enemies.map(func(e): return {"id": e.id, "y": e.y, "hp": e.hp, "charge": e.charge, "cls": e.cls}),
		"boss": null if b == null else {
			"phase": b.phase, "enraged": b.enraged, "charging": b.charging, "charge": b.charge,
			"barrageTimerMs": b.barrage_timer_ms, "generators": b.generators.map(func(g): return g.hp),
			"core": b.core.hp if b.core != null else null,
			"def": {"id": b.def.id, "faction": b.def.faction, "tier": b.def.tier, "nameKey": b.def.name_key,
				"generators": b.def.generators, "chain": b.def.chain, "coreHp": b.def.core_hp, "enrage": b.def.enrage,
				"barrageMs": b.def.barrage_ms},
		},
		"freighter": null if f == null else {"x": f.x, "y": f.y, "hp": f.hp, "maxHp": f.max_hp, "leaving": f.leaving},
		"rescue": null if r == null else {"total": r.total, "saved": r.saved, "lost": r.lost, "needed": r.needed},
		"ace": null if a == null else {"name": a.name, "hp": a.hp, "maxHp": a.max_hp, "appearances": a.appearances, "down": a.down},
		"pods": st.pods.map(func(p): return {"id": p.id, "x": p.x, "y": p.y}),
	}


## Replays one battles.json scenario and compares log, records and final state with the TS run.
func _check_scenario(name: String, fx: Dictionary) -> void:
	var c: Dictionary = fx.cfg
	var cfg := {
		"planet_id": c.planetId, "total_waves": 3, "stats": {}, "planets": {}, "modules": c.modules, "now": NOW,
		"seed": c.seed, "speed_scale": c.speedScale,
	}
	if c.has("density"):
		cfg["density"] = c.density
	if c.has("contacts"):
		cfg["contacts"] = c.contacts
	if c.has("mission"):
		cfg["mission"] = c.mission
	var sim := BattleSim.new(cfg)
	var log := _scripted_run(sim, fx.maxSteps, fx.answerEvery)
	var ref_log: Array = fx.log
	eq(log.size(), ref_log.size(), "%s: log length" % name)
	for k in mini(log.size(), ref_log.size()):
		if not eqf(log[k], ref_log[k], "%s: log entry %d" % [name, k]):
			break
	var records: Array = sim.records.map(func(r): return {"factId": r.fact_id, "outcome": r.outcome, "responseMs": r.response_ms})
	eqf(records, fx.records, "%s: records" % name)
	var mine := _final_state(sim)
	for key in fx.final.keys():
		eqf(mine.get(key), fx.final[key], "%s: final %s" % [name, key])


func test_scripted_battles_match_ts_event_by_event() -> void:
	var fx: Dictionary = fixture("battles")
	eq(fx.keys(), ["classic", "classes", "boss", "finalBoss", "convoy", "rescue", "minefield", "ace"])
	for name in fx.keys():
		_check_scenario(name, fx[name])


func test_scripted_boarding_matches_ts() -> void:
	var fx: Dictionary = fixture("boarding")
	var b := BoardingSim.new({"facts": FactGen.sector_facts("mul-c").slice(0, 8), "seed": 11, "speed_scale": 1.25, "density": 0.75})
	var log: Array = []
	var i := 0
	while i < 2000 and b.state.phase == "fighting":
		for e in b.step(70 if i % 2 == 0 else 45):
			var entry := {"step": i, "type": e.type}
			if e.has("crawler"):
				entry.merge({"id": e.crawler.id, "kind": e.crawler.kind, "lane": e.crawler.lane, "z": e.crawler.z})
			log.append(entry)
		if i % 31 == 0 and b.state.crawlers.size() > 0:
			var c: Dictionary = b.state.crawlers[0]
			for ch in Js.num_str(c.fact.answer):
				b.type_digit(int(ch))
			log.append({"step": i, "type": "submit", "events": b.submit().map(func(e): return e.type)})
		elif i % 47 == 0:
			b.type_digit(1)
			log.append({"step": i, "type": "submitWrong", "events": b.submit().map(func(e): return e.type)})
		i += 1
	eqf(log, fx.log, "log")
	eqf(b.records.map(func(r): return {"factId": r.fact_id, "outcome": r.outcome, "responseMs": r.response_ms}), fx.records, "records")
	var st := b.state
	var f: Dictionary = fx.final
	eqf([st.phase, st.time_ms, st.input, st.bites, st.max_bites, st.remaining, st.kills, st.crawlers.map(func(c): return c.id)],
		[f.phase, f.timeMs, f.input, f.bites, f.maxBites, f.remaining, f.kills, f.crawlers], "final state")
