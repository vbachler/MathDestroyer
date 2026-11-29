class_name BattleSim
extends RefCounted
## Port of class BattleSim in src/core/battle.ts (constants and shapes: Battle in battle.gd).
## `BattleSim.new(cfg)`; `state` and `records` are read by the scene; update(dt_ms) returns events.
## v10 enemy classes / swarms / carriers / contact phase, v11 boss fight, v13 mission types.

var state: Dictionary
var records: Array = []
var config: Dictionary

var _rng: Rng
var _targeting_mult: float
var _speed_scale: float
var _density: float
var _max_alive: int
var _effects: Dictionary
var _scheduler: Scheduler.MissionScheduler
var _queue: Array = []
var _queue_index := 0
## Id of the problem spawned last (never spawned twice in a row).
var _last_spawned_id = null
var _spawn_timer_ms: float = Battle.WAVE_START_DELAY_MS
var _next_enemy_id := 1
var _explain_remaining_ms := 0.0
var _last_submit_at := 0.0
var _correct_answers := 0
var _wronged := {}
var _offer_ids: Array = []
var _faction: String
var _unlocked: Array
## Met enemy types {key: true}; null = contact cards off.
var _contacts = null
## Drones of the current swarm still to come (same lane, SWARM_GAP_MS apart).
var _swarm := {"lane": 0, "left": 0, "timer_ms": 0.0}
## The boss of this planet (null: not a boss planet or not a warlord mission). Fought in the last wave.
var _boss_def = null
## Rescue: pods launched in the current wave. Ace: whether it came in the current wave.
var _pods_this_wave := 0
var _ace_this_wave := false


## cfg = BattleConfig {planet_id, total_waves, stats, planets, modules, now, seed, speed_scale, density?,
## contacts?, mission?}
func _init(cfg: Dictionary) -> void:
	config = cfg
	_rng = Rng.new(cfg.seed)
	var ss = cfg.get("speed_scale")
	_speed_scale = ss if Js.is_finite_num(ss) and ss > 0 else 1.0
	var d = cfg.get("density", 1.0)
	if d == null:
		d = 1.0
	_density = d if Js.is_finite_num(d) and d > 0 else 1.0
	_max_alive = Battle.max_alive(_density)
	var sector = Content.sector_of_planet(cfg.planet_id)
	var sector_id: String = sector.id if sector != null else ""
	_faction = Enemies.faction_for_sector(sector_id)
	_unlocked = Enemies.unlocked_classes(sector_id)
	if cfg.get("contacts") != null:
		_contacts = {}
		for k in Enemies.INITIAL_CONTACTS:
			_contacts[k] = true
		for k in cfg.contacts:
			_contacts[k] = true
	var boss = Bosses.boss_for(cfg.planet_id, _speed_scale)
	var asked = cfg.get("mission")
	if asked == null:
		asked = "warlord" if boss != null else "defend"
	var mission: String = "defend" if asked == "warlord" and boss == null else asked
	_boss_def = boss if mission == "warlord" else null
	_targeting_mult = Economy.targeting_multiplier(Economy.module_tier(cfg.modules, "targeting"))
	var max_hp := Battle.BASE_DOME_HP + Economy.hull_bonus_hp(Economy.module_tier(cfg.modules, "hull"))
	var domes: Array = []
	for _x in Battle.DOME_X:
		domes.append({"hp": max_hp, "max_hp": max_hp})
	var total_waves := maxi(1, cfg.total_waves)
	state = {
		"phase": "spawning",
		"time_ms": 0.0,
		"wave": 1,
		"total_waves": total_waves,
		"enemies": [],
		"domes": domes,
		"input": "",
		"score": 0,
		"streak": 0,
		"best_streak": 0,
		"kills": 0,
		"wrong_answers": 0,
		"owned_upgrades": Upgrades.head_start_upgrades(
			Economy.head_start_upgrade_count(Economy.module_tier(cfg.modules, "headStart")), _rng),
		"missed": [],
		"explaining": null,
		"auto_turret_cooldown_ms": 0.0,
		"shield_charges": 0,
		"hull": Battle.HULL_MAX,
		"hull_max": Battle.HULL_MAX,
		"boardings": 0,
		"contact": null,
		"boss": null,
		"mission": mission,
		"freighter": {"x": float(Missions.FREIGHTER_START_X), "y": Missions.FREIGHTER_Y, "hp": Missions.FREIGHTER_HP,
			"max_hp": Missions.FREIGHTER_HP, "leaving": false} if mission == "convoy" else null,
		"pods": [],
		"rescue": _rescue_state(Missions.PODS_PER_WAVE * total_waves) if mission == "rescue" else null,
		"ace": {"name": Missions.ace_name_for(cfg.planet_id), "hp": Missions.ACE_HP, "max_hp": Missions.ACE_HP,
			"appearances": 0, "down": false} if mission == "ace" else null,
	}
	_effects = Upgrades.upgrade_effects(state.owned_upgrades)
	if _effects.turret_cooldown_ms != null:
		state.auto_turret_cooldown_ms = float(_effects.turret_cooldown_ms)
	_scheduler = Scheduler.create_mission_scheduler({
		"planet_id": cfg.planet_id, "stats": cfg.stats, "planets": cfg.planets, "now": cfg.now, "rng": _rng,
	})
	_start_wave_queue()


static func _rescue_state(total: int) -> Dictionary:
	return {"total": total, "saved": 0, "lost": 0, "needed": Missions.pods_needed(total)}


# ---------------------------------------------------------------- queries

## Domes with hp > 0.
func domes_standing() -> int:
	var n := 0
	for d in state.domes:
		if d.hp > 0:
			n += 1
	return n


## Correct player answers / all player answers (1 when nothing was answered). Turret kills excluded.
func accuracy() -> float:
	var total: int = _correct_answers + state.wrong_answers
	return 1.0 if total == 0 else float(_correct_answers) / float(total)


## Combined effects of the upgrades bought this mission (e.g. salvage_tier for mission_credits).
func upgrade_effects() -> Dictionary:
	return _effects.duplicate()


## The boss of this planet (BossDef), or null.
func boss_definition() -> Variant:
	return _boss_def


## True during the boss wave (the last wave of a boss planet).
func is_boss_wave() -> bool:
	return _boss_def != null and state.wave >= state.total_waves


## Enemies of the current wave not yet spawned.
func remaining_to_spawn() -> int:
	return _queue.size() - _queue_index


## "Lowest" target = closest to the planet = greatest y (ties: oldest id).
static func _lowest(targets: Array) -> Variant:
	var best = null
	for e in targets:
		if best == null or e.y > best.y or (e.y == best.y and e.id < best.id):
			best = e
	return best


# ---------------------------------------------------------------- simulation

func update(dt_ms: float) -> Array:
	var events: Array = []
	var left := maxf(0.0, dt_ms)
	while left > 0:
		var step := minf(Battle.MAX_STEP_MS, left)
		left -= step
		_step(step, events)
	return events


func _step(dt: float, ev: Array) -> void:
	var s := state
	if s.phase == "explaining":
		_explain_remaining_ms -= dt
		if _explain_remaining_ms <= 0:
			_explain_remaining_ms = 0.0
			s.phase = "spawning"
			s.explaining = null
			ev.append({"type": "explainEnd"})
			_check_wave_end(ev)
		return
	if s.phase != "spawning":
		return
	if is_boss_wave() and s.boss == null:
		_start_boss(ev)
		return
	s.time_ms += dt
	_step_turret(dt, ev)
	if s.phase == "spawning":
		_step_spawn(dt, ev)
	if s.phase != "spawning":
		return   # a new contact pauses the field at once
	for e in s.enemies:
		e.y += (e.speed * dt) / 1000.0
	for p in s.pods:
		p.x += (p.vx * dt) / 1000.0
	_step_impacts(ev)
	if s.phase == "spawning":
		_step_charge(dt, ev)
	if s.phase == "spawning":
		_step_boss(dt, ev)
	if s.phase == "spawning":
		_step_mission(dt, ev)
	if s.phase == "spawning":
		_check_wave_end(ev)


# ---------------------------------------------------------------- boss

func _start_boss(ev: Array) -> void:
	var s := state
	if _boss_def == null:
		return
	s.boss = {
		"def": _boss_def, "phase": "intro", "generators": [], "core": null, "enraged": false, "charging": false,
		"charge": 0.0, "barrage_timer_ms": _boss_def.barrage_ms,
	}
	s.phase = "bossIntro"
	s.input = ""
	ev.append({"type": "bossIntro", "boss": s.boss})


## Ends the boss intro (phase "bossIntro" only; otherwise no-op, []): generators up, escorts and barrage start.
func end_boss_intro() -> Array:
	var s := state
	var b = s.boss
	if s.phase != "bossIntro" or b == null:
		return []
	s.phase = "spawning"
	b.phase = "shields"
	var xs := Battle.generator_xs(b.def.generators)
	for index in xs.size():
		var fact = _boss_fact()
		b.generators.append({
			"id": _next_enemy_id, "kind": "generator", "index": index, "x": xs[index], "y": Battle.BOSS_Y,
			"fact": fact, "fact_at": s.time_ms, "hp": b.def.chain, "max_hp": b.def.chain,
		})
		_next_enemy_id += 1
	_reset_barrage()
	_spawn_timer_ms = Battle.WAVE_START_DELAY_MS
	return [{"type": "bossIntroEnd"}]


## Boss targets that can be answered now (live generators, or the core).
func boss_targets() -> Array:
	var b = state.boss
	if b == null:
		return []
	if b.phase == "shields":
		return b.generators.filter(func(g): return g.hp > 0)
	if b.phase == "core" and b.core != null:
		return [b.core]
	return []


func _boss_active() -> bool:
	var b = state.boss
	return b != null and (b.phase == "shields" or b.phase == "core")


func _boss_factor() -> float:
	var b = state.boss
	return Bosses.ENRAGE_FACTOR if b != null and b.enraged else 1.0


## Charge back to 0, the next barrage a full interval away.
func _reset_barrage() -> void:
	var b = state.boss
	if b == null:
		return
	b.charging = false
	b.charge = 0.0
	b.barrage_timer_ms = b.def.barrage_ms * _boss_factor()


## Barrage: every barrage_ms the boss charges (boss_charge_ms) and hits the hull; hull 0 -> breach.
func _step_boss(dt: float, ev: Array) -> void:
	var s := state
	var b = s.boss
	if b == null or not _boss_active():
		return
	if not b.charging:
		b.barrage_timer_ms -= dt
		if b.barrage_timer_ms > Battle.CHARGE_EPSILON:
			return
		b.charging = true
		b.charge = 0.0
		ev.append({"type": "bossCharge"})
		return
	b.charge = minf(1.0, b.charge + dt / Bosses.boss_charge_ms(_speed_scale))
	if b.charge < 1.0 - Battle.CHARGE_EPSILON:
		return
	_reset_barrage()
	s.hull = maxi(0, s.hull - 1)
	ev.append({"type": "bossBarrage", "hull": s.hull})
	if s.hull == 0:
		s.phase = "boarding"
		s.input = ""
		ev.append({"type": "breach"})


## An extra problem for a boss target: a scheduler draw that is not on screen and not the last one drawn.
func _boss_fact() -> Dictionary:
	var alive := _alive_fact_ids()
	var strict := alive.duplicate()
	if _last_spawned_id != null:
		strict[_last_spawned_id] = true
	var wave: int = state.wave - 1
	var fact = _scheduler.replacement(wave, strict)
	if fact == null:
		fact = _scheduler.replacement(wave, alive)
	if fact == null:
		fact = _scheduler.replacement(wave, {})
	if fact == null:
		fact = _scheduler.wave(wave, 1)[0]
	_last_spawned_id = fact.id
	return fact


## A correct answer on a boss target (`base`: the normal kill points of the answer).
func _hit_boss(t: Dictionary, base: int, ev: Array) -> void:
	var s := state
	var b = s.boss
	if b == null:
		return
	if t.kind == "generator":
		if t.hp > 1:
			t.hp -= 1
			t.fact = _boss_fact()
			t.fact_at = s.time_ms
			s.score += base
			ev.append({"type": "generatorHit", "target": t, "hp_left": t.hp, "points": base})
			return
		t.hp = 0
		var down_points := base + Bosses.GENERATOR_DOWN_POINTS
		s.score += down_points
		s.kills += 1
		ev.append({"type": "generatorDown", "target": t, "points": down_points})
		for g in b.generators:
			if g.hp > 0:
				return
		b.phase = "core"
		_reset_barrage()
		var core := {
			"id": _next_enemy_id, "kind": "core", "index": 0, "x": Battle.BOSS_X, "y": Battle.BOSS_Y, "fact": null,
			"fact_at": s.time_ms, "hp": b.def.core_hp, "max_hp": b.def.core_hp,
		}
		_next_enemy_id += 1
		core.fact = _boss_fact()
		b.core = core
		ev.append({"type": "bossCore", "target": core})
		return
	var points := base * Bosses.CORE_HIT_MULT
	t.hp = maxi(0, t.hp - 1)
	s.score += points
	if t.hp > 0:
		t.fact = _boss_fact()
		t.fact_at = s.time_ms
	ev.append({"type": "bossHit", "target": t, "hp_left": t.hp, "points": points})
	if t.hp > 0:
		if b.def.enrage and not b.enraged and t.hp <= t.max_hp / 2.0:
			b.enraged = true
			ev.append({"type": "bossEnrage"})
		_reset_barrage()
		return
	# Defeated: the escorts break off and the mission is won (the scene plays the death sequence first).
	var bonus: int = Bosses.BOSS_DEFEAT_POINTS_PER_TIER * b.def.tier
	s.score += bonus
	s.kills += 1
	b.phase = "dead"
	b.charging = false
	b.charge = 0.0
	s.enemies.clear()
	_swarm.left = 0
	s.phase = "won"
	s.input = ""
	ev.append({"type": "bossDefeated", "boss": b, "points": bonus})
	ev.append({"type": "won"})


# ---------------------------------------------------------------- mission types (v13)

## Share of the current wave's queue already spawned (0..1).
func _wave_share() -> float:
	return 1.0 if _queue.is_empty() else float(_queue_index) / _queue.size()


## Per-type rules each step: the freighter's crawl, pods launching and leaving, the ace coming and going.
func _step_mission(dt: float, ev: Array) -> void:
	var s := state
	if s.freighter != null:
		_step_freighter(dt, ev)
	if s.rescue != null:
		_step_pods(ev)
	if s.ace != null:
		_step_ace(ev)


## The freighter follows the mission's progress (never past FREIGHTER_HOLD_X before it leaves).
func _step_freighter(dt: float, ev: Array) -> void:
	var s := state
	var f = s.freighter
	if f == null:
		return
	if f.leaving:
		f.x += (Missions.FREIGHTER_EXIT_SPEED * _speed_scale * dt) / 1000.0
		if f.x >= Missions.FREIGHTER_EXIT_X:
			s.phase = "won"
			s.input = ""
			ev.append({"type": "won"})
		return
	var target := Missions.freighter_target_x((s.wave - 1 + _wave_share()) / s.total_waves)
	var step := (Missions.FREIGHTER_SPEED * _speed_scale * dt) / 1000.0
	if f.x < target:
		f.x = minf(target, f.x + step)


## Pods launch as the wave's queue spawns (alternating sides) and are lost past the far edge.
func _step_pods(ev: Array) -> void:
	var s := state
	var r = s.rescue
	if r == null:
		return
	for p in s.pods.duplicate():
		if (p.vx > 0 and p.x < Missions.POD_X_TO) or (p.vx < 0 and p.x > Missions.POD_X_FROM):
			continue
		_remove_by_id(s.pods, p.id)
		r.lost += 1
		_wronged.erase(p.id)
		records.append({"fact_id": p.fact.stat_id, "outcome": "missed", "response_ms": Js.norm_num(s.time_ms - p.spawned_at)})
		_add_missed(p.fact)
		ev.append({"type": "podLost", "pod": p, "lost": r.lost})
	if _pods_this_wave >= Missions.PODS_PER_WAVE or _wave_share() < Missions.pod_spawn_share(_pods_this_wave):
		return
	var fact := _extra_fact()
	var from_left: bool = (r.saved + r.lost + s.pods.size()) % 2 == 0
	var speed := (float(Missions.POD_X_TO - Missions.POD_X_FROM) / Missions.POD_CROSS_MS) * 1000.0 * _speed_scale
	var pod := {
		"id": _next_enemy_id, "fact": fact, "fact_at": s.time_ms, "spawned_at": s.time_ms,
		"x": float(Missions.POD_X_FROM if from_left else Missions.POD_X_TO),
		"y": Missions.POD_Y_MIN + (Missions.POD_Y_MAX - Missions.POD_Y_MIN) * _rng.next(),
		"vx": speed if from_left else -speed,
	}
	_next_enemy_id += 1
	_pods_this_wave += 1
	s.pods.append(pod)
	ev.append({"type": "podSpawn", "pod": pod})


func _rescue_pod(pod: Dictionary, base: int, ev: Array) -> void:
	var s := state
	var r = s.rescue
	_remove_by_id(s.pods, pod.id)
	var points := base + Missions.POD_POINTS
	s.score += points
	if r != null:
		r.saved += 1
	ev.append({"type": "podRescued", "pod": pod, "points": points, "saved": r.saved if r != null else 0})


## The ace warps in once per wave (when ACE_ARRIVE_SHARE of the queue has spawned) and out after its stay.
func _step_ace(ev: Array) -> void:
	var s := state
	var a = s.ace
	if a == null:
		return
	var here = null
	for e in s.enemies:
		if e.role == "ace":
			here = e
			break
	if here != null:
		if s.time_ms - here.spawned_at < Missions.ACE_STAY_MS / _speed_scale + Missions.ACE_LINGER_MS:
			return
		_remove_enemy(here)
		_wronged.erase(here.id)
		ev.append({"type": "aceEscape", "enemy": here})
		return
	if a.down or _ace_this_wave or a.appearances >= Missions.ACE_APPEARANCES or _wave_share() < Missions.ACE_ARRIVE_SHARE:
		return
	_ace_this_wave = true
	a.appearances += 1
	var lane := _rng.next_int(0, Battle.LANE_X.size() - 1)
	var y := Missions.ACE_Y_MIN + (Missions.ACE_Y_MAX - Missions.ACE_Y_MIN) * _rng.next()
	var enemy := {
		"id": _next_enemy_id, "fact": _ace_fact(), "lane": lane, "x": Battle.LANE_X[lane], "y": y,
		"role": "ace", "speed": 0.0, "spawned_at": s.time_ms, "fact_at": s.time_ms, "armed": true, "charge": 0.0,
		"cls": "gunship", "faction": _faction, "hp": a.hp, "max_hp": a.max_hp, "size": Missions.ACE_SIZE,
	}
	_next_enemy_id += 1
	s.enemies.append(enemy)
	ev.append({"type": "aceArrive", "enemy": enemy, "appearance": a.appearances})


## The hardest of a few scheduler draws that is not on screen.
func _ace_fact() -> Dictionary:
	var alive := _alive_fact_ids()
	var pool: Array = _scheduler.wave(state.total_waves - 1, 5).filter(func(f): return not alive.has(f.id))
	if pool.is_empty():
		return _extra_fact()
	var best: Dictionary = pool[0]
	for i in range(1, pool.size()):
		if Missions.fact_difficulty(pool[i]) > Missions.fact_difficulty(best):
			best = pool[i]
	_last_spawned_id = best.id
	return best


## A correct answer on the ace: ACE_POINTS_MULT x points, its next (hard) problem; the last hit adds ACE_BONUS.
func _hit_ace(ace: Dictionary, base: int, ev: Array) -> void:
	var s := state
	var a = s.ace
	var points := base * Missions.ACE_POINTS_MULT
	s.score += points
	ace.hp = maxi(0, ace.hp - 1)
	if a != null:
		a.hp = ace.hp
	if ace.hp > 0:
		ace.fact = _ace_fact()
		ace.fact_at = s.time_ms
		ev.append({"type": "aceHit", "enemy": ace, "hp_left": ace.hp, "points": points})
		return
	_remove_enemy(ace)
	if a != null:
		a.down = true
	s.score += Missions.ACE_BONUS
	s.kills += 1
	ev.append({"type": "aceDown", "enemy": ace, "points": points + Missions.ACE_BONUS})


## A new mine: a chain mine (2 problems) by the wave's chance; never armed.
func _make_mine(fact: Dictionary, lane: int) -> Dictionary:
	var e := _make_enemy(fact, "scout", lane, Battle.SPAWN_Y)
	var chain := _rng.next() < Missions.chain_mine_chance(state.wave)
	e.role = "mine"
	e.armed = false
	e.speed *= Missions.MINE_SPEED
	e.hp = 2 if chain else 1
	e.max_hp = e.hp
	e.size = Missions.CHAIN_MINE_SIZE if chain else Missions.MINE_SIZE
	return e


## An extra problem (pods, the ace): a scheduler draw that is not on screen and not the last one drawn.
func _extra_fact() -> Dictionary:
	return _boss_fact()


## Testing and DEV only: clears the field and jumps to the start of wave `w` (1..total_waves).
func skip_to_wave(w: float) -> void:
	var s := state
	s.enemies.clear()
	_swarm.left = 0
	s.wave = mini(s.total_waves, maxi(1, int(floorf(w))))
	s.phase = "spawning"
	s.input = ""
	s.explaining = null
	s.contact = null
	s.boss = null
	s.pods.clear()
	_offer_ids = []
	_start_wave_queue()


## Armed enemies below the fire line charge; at 1 they hit the hull. At hull 0: breach.
func _step_charge(dt: float, ev: Array) -> void:
	var s := state
	var rate := dt / Battle.charge_ms(_speed_scale)
	for e in s.enemies:
		if not e.armed or e.y < Battle.FIRE_LINE_Y:
			continue
		e.charge = minf(1.0, e.charge + rate)
		if e.charge < 1.0 - Battle.CHARGE_EPSILON:
			continue
		e.charge = 0.0
		s.hull = maxi(0, s.hull - 1)
		ev.append({"type": "shipHit", "enemy": e, "hull": s.hull})
		if s.hull == 0:
			s.phase = "boarding"
			s.input = ""
			ev.append({"type": "breach"})
			return


func _step_turret(dt: float, ev: Array) -> void:
	var cooldown = _effects.turret_cooldown_ms
	if cooldown == null:
		return
	var s := state
	s.auto_turret_cooldown_ms = maxf(0.0, s.auto_turret_cooldown_ms - dt)
	if s.auto_turret_cooldown_ms > 0:
		return
	var mastered: Array = s.enemies.filter(
		func(e): return e.role != "ace" and Mastery.is_mastered(config.stats.get(e.fact.stat_id)))
	var target = _lowest(mastered)
	if target == null:
		return   # stays ready until a mastered fact appears
	s.auto_turret_cooldown_ms = float(cooldown)
	_wronged.erase(target.id)
	if target.hp > 1 and _armor_hit(target, Battle.TURRET_POINTS, true, ev):
		return
	var points := Enemies.class_points(target.cls, Battle.TURRET_POINTS)
	_remove_enemy(target)
	s.score += points
	s.kills += 1
	ev.append({"type": "kill", "enemy": target, "fast": false, "by_turret": true, "points": points})


## A hit on a multi-hp enemy: hp - 1, its next problem, points added, a carrier launches a drone.
## False (nothing changed) when no next problem can be drawn: the caller then destroys it.
func _armor_hit(target: Dictionary, points: int, by_turret: bool, ev: Array) -> bool:
	var next = _next_fact()
	if next == null:
		return false
	var s := state
	target.hp -= 1
	target.fact = next
	target.fact_at = s.time_ms
	s.score += points
	ev.append({"type": "armorHit", "enemy": target, "hp_left": target.hp, "points": points, "by_turret": by_turret})
	if target.cls == "carrier":
		_launch_drone(target, ev)
	return true


## A carrier's drone: a neighbouring lane, starting at the carrier's height.
func _launch_drone(carrier: Dictionary, ev: Array) -> void:
	var near: Array = []
	for l in [carrier.lane - 1, carrier.lane + 1]:
		if l >= 0 and l < Battle.LANE_X.size():
			near.append(l)
	# Prefer a side without the other big hull.
	var clear: Array = []
	for l in near:
		var blocked := false
		for e in state.enemies:
			if e.lane == l and e.cls == "frigate":
				blocked = true
				break
		if not blocked:
			clear.append(l)
	var lanes := clear if clear.size() > 0 else near
	if lanes.is_empty():
		return
	var fact = _next_fact()
	if fact == null:
		return
	var lane: int = _rng.pick(lanes)
	_add_enemy(_make_enemy(fact, "drone", lane, carrier.y), carrier.id, ev)


## New enemy of the mission's faction; draws the speed factor and (by class) the armed roll.
func _make_enemy(fact: Dictionary, cls: String, lane: int, y: float) -> Dictionary:
	var s := state
	var def: Dictionary = Enemies.CLASS_DEFS[cls]
	var factor := 0.9 + 0.2 * _rng.next()
	# The first enemy of a mission is never armed (and draws nothing for it).
	var armed: bool = _next_enemy_id > 1 and (def.armed == "always"
		or (def.armed == "wave" and _rng.next() < Battle.armed_chance(s.wave)))
	var e := {
		"id": _next_enemy_id,
		"fact": fact,
		"lane": lane,
		"x": Battle.LANE_X[lane],
		"y": float(y),
		"role": "ship",
		"speed": Battle.base_speed(s.wave, _speed_scale) * factor * _effects.speed_mult * def.speed,
		"spawned_at": s.time_ms,
		"fact_at": s.time_ms,
		"armed": armed,
		"charge": 0.0,
		"cls": cls,
		"faction": _faction,
		"hp": def.hp,
		"max_hp": def.hp,
		"size": def.size,
	}
	_next_enemy_id += 1
	return e


## Puts the enemy on the field; a never-met type opens the contact card.
func _add_enemy(enemy: Dictionary, launched_by: Variant, ev: Array) -> void:
	var s := state
	s.enemies.append(enemy)
	ev.append({"type": "spawn", "enemy": enemy, "launched_by": launched_by})
	var key := Enemies.contact_key(enemy.faction, enemy.cls)
	if enemy.role != "ship" or _contacts == null or _contacts.has(key) or s.phase != "spawning":
		return
	_contacts[key] = true
	s.phase = "contact"
	s.contact = {"key": key, "enemy": enemy}
	ev.append({"type": "contactStart", "enemy": enemy, "key": key})


## Swarm drones after the first: same lane, SWARM_GAP_MS apart, not held back by the alive cap.
func _step_swarm(dt: float, ev: Array) -> void:
	var sw := _swarm
	if sw.left <= 0:
		return
	sw.timer_ms = maxf(0.0, sw.timer_ms - dt)
	if sw.timer_ms > 0:
		return
	var fact = _next_fact()
	if fact == null:
		return   # retried next step
	sw.left -= 1
	sw.timer_ms = float(Enemies.SWARM_GAP_MS)
	_add_enemy(_make_enemy(fact, "drone", sw.lane, Battle.SPAWN_Y), null, ev)


## Whether a drawn class can spawn now (alive limits, a free centre lane for the big hulls).
func _can_spawn(cls: String, free_lanes: Array) -> bool:
	if Enemies.SINGLE_ALIVE.has(cls):
		for e in state.enemies:
			if e.cls == cls:
				return false
	if cls == "frigate" or cls == "carrier":
		for l in free_lanes:
			if Enemies.HEAVY_LANES.has(l):
				return true
		return false
	return true


func _step_spawn(dt: float, ev: Array) -> void:
	var s := state
	_step_swarm(dt, ev)
	if s.phase != "spawning" or _queue_index >= _queue.size():
		return
	_spawn_timer_ms = maxf(0.0, _spawn_timer_ms - dt)
	# Boss escorts: one fewer alive at once.
	var cap := maxi(1, _max_alive - 1) if _boss_active() else _max_alive
	if _spawn_timer_ms > 0 or s.enemies.size() >= cap:
		return
	var free_lanes: Array = []
	for lane in Battle.LANE_X.size():
		var blocked := false
		for e in s.enemies:
			# A slow big hull keeps its lane to itself: anything spawned behind it would catch up and overlap.
			if e.lane == lane and (e.y <= Battle.LANE_CLEAR_Y or e.cls == "frigate" or e.cls == "carrier"):
				blocked = true
				break
		if not blocked:
			free_lanes.append(lane)
	if free_lanes.is_empty():
		return
	var fact = _next_fact()
	if fact == null:
		return   # every candidate is on screen already: wait for one to go
	if s.mission == "minefield":
		_spawn_timer_ms = Battle.spawn_interval_ms(s.wave, _speed_scale, _density)
		_add_enemy(_make_mine(fact, _rng.pick(free_lanes)), null, ev)
		return
	var cls := Enemies.class_for_spawn(_rng, s.wave, _unlocked)
	if not _can_spawn(cls, free_lanes):
		cls = "scout"
	var big := cls == "frigate" or cls == "carrier"
	var lanes: Array = free_lanes.filter(func(l): return Enemies.HEAVY_LANES.has(l)) if big else free_lanes
	var lane: int = _rng.pick(lanes)
	var enemy := _make_enemy(fact, cls, lane, Battle.SPAWN_Y)
	_spawn_timer_ms = Battle.spawn_interval_ms(s.wave, _speed_scale, _density) \
		* (Bosses.BOSS_ESCORT_INTERVAL * _boss_factor() if _boss_active() else 1.0)
	if cls == "drone":
		_swarm = {"lane": lane, "left": Enemies.SWARM_SIZE - 1, "timer_ms": float(Enemies.SWARM_GAP_MS)}
	_add_enemy(enemy, null, ev)


## The next problem to spawn (see battle.ts nextFact). Null (spawn waits) when nothing fits.
## Past the end of the queue (swarm drones, carrier drones, armour hits) the replacement is appended.
func _next_fact() -> Variant:
	var alive := _alive_fact_ids()
	var strict := alive.duplicate()
	if _last_spawned_id != null:
		strict[_last_spawned_id] = true
	var q := _queue
	var j := _queue_index
	while j < q.size() and strict.has(q[j].id):
		j += 1
	if j < q.size():
		var tmp = q[_queue_index]
		q[_queue_index] = q[j]
		q[j] = tmp
	else:
		var wave: int = state.wave - 1
		var replacement = _scheduler.replacement(wave, strict)
		if replacement == null:
			replacement = _scheduler.replacement(wave, alive)
		if replacement == null:
			return null
		if _queue_index < q.size():
			q[_queue_index] = replacement
		else:
			q.append(replacement)
	var fact = q[_queue_index]
	_queue_index += 1
	_last_spawned_id = fact.id
	return fact


## Ids of the problems on screen (enemies, boss targets and pods).
func _alive_fact_ids() -> Dictionary:
	var ids := {}
	for e in state.enemies:
		ids[e.fact.id] = true
	for t in boss_targets():
		ids[t.fact.id] = true
	for p in state.pods:
		ids[p.fact.id] = true
	return ids


func _add_missed(fact: Dictionary) -> void:
	for f in state.missed:
		if f.id == fact.id:
			return
	state.missed.append(fact)


## Sim y at which an enemy hits: the convoy's shot line, else the impact line.
func _impact_y() -> int:
	return Missions.CONVOY_SHOT_Y if state.mission == "convoy" else Battle.IMPACT_Y


func _step_impacts(ev: Array) -> void:
	var s := state
	var line := _impact_y()
	var hits := Js.sorted(s.enemies.filter(func(e): return e.y >= line),
		func(p, q): return (q.y - p.y) if q.y != p.y else (p.id - q.id))
	if hits.is_empty():
		return
	var first = null
	for enemy in hits:
		_remove_enemy(enemy)
		enemy.y = float(line)
		var dome_index := _dome_to_hit(enemy.x)
		_wronged.erase(enemy.id)
		records.append({"fact_id": enemy.fact.stat_id, "outcome": "missed", "response_ms": Js.norm_num(s.time_ms - enemy.spawned_at)})
		_add_missed(enemy.fact)
		if first == null:
			first = enemy.fact
		if s.shield_charges > 0:
			s.shield_charges -= 1
			ev.append({"type": "shieldBlock", "enemy": enemy, "dome_index": dome_index})
			continue
		if s.freighter != null:
			# Convoy: the freighter takes the shot.
			var f: Dictionary = s.freighter
			f.hp = maxi(0, f.hp - 1)
			s.streak = 0
			ev.append({"type": "freighterHit", "enemy": enemy, "hp": f.hp})
			if f.hp == 0:
				s.phase = "lost"
				s.input = ""
				ev.append({"type": "lost"})
				return
			continue
		if enemy.role == "mine":
			# Minefield: the mine reaches the ship and blasts the hull.
			s.hull = maxi(0, s.hull - 1)
			s.streak = 0
			ev.append({"type": "mineBlast", "enemy": enemy, "hull": s.hull})
			if s.hull == 0:
				s.phase = "boarding"
				s.input = ""
				ev.append({"type": "breach"})
				return
			continue
		var dome: Dictionary = s.domes[dome_index]
		dome.hp = maxi(0, dome.hp - 1)
		s.streak = 0
		ev.append({"type": "impact", "enemy": enemy, "dome_index": dome_index, "destroyed": dome.hp == 0})
		if domes_standing() == 0:
			s.phase = "lost"
			s.input = ""
			ev.append({"type": "lost"})
			return
	s.phase = "explaining"
	s.explaining = first
	s.input = ""
	_explain_remaining_ms = Battle.EXPLAIN_MS
	if first != null:
		ev.append({"type": "explainStart", "fact": first})


## Nearest standing dome to x (the nearest one if it stands, else the next nearest standing).
func _dome_to_hit(x: float) -> int:
	var order: Array = []
	for i in Battle.DOME_X.size():
		order.append({"i": i, "d": absf(Battle.DOME_X[i] - x)})
	order = Js.sorted(order, func(p, q): return (p.d - q.d) if p.d != q.d else (p.i - q.i))
	for o in order:
		if state.domes[o.i].hp > 0:
			return o.i
	return order[0].i


func _check_wave_end(ev: Array) -> void:
	var s := state
	# The boss wave ends with the boss (hit_boss), not with the queue.
	if is_boss_wave():
		return
	if s.phase != "spawning" or _queue_index < _queue.size() or s.enemies.size() > 0 or _swarm.left > 0:
		return
	if s.freighter != null and s.freighter.leaving:
		return
	# Rescue: every pod of the wave launched and gone; ace: it came this wave (unless it is down).
	if s.rescue != null and (_pods_this_wave < Missions.PODS_PER_WAVE or s.pods.size() > 0):
		return
	if s.ace != null and not s.ace.down and not _ace_this_wave and s.ace.appearances < Missions.ACE_APPEARANCES:
		return
	s.input = ""
	if s.wave >= s.total_waves:
		if s.freighter != null:
			# The freighter speeds off; "won" when it is out (_step_freighter).
			var points: int = Missions.CONVOY_HP_POINTS * s.freighter.hp
			s.freighter.leaving = true
			s.score += points
			ev.append({"type": "convoyLeaving", "points": points})
			return
		if s.rescue != null and s.rescue.saved < s.rescue.needed:
			s.phase = "lost"
			ev.append({"type": "lost"})
			return
		s.phase = "won"
		ev.append({"type": "won"})
		return
	s.phase = "waveCleared"
	_offer_ids = Upgrades.pick_offer_ids(s.owned_upgrades, _rng)
	ev.append({"type": "waveCleared", "wave": s.wave})


static func _remove_by_id(list: Array, id: int) -> void:
	for i in list.size():
		if list[i].id == id:
			list.remove_at(i)
			return


func _remove_enemy(enemy: Dictionary) -> void:
	_remove_by_id(state.enemies, enemy.id)


## Most damaged dome gains 1 hp (destroyed domes can be rebuilt). Returns its index or -1.
func _repair_most_damaged() -> int:
	var best := -1
	var domes: Array = state.domes
	for i in domes.size():
		var d: Dictionary = domes[i]
		if d.hp >= d.max_hp:
			continue
		if best < 0 or d.hp < domes[best].hp:
			best = i
	if best >= 0:
		domes[best].hp += 1
	return best


func _start_wave_queue() -> void:
	var s := state
	_queue = _scheduler.wave(s.wave - 1, Battle.enemies_in_wave(s.wave))
	_queue_index = 0
	_spawn_timer_ms = Battle.WAVE_START_DELAY_MS
	s.shield_charges = _effects.shield_per_wave
	_pods_this_wave = 0
	_ace_this_wave = false


# ---------------------------------------------------------------- input

## d must be an integer 0..9 (anything else is ignored, like Number.isInteger in TS).
func type_digit(dv: Variant) -> void:
	var s := state
	if s.phase != "spawning" or not Js.is_integer(dv) or dv < 0 or dv > 9:
		return
	var d := int(dv)
	var negative: bool = s.input.begins_with("-")
	var digits: String = s.input.substr(1) if negative else s.input
	if digits.length() >= Battle.MAX_INPUT_DIGITS:
		return
	var next_digits := str(d) if digits == "0" else digits + str(d)
	s.input = ("-" if negative else "") + next_digits


func toggle_sign() -> void:
	var s := state
	if s.phase != "spawning":
		return
	var any_negative := false
	for e in s.enemies + boss_targets() + s.pods:
		if e.fact.answer < 0:
			any_negative = true
			break
	if not any_negative:
		return
	s.input = s.input.substr(1) if s.input.begins_with("-") else "-" + s.input


func backspace() -> void:
	var s := state
	if s.phase != "spawning":
		return
	s.input = s.input.substr(0, maxi(0, s.input.length() - 1))


func submit() -> Array:
	var s := state
	if s.phase != "spawning":
		return []
	var digits: String = s.input.substr(1) if s.input.begins_with("-") else s.input
	if digits.length() == 0:
		return []
	var typed = Js.norm_num(Js.to_number(s.input))
	var ev: Array = []
	var matches := func(t): return t.fact.answer == typed
	var enemy_target = _lowest(s.enemies.filter(matches))
	var boss_target = _lowest(boss_targets().filter(matches))
	var pod_target = _lowest(s.pods.filter(matches))
	var target = _lowest([enemy_target, boss_target, pod_target].filter(func(t): return t != null))
	if target != null:
		var response_ms = Js.norm_num(s.time_ms - maxf(target.fact_at, _last_submit_at))
		var was_wrong := _wronged.has(target.id)
		var outcome := "slow" if was_wrong else Mastery.classify(target.fact, true, response_ms)
		var fast: bool = not was_wrong and response_ms <= Mastery.fast_threshold_ms(target.fact, _targeting_mult)
		var base := Js.round((10 + (5 if fast else 0) + mini(s.streak, 20)) * _effects.score_mult)
		_wronged.erase(target.id)
		s.streak += 1
		s.best_streak = maxi(s.best_streak, s.streak)
		_correct_answers += 1
		records.append({"fact_id": target.fact.stat_id, "outcome": outcome, "response_ms": response_ms})
		if boss_target != null and is_same(target, boss_target):
			_hit_boss(boss_target, base, ev)
		elif pod_target != null and is_same(target, pod_target):
			_rescue_pod(pod_target, base, ev)
		elif enemy_target != null and enemy_target.role == "ace":
			_hit_ace(enemy_target, base, ev)
		elif enemy_target != null and not (enemy_target.hp > 1 and _armor_hit(enemy_target, base, false, ev)):
			# Each problem of a multi-hp enemy scores like a normal kill; the destroying hit gets the class bonus.
			var points := Enemies.class_points(enemy_target.cls, base)
			_remove_enemy(enemy_target)
			s.score += points
			s.kills += 1
			ev.append({"type": "kill", "enemy": enemy_target, "fast": fast, "by_turret": false, "points": points})
		if s.streak % Battle.REPAIR_STREAK == 0 and s.phase == "spawning":
			var f = s.freighter
			if f != null:
				# Convoy: the streak patches the freighter instead of a dome.
				if f.hp < f.max_hp and f.hp > 0:
					f.hp += 1
					ev.append({"type": "freighterRepair", "hp": f.hp})
			else:
				var dome_index := _repair_most_damaged()
				if dome_index >= 0:
					ev.append({"type": "repair", "dome_index": dome_index})
		s.input = ""
		_last_submit_at = s.time_ms
		_check_wave_end(ev)
		return ev
	s.streak = 0
	s.score = maxi(0, s.score - Battle.WRONG_PENALTY)
	s.wrong_answers += 1
	s.input = ""
	var victim = _lowest(s.enemies + boss_targets() + s.pods)
	if victim != null and not _wronged.has(victim.id):
		_wronged[victim.id] = true
		records.append({
			"fact_id": victim.fact.stat_id,
			"outcome": "wrong",
			"response_ms": Js.norm_num(s.time_ms - maxf(victim.fact_at, _last_submit_at)),
		})
	_last_submit_at = s.time_ms
	ev.append({"type": "wrong", "typed": typed})
	return ev


# ---------------------------------------------------------------- contact

## Closes the NEW CONTACT card (phase "contact" only; otherwise no-op, []).
func end_contact() -> Array:
	var s := state
	if s.phase != "contact":
		return []
	s.phase = "spawning"
	s.contact = null
	return [{"type": "contactEnd"}]


# ---------------------------------------------------------------- boarding

## Problems for one boarding, drawn from the mission scheduler. Consumes the sim Rng.
func boarding_facts(n: int = Battle.BOARDING_CRAWLERS) -> Array:
	return _scheduler.wave(state.wave - 1, maxi(0, n))


## Applies the outcome of a boarding (phase "boarding" only; otherwise no-op, []).
## result = {repelled, records, kills}. Repelled: hull refilled, every charge reset (also the boss barrage).
func resolve_boarding(result: Dictionary) -> Array:
	var s := state
	if s.phase != "boarding":
		return []
	records.append_array(result.records)
	var kills := maxi(0, int(floorf(result.kills)))
	s.score += Battle.BOARDING_KILL_POINTS * kills
	s.kills += kills
	s.input = ""
	if not result.repelled:
		s.phase = "lost"
		return [{"type": "lost"}]
	s.hull = s.hull_max
	for e in s.enemies:
		e.charge = 0.0
	if _boss_active():
		_reset_barrage()
	s.boardings += 1
	s.phase = "spawning"
	return []


# ---------------------------------------------------------------- between waves

## The three (or fewer) upgrades offered after a cleared wave; [] outside phase "waveCleared".
func offers() -> Array:
	if state.phase != "waveCleared":
		return []
	var out: Array = []
	for id in _offer_ids:
		var d = Upgrades.upgrade_by_id(id)
		var o = Upgrades.offer_for(d, state.owned_upgrades) if d != null else null
		if o != null:
			out.append(o)
	return out


## Takes one offered upgrade for free and starts the next wave (events of next_wave()).
func pick_upgrade(upgrade_id: String) -> Array:
	var offer = null
	for o in offers():
		if o.def.id == upgrade_id:
			offer = o
			break
	if offer == null:
		return []
	var s := state
	var owned: Dictionary = s.owned_upgrades.duplicate()
	owned[upgrade_id] = offer.next_tier
	s.owned_upgrades = owned
	_effects = Upgrades.upgrade_effects(s.owned_upgrades)
	if upgrade_id == "autoTurret" and _effects.turret_cooldown_ms != null:
		s.auto_turret_cooldown_ms = float(_effects.turret_cooldown_ms)
	return next_wave()


## Leaves "waveCleared" without an upgrade: starts the next wave; repair drone and shield apply.
func next_wave() -> Array:
	var s := state
	if s.phase != "waveCleared":
		return []
	var ev: Array = []
	s.wave += 1
	s.phase = "spawning"
	s.input = ""
	_offer_ids = []
	_start_wave_queue()
	for i in _effects.repair_per_wave:
		var dome_index := _repair_most_damaged()
		if dome_index < 0:
			break
		ev.append({"type": "repair", "dome_index": dome_index})
	return ev
