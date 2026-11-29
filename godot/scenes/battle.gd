extends GameScene
## Port of src/scenes/BattleScene.ts. Data: {planet_id, mission?} (TS BattleSceneData; "planetId" accepted
## too; `mission` overrides Missions.mission_for(planet_id), Results' retry keeps it).
## The Upgrade overlay gets {sim} and hands the events of sim.pick_upgrade() / sim.next_wave() back
## with `App.scene("battle").handle_events(events)` (or the `sim_events` signal, TS SIM_EVENTS),
## then App.resume_scene("battle"); the Boarding overlay gets {facts, seed, speed_scale, density,
## on_done} and calls on_done(result) when it ends.
##
## Dev only (debug builds): dev_force_breach() = TS window.__forceBreach(), dev_boss_now() = TS
## window.__bossNow(); data "dev" options drive screenshot runs through the same input path as the
## keyboard (key events pushed into the viewport). A dev run keeps the save in memory (never written):
##   {"breach_at_ms": t, "autoplay_ms": t, "wrong_at_ms": t, "impact_at_ms": t, "arm_at_ms": t,
##    "wreck_at_ms": t, "keypad": true, "boarding": {...same for the boarding scene...},
##    "contacts": [...] (sim contacts instead of the save's), "keep_contact": true (autoplay leaves the
##    card open), "boss_now": true, "no_barrage": true, "hull": n, "pick_upgrade": true (autoplay picks
##    the first card), "freeze_at_ms": t, "freeze_on": {"event": type, "ms": t} (stops the scene t ms
##    after the first such event, for a still screenshot)}

## TS SIM_EVENTS: emitted by the Upgrade overlay with the events of the sim call that starts the wave.
signal sim_events(events: Array)

const TOTAL_WAVES := 3
const MAX_FRAME_MS := 100.0
const CX := UiTheme.GAME_WIDTH / 2.0
const H := UiTheme.GAME_HEIGHT

# Threat cue thresholds (sim y).
const WARN_Y := Battle.IMPACT_Y - 180
const CRIT_Y := Battle.IMPACT_Y - 85

## Background drift: the image is overscanned by BG_OVERSCAN and wanders slowly inside it.
const BG_OVERSCAN := 1.08
const BG_DRIFT_X := 22.0
const BG_DRIFT_Y := 9.0
const BG_PERIOD_X_MS := 90_000.0
const BG_PERIOD_Y_MS := 130_000.0

const BANNER_Y := 236.0
const WAVE_CLEARED_BANNER_MS := 900.0
const END_BANNER_MS := 1500.0
const WAVE_BANNER_MS := 1100.0
## The wrong-answer stab lands just after the loud part of the missed shot.
const WRONG_SOUND_DELAY_MS := 200.0
## Ship hit: shake, then the hull clang just after the zap.
const HIT_SHAKE_MS := 250.0
const HULL_SOUND_DELAY_MS := 70.0
## Breach: alarm, long shake and flashes, then the boarding scene.
const BREACH_MS := 1500.0
## NEW CONTACT card: input closes it only after this long; it closes itself after CONTACT_AUTO_MS.
const CONTACT_MIN_MS := 600.0
const CONTACT_AUTO_MS := 6000.0
## A carrier's drone slides out of the bay sideways over this long.
const LAUNCH_SLIDE_MS := 420.0
## Meta flag of banner nodes (the contact card and the boss intro clear them).
const BANNER_META := "battle_banner"
## Boss intro (v14 rift arrival, timings in BossArrival.ARRIVAL): Tarrow's intro line and the boss music after the banner.
const BOSS_INTRO_LINE_MS := 1500.0
const BOSS_MUSIC_MS := 400.0
## Boss death sequence before the mission ends.
const BOSS_DEATH_MS := 3000.0
const BOSS_EXPLOSIONS_MS := 2500.0
## Boss hp bar at the top of the screen.
const BOSS_BAR_Y := 24.0
const BOSS_BAR_W := 420.0
const BOSS_BAR_H := 7.0
const ROMAN := ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"]
## Mission banner (v13): name and goal under the wave banner at the start.
const MISSION_BANNER_MS := 3400.0
## Screen y of the convoy's freighter (above the console).
const FREIGHTER_SCREEN_Y := 522.0
## Rescue: a tractored pod is pulled into the ship over this long.
const TRACTOR_MS := 750.0
## Minefield proximity beeps start below this sim y; fastest and slowest interval.
const BEEP_FROM_Y := 300.0
const BEEP_SLOW_MS := 760.0
const BEEP_FAST_MS := 150.0
## Mission HUD (top-left): icon + name, then the rescue counter or the ace's hp.
const MHUD_X := 18.0
const MHUD_Y := 22.0

var planet_id := ""
var sim: BattleSim
var _bg: PImage = null
var _starfield: Starfield = null
var _drift_ms := 0.0
## Scene clock (ms; Phaser scene time.now: stops while the scene is paused).
var _time_ms := 0.0
## Enemy id -> EnemyShip; ships and pods live in _ship_layer (z DEPTH.enemies), ordered by sim y
## (TS depth enemies + y / 1000).
var _ships := {}
var _ship_layer: Node2D
var _tag_sides := {}
var _stations: Array = []
var _dash: Dashboard
var _camera: CameraFx

var _explain_dim: ColorRect = null
var _explain_card: ExplanationCard = null
var _pause_overlay: Node2D = null
var _contact_card: ContactCard = null
var _contact_voice: VoiceLine
var _contact_dim: ColorRect = null
var _contact_opened_at := 0.0
var _contact_timer: Tween = null
## Launched drones sliding out of their carrier: id -> {from_x, at} (scene ms).
var _slides := {}

var _paused := false
var _ending := false
## Between `breach` and the end of the boarding.
var _breaching := false
## Set when resuming from Boarding (no wave banner then).
var _quiet_resume := false
## Set when this scene paused itself for an overlay: the next update() is the Phaser RESUME event.
var _resume_pending := false
var _speed_scale := 1.0
var _breach_fx: Array = []
## Boss fight (v11).
var _boss: BossShip = null
var _arrival: BossArrival = null
## {root, fill, max_hp}
var _boss_bar: Dictionary = {}
var _radio: RadioLine = null
var _boss_dying := false
var _low_hull_said := false
## Mission types (v13).
var _mission := "defend"
var _forced_mission = null
var _freighter: FreighterShip = null
var _pod_ships := {}
## {root, text, pips}
var _mission_hud: Dictionary = {}
var _mission_gfx: PGraphics = null
var _beep_clock := 0.0

var _dev: Dictionary = {}
var _dev_ms := 0.0
var _dev_done := {}
var _dev_next_answer := 0.0


static func threat_of(y: float) -> int:
	if y >= CRIT_Y:
		return 2
	if y >= WARN_Y:
		return 1
	return 0


static func _random_from(a: float, b: float) -> float:
	return a + randf() * (b - a)


func create(d: Dictionary) -> void:
	planet_id = str(d.get("planet_id", d.get("planetId", "")))
	if OS.is_debug_build():
		_dev = d.get("dev", {})
	if not _dev.is_empty():
		# Dev runs (screenshots) never write the player's save.
		App.storage = Save.MemoryStorage.new()
	_forced_mission = d.get("mission")
	_mission = str(_forced_mission) if _forced_mission != null else Missions.mission_for(planet_id)
	_contact_voice = VoiceLine.new()
	add_child(_contact_voice)
	var keypad := _keypad_shown()
	var save := App.save
	var now := App.now_ms()
	# Later systems of a sector are harder: their tier speeds the enemies up.
	_speed_scale = float(save.settings.game_speed) * Content.tier_speed_factor(planet_id)
	sim = BattleSim.new({
		"planet_id": planet_id,
		"total_waves": TOTAL_WAVES,
		"stats": save.stats.duplicate(),
		"planets": save.planets.duplicate(),
		"modules": save.modules.duplicate(),
		"now": now,
		"seed": now % 0x7fffffff,
		"speed_scale": _speed_scale,
		"density": save.settings.density,
		"contacts": (_dev.contacts if _dev.has("contacts") else save.contacts).duplicate(),
		"mission": _mission,
	})
	_mission = sim.state.mission

	RenderingServer.set_default_clear_color(UiTheme.color(UiTheme.BG))
	_camera = CameraFx.new(self)
	add_child(_camera)
	_build_background()
	if sim.boss_definition() != null:
		BossArrival.prepare_textures()
	if Missions.has_domes(_mission):
		for x in Battle.DOME_X:
			_stations.append(Station.new(self, x))
	_ship_layer = Node2D.new()
	_ship_layer.z_index = UiTheme.DEPTH.enemies
	add_child(_ship_layer)
	var right_screen := "battle.hud.stations"
	if _mission == "convoy":
		right_screen = "battle.hud.freighter"
	elif _mission == "minefield":
		right_screen = "battle.hud.mines"
	_dash = Dashboard.new(self, {
		"wave": App.t("battle.hud.wave"), "score": App.t("battle.hud.score"), "streak": App.t("battle.hud.streak"),
		"stations": App.t(right_screen), "hull": App.t("battle.hud.hull"),
	})
	# Boss radio subtitles: bottom-left corner beside the console (top-left when the touch keypad is there).
	_radio = RadioLine.new(self, 10, 52.0 if keypad else H - RadioLine.RADIO_H - 8, UiTheme.DEPTH.overlay - 15)
	_build_mission()
	_build_pause_glyph()
	_build_keypad()
	sim_events.connect(handle_events)

	Sfx.start_ambience("battle")
	_show_wave_banner()
	_show_mission_banner()
	_render_state()


func _keypad_shown() -> bool:
	return App.save.settings.keypad_always_visible or DisplayServer.is_touchscreen_available() \
		or _dev.get("keypad", false)


## DEV only (TS window.__forceBreach): puts the hull at 1 and makes the lowest enemy an armed ship
## about to fire (moved down to the fire line if needed), so the next step plays the real shipHit,
## breach and Boarding path. Returns false when no enemy is on screen yet.
func dev_force_breach() -> bool:
	if not OS.is_debug_build():
		return false
	var s := sim.state
	var target = null
	for e in s.enemies:
		if target == null or e.y > target.y:
			target = e
	if target == null or s.phase != "spawning":
		return false
	s.hull = 1
	target.armed = true
	target.charge = 0.999
	target.y = maxf(target.y, Battle.FIRE_LINE_Y)
	return true


## DEV only (TS window.__bossNow): clears the field and jumps to the boss wave (boss planets only).
func dev_boss_now() -> bool:
	if not OS.is_debug_build() or sim.boss_definition() == null or _ending or _breaching:
		return false
	_hide_explanation()
	_close_contact(false)
	for id in _ships.keys():
		_remove_ship(id)
	sim.skip_to_wave(sim.state.total_waves)
	return true


func update(delta_ms: float) -> void:
	if _resume_pending:
		_resume_pending = false
		_on_resume()
	_time_ms += delta_ms
	var dt := minf(delta_ms, MAX_FRAME_MS)
	_drift(dt)
	if not _dev.is_empty():
		_dev_before(dt)
	if not _paused:
		handle_events(sim.update(dt))
	if not _paused:
		for st in _stations:
			st.update(dt)
	for ship in _ships.values():
		ship.tick(dt)
	for pod in _pod_ships.values():
		pod.tick(dt)
	if _freighter != null:
		_freighter.tick(dt)
	if _boss != null:
		_boss.tick(dt)
	if not _paused:
		_proximity_beeps(dt)
	_render_state()
	Sfx.set_tension(_tension_level())
	if not _dev.is_empty():
		_dev_step(dt)


## Dread for the music: 0 until the lowest enemy passes ~1/3 of the way down, 1 at the impact line.
func _tension_level() -> float:
	var s := sim.state
	# Boss music: 1 adds the enrage layer.
	if s.boss != null:
		return 1.0 if s.boss.enraged and not _boss_dying else 0.0
	if _paused or _ending or s.phase != "spawning" or s.enemies.is_empty():
		return 0.0
	var lowest := -INF
	for e in s.enemies:
		lowest = maxf(lowest, e.y)
	var y_norm := (lowest - Battle.SPAWN_Y) / float(Battle.IMPACT_Y - Battle.SPAWN_Y)
	return clampf((y_norm - 0.35) / 0.65, 0.0, 1.0)


# ---------------------------------------------------------------- scene building

func _build_background() -> void:
	var key := Assets.battle_bg_for(planet_id)
	if Assets.has_image(key):
		var img := PImage.make(self, CX, H / 2.0, key)
		img.z_index = UiTheme.DEPTH.background
		var tw: float = img.texture.get_width()
		var th: float = img.texture.get_height()
		img.scale = Vector2.ONE * (maxf(UiTheme.GAME_WIDTH / tw, H / th) * BG_OVERSCAN)
		_bg = img
	else:
		_starfield = Starfield.new(self, {"speed": 0.15})


## Very slow wander of the background (a few px per second at most).
func _drift(dt: float) -> void:
	_drift_ms += dt
	if _bg != null:
		_bg.position = Vector2(
			CX + BG_DRIFT_X * sin((_drift_ms / BG_PERIOD_X_MS) * PI * 2.0),
			H / 2.0 + BG_DRIFT_Y * sin((_drift_ms / BG_PERIOD_Y_MS) * PI * 2.0))
	if _starfield != null:
		_starfield.update(dt)


func _build_pause_glyph() -> void:
	var r := BattleLayout.PAUSE_RECT
	var g := PGraphics.new()
	g.z_index = UiTheme.DEPTH.hud
	add_child(g)
	g.fill_style(UiTheme.BG, 0.35)
	g.fill_rect(r.x, r.y, r.w, r.h)
	UiPanel.draw_brackets(g, r.x, r.y, r.w, r.h, UiTheme.PRIMARY, 0.75, 7)
	g.fill_style(UiTheme.PRIMARY, 0.9)
	g.fill_rect(r.x + r.w / 2 - 6, r.y + 11, 4, r.h - 22)
	g.fill_rect(r.x + r.w / 2 + 2, r.y + 11, 4, r.h - 22)
	var zone := HitZone.add(self, r.x + r.w / 2, r.y + r.h / 2, r.w + 12, r.h + 12, _toggle_pause)
	zone.get_parent().z_index = UiTheme.DEPTH.hud


func _build_keypad() -> void:
	if not _keypad_shown():
		return
	var pad := Keypad.new(self, {
		"on_digit": _pad_digit, "on_sign": _pad_sign, "on_backspace": _pad_backspace, "on_fire": _fire,
	}, {"fire_label": App.t("battle.keypad.fire"), "digits": BattleLayout.KEYPAD_DIGITS,
		"fire": BattleLayout.KEYPAD_FIRE, "gap": BattleLayout.KEY_GAP})
	# Above the console's bottom shade; ships and tags never reach the corners (battleLayout test).
	pad.z_index = UiTheme.DEPTH.hud


# ---------------------------------------------------------------- input

func _accepts_input() -> bool:
	return not _paused and not _ending and not _breaching and _contact_card == null


func _pad_digit(d: int) -> void:
	if _accepts_input():
		sim.type_digit(d)


func _pad_sign() -> void:
	if _accepts_input():
		sim.toggle_sign()


func _pad_backspace() -> void:
	if _accepts_input():
		sim.backspace()


func _fire() -> void:
	if not _accepts_input():
		return
	handle_events(sim.submit())


## One sim call per key press (Keymap). Inactive while paused under an overlay.
func _unhandled_input(event: InputEvent) -> void:
	if not (event is InputEventKey) or not event.pressed:
		return
	var kl := Keymap.from_event(event)
	if Keymap.is_game_key(kl):
		get_viewport().set_input_as_handled()
	if _contact_card != null:
		_try_close_contact()
		return
	var action = Keymap.key_action(kl)
	if action == null:
		return
	if action.type == "pause":
		_toggle_pause()
		return
	if not _accepts_input():
		return
	match action.type:
		"digit":
			sim.type_digit(action.d)
		"sign":
			sim.toggle_sign()
		"backspace":
			sim.backspace()
		"submit":
			_fire()


# ---------------------------------------------------------------- events

## Handles sim events (also the TS SIM_EVENTS hand-back from the Upgrade overlay).
func handle_events(events: Array) -> void:
	for ev in events:
		if not _dev.is_empty():
			_dev_event(ev.type)
		match ev.type:
			"spawn":
				_on_spawn(ev.enemy, ev.launched_by)
			"armorHit":
				_on_armor_hit(ev.enemy, ev.by_turret, ev.points)
			"contactStart":
				_show_contact(ev.enemy, ev.key)
			"kill":
				_on_kill(ev.enemy, ev.by_turret, ev.points)
			"wrong":
				_on_wrong()
			"impact":
				_on_impact(ev.enemy, ev.dome_index, ev.destroyed)
			"shieldBlock":
				_on_shield_block(ev.enemy, ev.dome_index)
			"repair":
				_on_repair(ev.dome_index)
			"waveCleared":
				_on_wave_cleared()
			"explainStart":
				_show_explanation(ev.fact)
			"explainEnd":
				_hide_explanation()
			"shipHit":
				_on_ship_hit(ev.enemy)
			"breach":
				_on_breach()
			"bossIntro":
				_on_boss_intro(ev.boss)
			"bossIntroEnd":
				_on_boss_intro_end()
			"generatorHit":
				_on_generator_hit(ev.target, ev.points)
			"generatorDown":
				_on_generator_down(ev.target, ev.points)
			"bossCore":
				_on_boss_core(ev.target)
			"bossHit":
				_on_boss_hit(ev.target, ev.points)
			"bossEnrage":
				_on_boss_enrage()
			"bossCharge":
				Sfx.boss_charge(Bosses.boss_charge_ms(_speed_scale) / 1000.0)
			"bossBarrage":
				_on_boss_barrage(ev.hull)
			"bossDefeated":
				_on_boss_defeated(ev.points)
			"freighterHit":
				_on_freighter_hit(ev.enemy, ev.hp)
			"freighterRepair":
				_on_freighter_repair(ev.hp)
			"convoyLeaving":
				_on_convoy_leaving(ev.points)
			"podSpawn":
				_on_pod_spawn(ev.pod)
			"podRescued":
				_on_pod_rescued(ev.pod, ev.points)
			"podLost":
				_on_pod_lost(ev.pod)
			"mineBlast":
				_on_mine_blast(ev.enemy, ev.hull)
			"aceArrive":
				_on_ace_arrive(ev.enemy, ev.appearance)
			"aceHit":
				_on_ace_hit(ev.enemy, ev.points)
			"aceDown":
				_on_ace_down(ev.enemy, ev.points)
			"aceEscape":
				_on_ace_escape(ev.enemy)
			"won":
				_on_mission_end(true)
			"lost":
				_on_mission_end(false)


func _ensure_ship(e: Dictionary, entry_ms: float = 500.0) -> EnemyShip:
	var ship: EnemyShip = _ships.get(e.id)
	if ship == null:
		var look := Assets.enemy_look_for(e.faction, e.cls, e.id)
		var opts := {"glow": Assets.FACTION_COLOR[e.faction], "hp": e.hp, "max_hp": e.max_hp}
		if e.role == "mine":
			var mine: String = Assets.IMG.missions.mine
			look = {"texture": mine, "tint": null} if Assets.has_image(mine) else {"texture": look.texture, "tint": MapGlyphs.MISSION_COLOR.minefield}
			opts.glow = UiTheme.DANGER
			opts.spin = (1.0 if e.id % 2 else -1.0) * 0.5
			opts.core_glow = true
		elif e.role == "ace":
			var ace: String = Assets.IMG.missions.ace
			look = {"texture": ace, "tint": null} if Assets.has_image(ace) else {"texture": look.texture, "tint": MapGlyphs.MISSION_COLOR.ace}
			opts.glow = MapGlyphs.MISSION_COLOR.ace
			opts.tag_color = MapGlyphs.MISSION_COLOR.ace
		ship = EnemyShip.new(_ship_layer, e.x, BattleLayout.ship_screen_y(e.y), Facts.format_problem(e.fact, App.i18n.locale),
			look, BattleLayout.ship_size(e.y) * e.size, opts)
		ship.set_meta("sim_y", float(e.y))
		ship.play_entry(entry_ms)
		_ships[e.id] = ship
	return ship


## A launched drone starts at its carrier and slides out sideways, with a flash at the bay.
func _on_spawn(e: Dictionary, launched_by: Variant) -> void:
	var carrier: EnemyShip = null if launched_by == null else _ships.get(launched_by)
	if carrier != null:
		_slides[e.id] = {"from_x": carrier.position.x, "at": _time_ms}
		var bay_x := carrier.position.x + signf(e.x - carrier.position.x) * carrier.ship_half_width * 0.6
		BattleFx.flash(self, bay_x, carrier.position.y, Assets.FACTION_COLOR[e.faction], 26, 260)
	_ensure_ship(e, 200.0 if carrier != null else 500.0)


## A multi-hp enemy lost one hp: shield ring, metallic clang, pips, tag flips to the next problem.
func _on_armor_hit(e: Dictionary, by_turret: bool, points: int) -> void:
	var ship := _ensure_ship(e)
	var p := {"x": ship.position.x, "y": ship.position.y}
	if by_turret and not _stations.is_empty():
		var i := _nearest_station(p.x)
		BattleFx.beam(self, {"x": float(Battle.DOME_X[i]), "y": _stations[i].top}, p, UiTheme.ACCENT, {"width": 0.32})
	else:
		BattleFx.beam(self, BattleLayout.GUN_LEFT, p, UiTheme.PRIMARY)
		BattleFx.beam(self, BattleLayout.GUN_RIGHT, p, UiTheme.PRIMARY)
	ship.shield_flash().set_hp(e.hp).swap_problem(Facts.format_problem(e.fact, App.i18n.locale))
	BattleFx.sparks(self, p.x, p.y, Assets.FACTION_COLOR[e.faction], 8, 80)
	_float_number(p.x, p.y - ship.ship_size * 0.6, "+%d" % points)
	Sfx.laser()
	PTween.delayed_call(self, 60, func() -> void: Sfx.shield_block())


# ---------------------------------------------------------------- boss (v11)

## Radio subtitle from the crew (`sender`) or, with sender "", a boss taunt in its colour.
func _radio_say(key: String, sender: String) -> void:
	var b = sim.state.boss
	var color: int = Assets.BOSS_COLOR[b.def.faction] if b != null else UiTheme.DANGER
	var crew := sender != ""
	_radio.say({
		"sender": App.t("story.sender." + sender) if crew else (App.t(b.def.name_key) if b != null else ""),
		"line": App.t(key),
		"portrait": Assets.portrait_for(sender) if crew else null,
		"color": UiTheme.PRIMARY if crew else color,
		# Only the boss lines have (optional) clips; mission lines are subtitles.
		"voice_urls": Assets.boss_voice_url_for(key, App.i18n.locale) if key.begins_with("battle.boss.") else [],
		"volume": App.save.settings.sfx_volume,
		"on_show": (func() -> void: Sfx.radio_chirp()) if crew else (func() -> void: Sfx.alien_chatter(1.8)),
	})


func _boss_name(b: Dictionary) -> String:
	var name := App.t(b.def.name_key)
	var tier: int = b.def.tier
	return name if b.def.faction == "final" else "%s %s" % [name, ROMAN[tier] if tier < ROMAN.size() else str(tier)]


func _clear_banners() -> void:
	for obj in get_children():
		if obj.has_meta(BANNER_META):
			PTween.kill_tweens_of(obj)
			obj.queue_free()


## v14 rift arrival: the music drops to the rift's drone, Kito calls the anomaly, the rift grows and the
## warlord tears out of it (BossArrival + Sfx.rift_open/rift_emerge). After the emerge: alarm, WARNING +
## name banner, the taunt, Tarrow's intro line, the boss music; then end_boss_intro().
## The strike times come from Sfx.rift_open (its crackles are baked in) and drive the lightning.
func _on_boss_intro(b: Dictionary) -> void:
	_hide_explanation()
	_clear_banners()
	var color: int = Assets.BOSS_COLOR[b.def.faction]
	if _boss != null and is_instance_valid(_boss):
		_boss.queue_free()
	_boss = BossShip.new(self, Assets.boss_look_for(b.def.faction), color)
	_boss.z_index = UiTheme.DEPTH.enemies - 1
	if _arrival != null and is_instance_valid(_arrival):
		_arrival.destroy()
	var final: bool = b.def.faction == "final"
	var emerge_sec := BossArrival.arrival_emerge_sec(final)
	Sfx.stop_ambience(1.2)
	var strikes := Sfx.rift_open(emerge_sec)
	_arrival = BossArrival.new(self, BossShip.BOSS_SCREEN_X, BossShip.BOSS_SCREEN_Y, _boss, {
		"color": color,
		"final": final,
		"strikes": strikes,
		"camera": _camera,
		"lead_sec": Sfx.RIFT_EMERGE_LEAD,
		"on_emerge_lead": func() -> void: Sfx.rift_emerge(),
		"on_emerge": func() -> void: _after_emerge(b),
		"on_done": func() -> void: _arrival = null,
	})
	_radio_say("battle.boss.anomaly", "kito")


## The warlord is out: alarm, banner and taunt, the boss music, Tarrow's intro line, then the fight.
func _after_emerge(b: Dictionary) -> void:
	var color: int = Assets.BOSS_COLOR[b.def.faction]
	var banner_ms: float = BossArrival.ARRIVAL.banner_after_sec * 1000.0
	var end_ms: float = BossArrival.ARRIVAL.end_after_sec * 1000.0
	PTween.delayed_call(self, banner_ms, func() -> void:
		if _ending:
			return
		Sfx.alarm()
		PTween.delayed_call(self, 1150, func() -> void: Sfx.alarm())
		_show_warning(_boss_name(b), color, end_ms - banner_ms)
		_radio_say("battle.boss.%s.taunt" % b.def.faction, ""))
	PTween.delayed_call(self, banner_ms + BOSS_MUSIC_MS, func() -> void:
		if not _ending:
			Sfx.start_ambience("boss"))
	PTween.delayed_call(self, banner_ms + BOSS_INTRO_LINE_MS, func() -> void: _radio_say("battle.boss.intro", "tarrow"))
	PTween.delayed_call(self, end_ms, func() -> void:
		if not _ending:
			handle_events(sim.end_boss_intro()))


## "WARNING" in red over the boss name in its colour, between hairlines.
func _show_warning(name: String, color: int, hold_ms: float) -> void:
	var banner := Node2D.new()
	banner.position = Vector2(CX, BANNER_Y + 10)
	banner.z_index = UiTheme.DEPTH.overlay - 5
	banner.modulate.a = 0
	banner.set_meta(BANNER_META, true)
	var warn := PText.new(App.t("battle.boss.warning").to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.title, "color": UiTheme.css(UiTheme.DANGER), "letter_spacing": UiTheme.LETTER_SPACING.wide + 4}))
	warn.set_origin(0.5)
	warn.position.y = -16
	var title := PText.new(name.to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.heading, "color": UiTheme.css(color), "letter_spacing": UiTheme.LETTER_SPACING.wide}))
	title.set_origin(0.5)
	title.position.y = 20
	var half := maxf(warn.width, title.width) / 2.0 + 24
	var g := PGraphics.new()
	g.line_style(UiTheme.LINE_WIDTH, UiTheme.DANGER, 0.85)
	g.line_between(-half - 90, 0.5, -half, 0.5)
	g.line_between(half, 0.5, half + 90, 0.5)
	for n in [g, warn, title]:
		banner.add_child(n)
	add_child(banner)
	PTween.add(banner, {"alpha": 1.0}, 200)
	PTween.add(warn, {"alpha": 0.35}, 260, "Linear", {"yoyo": true, "repeat": 4})
	PTween.add(banner, {"alpha": 0.0}, 300, "Linear", {"delay": maxf(0.0, hold_ms - 400), "on_complete": banner.queue_free})


func _on_boss_intro_end() -> void:
	var b = sim.state.boss
	if b == null or _boss == null:
		return
	var items: Array = []
	for g in b.generators:
		items.append({"x": g.x, "problem": Facts.format_problem(g.fact, App.i18n.locale), "hp": g.hp, "max_hp": g.max_hp})
	_boss.set_generators(items)
	Sfx.shield_block()


func _guns_at(p: Dictionary) -> void:
	BattleFx.beam(self, BattleLayout.GUN_LEFT, p, UiTheme.PRIMARY)
	BattleFx.beam(self, BattleLayout.GUN_RIGHT, p, UiTheme.PRIMARY)
	Sfx.laser()


func _on_generator_hit(t: Dictionary, points: int) -> void:
	if _boss == null:
		return
	var p := _boss.generator_point(t.index)
	_guns_at(p)
	_boss.generator_hit(t.index, Facts.format_problem(t.fact, App.i18n.locale), t.hp)
	BattleFx.sparks(self, p.x, p.y, _boss_color(), 8, 80)
	_float_number(p.x, p.y - 26, "+%d" % points)
	PTween.delayed_call(self, 60, func() -> void: Sfx.shield_block())


func _on_generator_down(t: Dictionary, points: int) -> void:
	if _boss == null:
		return
	var p := _boss.generator_point(t.index)
	_guns_at(p)
	_boss.generator_down(t.index)
	BattleFx.ship_explosion(self, p.x, p.y, 70, _boss_color())
	_camera.shake(180, 0.004)
	_float_number(p.x, p.y - 30, "+%d" % points)
	PTween.delayed_call(self, 70, func() -> void: Sfx.hit())


## Shields down: the dome collapses, the core opens, the hp bar appears.
func _on_boss_core(t: Dictionary) -> void:
	var b = sim.state.boss
	if _boss == null or b == null:
		return
	_boss.drop_shield()
	_boss.show_core(Facts.format_problem(t.fact, App.i18n.locale), t.hp, t.max_hp)
	_build_boss_bar(b)
	_radio_say("battle.boss.shieldsDown", "kito")


func _build_boss_bar(b: Dictionary) -> void:
	if not _boss_bar.is_empty() and is_instance_valid(_boss_bar.root):
		_boss_bar.root.queue_free()
	var color: int = Assets.BOSS_COLOR[b.def.faction]
	var root := Node2D.new()
	root.position = Vector2(CX, BOSS_BAR_Y)
	root.z_index = UiTheme.DEPTH.hud
	root.modulate.a = 0
	var name := PText.new(_boss_name(b).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.small, "color": UiTheme.css(color), "letter_spacing": UiTheme.LETTER_SPACING.wide}))
	name.set_origin(0.5, 1)
	name.position.y = -6
	var frame := PGraphics.new()
	frame.fill_style(UiTheme.BG, 0.75)
	frame.fill_rect(-BOSS_BAR_W / 2 - 3, -2, BOSS_BAR_W + 6, BOSS_BAR_H + 4)
	UiPanel.draw_brackets(frame, -BOSS_BAR_W / 2 - 3, -2, BOSS_BAR_W + 6, BOSS_BAR_H + 4, color, 0.8, 5)
	var fill := PGraphics.new()
	for n in [frame, fill, name]:
		root.add_child(n)
	add_child(root)
	_boss_bar = {"root": root, "fill": fill, "max_hp": int(b.def.core_hp)}
	_set_boss_bar(b.def.core_hp)
	PTween.add(root, {"alpha": 1.0}, 400)


func _set_boss_bar(hp: int) -> void:
	var b = sim.state.boss
	if _boss_bar.is_empty() or b == null:
		return
	var color: int = UiTheme.DANGER if b.enraged else Assets.BOSS_COLOR[b.def.faction]
	var f: PGraphics = _boss_bar.fill
	var max_hp: int = _boss_bar.max_hp
	f.clear()
	var w := (BOSS_BAR_W * maxi(0, hp)) / max_hp
	f.fill_style(color, 0.95)
	f.fill_rect(-BOSS_BAR_W / 2, 0, w, BOSS_BAR_H)
	# Segment ticks: one per core problem.
	f.fill_style(UiTheme.BG, 0.9)
	for i in range(1, max_hp):
		f.fill_rect(-BOSS_BAR_W / 2 + (BOSS_BAR_W * i) / max_hp - 1, 0, 2, BOSS_BAR_H)


func _on_boss_hit(t: Dictionary, points: int) -> void:
	if _boss == null:
		return
	var p := _boss.core_point()
	_guns_at(p)
	_boss.core_hit(Facts.format_problem(t.fact, App.i18n.locale) if t.hp > 0 else null, t.hp)
	_set_boss_bar(t.hp)
	BattleFx.sparks(self, p.x, p.y, _boss_color(), 14, 140)
	BattleFx.flash(self, p.x, p.y, UiTheme.WHITE, 60, 200)
	_camera.shake(160, 0.004)
	_float_number(p.x, p.y - 40, "+%d" % points)
	PTween.delayed_call(self, 70, func() -> void: Sfx.hit())


func _on_boss_enrage() -> void:
	if _boss != null:
		_boss.set_enraged(true)
	var b = sim.state.boss
	if b != null and b.core != null:
		_set_boss_bar(b.core.hp)
	_vignette(UiTheme.DANGER, 0.7, 900)
	Sfx.alarm()
	_radio_say("battle.boss.enrage", "tarrow")


## The barrage: a thick beam from the boss nose into the cockpit, heavy shake.
func _on_boss_barrage(hull: int) -> void:
	var from: Dictionary = _boss.nose_point if _boss != null else {"x": CX, "y": 240.0}
	var to := {"x": BattleLayout.COCKPIT.x + _random_from(-30, 30), "y": BattleLayout.COCKPIT.y}
	BattleFx.beam(self, from, to, UiTheme.DANGER, {"width": 4.2, "duration_ms": 520})
	BattleFx.beam(self, from, to, UiTheme.WHITE, {"width": 1.2, "duration_ms": 340})
	BattleFx.flash(self, from.x, from.y, UiTheme.WHITE, 90, 300)
	var impact := PImage.make(self, to.x, to.y, Tex.GLOW)
	impact.set_tint(UiTheme.DANGER)
	impact.material = ParticleBurst.add_material()
	impact.z_index = UiTheme.DEPTH.hud + 3
	PTween.add(impact, {"scale": 4.0, "alpha": 0.0}, 600, "Cubic.easeOut", {"on_complete": impact.queue_free})
	BattleFx.sparks(self, to.x, to.y - 6, UiTheme.DANGER, 24, 220)
	_camera.shake(520, 0.016)
	_vignette(UiTheme.DANGER, 0.9, 800)
	_dash.flicker(600)
	Sfx.enemy_laser()
	PTween.delayed_call(self, HULL_SOUND_DELAY_MS, func() -> void: Sfx.hull_hit())
	if hull == 1:
		_say_low_hull()


func _say_low_hull() -> void:
	if _low_hull_said or sim.state.boss == null:
		return
	_low_hull_said = true
	_radio_say("battle.boss.lowHull", "kito")


## Death: escorts burst, a chain of explosions over the hull, white flash, debris, the big boom.
func _on_boss_defeated(_points: int) -> void:
	_boss_dying = true
	for id in _ships.keys():
		var ship: EnemyShip = _ships[id]
		BattleFx.ship_explosion(self, ship.position.x, ship.position.y, ship.ship_size, UiTheme.PRIMARY)
		_remove_ship(id)
	var ship := _boss
	if not _boss_bar.is_empty():
		PTween.add(_boss_bar.root, {"alpha": 0.0}, 500, "Linear", {"delay": 600})
	if ship == null:
		return
	var core := ship.core_point()
	_guns_at(core)
	ship.start_death()
	var color := _boss_color()
	var count := 12
	for i in count:
		PTween.delayed_call(self, (BOSS_EXPLOSIONS_MS * i) / count + _random_from(0, 120), func() -> void:
			if not is_instance_valid(ship) or ship.is_queued_for_deletion():
				return
			var p := ship.random_hull_point()
			var tint := color if i % 2 else UiTheme.PRIMARY
			BattleFx.ship_explosion(self, p.x, p.y, _random_from(90, 170), tint)
			Explosion.explode(self, p.x, p.y, tint, _random_from(0.9, 1.5))
			ship.burn(p, (i + 1) / float(count))
			_camera.shake(160, 0.006)
			if i % 3 == 0:
				Sfx.hit())
	PTween.delayed_call(self, BOSS_EXPLOSIONS_MS, func() -> void:
		var white := _full_rect(UiTheme.WHITE, 0.95, UiTheme.DEPTH.overlay - 4)
		add_child(white)
		PTween.add(white, {"alpha": 0.0}, 700, "Quad.easeOut", {"on_complete": white.queue_free})
		var sx := ship.position.x
		var sy := ship.position.y
		BattleFx.ship_explosion(self, sx, sy, 420, color)
		Explosion.explode(self, sx, sy, UiTheme.WHITE, 3)
		Explosion.explode(self, sx - 140, sy, color, 2)
		Explosion.explode(self, sx + 140, sy, color, 2)
		for k in 4:
			BattleFx.debris(self, sx + _random_from(-160, 160), sy + _random_from(-50, 50), 14, 90)
		_camera.shake(700, 0.018, true)
		Sfx.boss_explosion()
		ship.queue_free()
		if _boss == ship:
			_boss = null
		Sfx.start_ambience("battle"))
	PTween.delayed_call(self, BOSS_EXPLOSIONS_MS + 200, func() -> void: _radio_say("battle.boss.victory", "tarrow"))


func _boss_color() -> int:
	var b = sim.state.boss
	return Assets.BOSS_COLOR[b.def.faction] if b != null else UiTheme.DANGER


# ---------------------------------------------------------------- mission types (v13)

## Builds what the mission puts on the field: the freighter, the HUD line, the overlay graphics.
func _build_mission() -> void:
	_mission_gfx = PGraphics.new()
	_mission_gfx.z_index = UiTheme.DEPTH.enemies + 2
	add_child(_mission_gfx)
	var f = sim.state.freighter
	if f != null:
		_freighter = FreighterShip.new(self, f.x, FREIGHTER_SCREEN_Y, f.max_hp)
		_freighter.z_index = UiTheme.DEPTH.enemies - 2
	var color: int = MapGlyphs.MISSION_COLOR[_mission]
	var root := Node2D.new()
	root.position = Vector2(MHUD_X, MHUD_Y)
	root.z_index = UiTheme.DEPTH.hud
	var icon := PGraphics.new()
	MapGlyphs.draw_mission_glyph(icon, _mission, 8, 0, 16, color, 1)
	var name := PText.new(App.t("mission.%s.name" % _mission).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.small, "color": UiTheme.css(color), "letter_spacing": UiTheme.LETTER_SPACING.caps}))
	name.set_origin(0, 0.5)
	name.position.x = 24
	var text := PText.new("", TextStyles.numeral({"font_size": UiTheme.SIZES.label, "color": UiTheme.css(color)}))
	text.set_origin(0, 0.5)
	text.position.x = name.position.x + name.width + 14
	var pips := PGraphics.new()
	pips.position.x = name.position.x + name.width + 14
	for n in [icon, name, text, pips]:
		root.add_child(n)
	add_child(root)
	_mission_hud = {"root": root, "text": text, "pips": pips}


## Per-frame mission HUD: the rescue counter, the ace's hp and its stay timer ring.
func _render_mission() -> void:
	var s := sim.state
	if not _mission_hud.is_empty() and s.rescue != null:
		var text: PText = _mission_hud.text
		var v := App.t("mission.hud.pods", {"saved": s.rescue.saved, "total": s.rescue.total})
		if text.text != v:
			text.set_text(v)
		text.set_color(UiTheme.css(UiTheme.DANGER) if s.rescue.lost > s.rescue.total - s.rescue.needed
			else UiTheme.css(MapGlyphs.MISSION_COLOR.rescue))
	if not _mission_hud.is_empty() and s.ace != null:
		var g: PGraphics = _mission_hud.pips
		g.clear()
		for i in s.ace.max_hp:
			if s.ace.down or i >= s.ace.hp:
				g.line_style(1, MapGlyphs.MISSION_COLOR.ace, 0.6)
				g.stroke_rect(i * 14 + 0.5, -2.5, 10, 5)
			else:
				g.fill_style(MapGlyphs.MISSION_COLOR.ace, 1)
				g.fill_rect(i * 14, -3, 10, 6)
	var mg := _mission_gfx
	if mg == null:
		return
	mg.clear()
	var ace = null
	for e in s.enemies:
		if e.role == "ace":
			ace = e
			break
	var ship: EnemyShip = _ships.get(ace.id) if ace != null else null
	if ace != null and ship != null:
		# Gold timer ring: the share of its stay left before it fires and warps out.
		var stay := Missions.ACE_STAY_MS / _speed_scale
		var left := clampf(1 - (s.time_ms - ace.spawned_at) / stay, 0.0, 1.0)
		var r := ship.ship_size * 0.62 + 6
		var sx := ship.position.x
		var sy := ship.position.y
		mg.line_style(2, MapGlyphs.MISSION_COLOR.ace, 0.85)
		mg.begin_path()
		mg.arc(sx, sy, r, -PI / 2, -PI / 2 + PI * 2 * left, false)
		mg.stroke_path()
		mg.line_style(1, MapGlyphs.MISSION_COLOR.ace, 0.25)
		mg.stroke_circle(sx, sy, r + 4)


## Start of the mission: its icon, name and goal under the wave banner, and the mission's own sound.
func _show_mission_banner() -> void:
	var color: int = MapGlyphs.MISSION_COLOR[_mission]
	var banner := Node2D.new()
	banner.position = Vector2(CX, BANNER_Y + 58)
	banner.z_index = UiTheme.DEPTH.overlay - 5
	banner.modulate.a = 0
	banner.set_meta(BANNER_META, true)
	var name := PText.new(App.t("mission.%s.name" % _mission).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.title, "color": UiTheme.css(color), "letter_spacing": UiTheme.LETTER_SPACING.wide}))
	name.set_origin(0.5)
	name.position.x = 14
	var goal := PText.new(App.t("mission.%s.goal" % _mission), TextStyles.caps({
		"font_size": UiTheme.SIZES.label, "color": UiTheme.css(UiTheme.TEXT), "letter_spacing": UiTheme.LETTER_SPACING.caps}))
	goal.set_origin(0.5)
	goal.position.y = 34
	var g := PGraphics.new()
	MapGlyphs.draw_mission_glyph(g, _mission, name.position.x - name.width / 2.0 - 22, 0, 26, color, 1)
	var half := maxf(name.width / 2.0 + 40, goal.width / 2.0 + 10)
	g.line_style(UiTheme.LINE_WIDTH, color, 0.7)
	g.line_between(-half - 60, 18.5, -half, 18.5)
	g.line_between(half, 18.5, half + 60, 18.5)
	var plate := PGraphics.new()
	plate.fill_style(UiTheme.BG, 0.45)
	plate.fill_rect(-(half * 2 + 40) / 2.0, 16 - 42, half * 2 + 40, 84)
	for n in [plate, g, name, goal]:
		banner.add_child(n)
	add_child(banner)
	PTween.add(banner, {"alpha": 1.0, "y": BANNER_Y + 52}, 320, "Cubic.easeOut", {"delay": 150})
	PTween.add(banner, {"alpha": 0.0}, 350, "Linear", {"delay": MISSION_BANNER_MS - 350, "on_complete": banner.queue_free})
	match _mission:
		"convoy":
			PTween.delayed_call(self, 300, func() -> void: Sfx.convoy_horn())
		"rescue":
			PTween.delayed_call(self, 300, func() -> void: Sfx.radio_chirp())
		"minefield":
			for i in 3:
				PTween.delayed_call(self, 300 + i * 160, func() -> void: Sfx.proximity_beep(0.3))
		"ace":
			PTween.delayed_call(self, 500, func() -> void: Sfx.alien_chatter(1.2))


## Minefield: a parking-sensor beep, faster and higher as the lowest mine closes in.
func _proximity_beeps(dt: float) -> void:
	if _mission != "minefield" or _ending or sim.state.phase != "spawning":
		return
	var lowest := -INF
	for e in sim.state.enemies:
		lowest = maxf(lowest, e.y)
	if lowest < BEEP_FROM_Y:
		_beep_clock = 0
		return
	var k := clampf((lowest - BEEP_FROM_Y) / (Battle.IMPACT_Y - BEEP_FROM_Y), 0.0, 1.0)
	_beep_clock -= dt
	if _beep_clock > 0:
		return
	_beep_clock = BEEP_SLOW_MS + (BEEP_FAST_MS - BEEP_SLOW_MS) * k
	Sfx.proximity_beep(k)


# ---- convoy

func _on_freighter_hit(e: Dictionary, hp: int) -> void:
	var from := _ship_point(e)
	_remove_ship(e.id)
	var fr := _freighter
	var to: Dictionary = fr.hit_point(from.x) if fr != null else {"x": from.x, "y": FREIGHTER_SCREEN_Y}
	BattleFx.beam(self, from, to, UiTheme.DANGER, {"width": 1.4, "duration_ms": 300})
	BattleFx.beam(self, from, to, UiTheme.WHITE, {"width": 0.35, "duration_ms": 200})
	BattleFx.ship_explosion(self, from.x, from.y, 30, UiTheme.DANGER)
	PTween.delayed_call(self, 90, func() -> void:
		BattleFx.ship_explosion(self, to.x, to.y, 52, 0xff7a2a)
		BattleFx.sparks(self, to.x, to.y, 0xffb347, 14, 120)
		BattleFx.debris(self, to.x, to.y, 6, 50))
	if fr != null:
		fr.set_hp(hp)
	_camera.shake(420.0 if hp == 0 else 200.0, 0.008 if hp == 0 else 0.0035)
	Sfx.enemy_laser()
	PTween.delayed_call(self, 90, func() -> void:
		if hp == 0:
			Sfx.station_destroyed()
		else:
			Sfx.miss())
	if hp == 0 and fr != null:
		for i in 6:
			PTween.delayed_call(self, i * 140, func() -> void:
				var p := fr.hit_point(fr.position.x + _random_from(-140, 140))
				BattleFx.ship_explosion(self, p.x, p.y, _random_from(50, 90), 0xff7a2a)
				Explosion.explode(self, p.x, p.y, 0xff7a2a, 1))
		PTween.add(fr, {"alpha": 0.25}, 600, "Linear", {"delay": 700})


func _on_freighter_repair(hp: int) -> void:
	var fr := _freighter
	if fr == null:
		return
	fr.set_hp(hp)
	BattleFx.flash(self, fr.position.x, fr.position.y, UiTheme.OK, 120, 600)
	BattleFx.ring(self, fr.position.x, fr.position.y, 60, UiTheme.OK)
	Sfx.repair()


func _on_convoy_leaving(points: int) -> void:
	var fr := _freighter
	_show_banner(App.t("mission.banner.convoyLeaving"), 1600, MapGlyphs.MISSION_COLOR.convoy)
	Sfx.convoy_horn()
	if fr == null:
		return
	fr.set_leaving()
	BattleFx.flash(self, fr.position.x - 160, fr.position.y, MapGlyphs.MISSION_COLOR.convoy, 90, 500)
	if points > 0:
		_float_number(fr.position.x, fr.position.y - 50, "+%d" % points)


# ---- rescue

func _ensure_pod(p: Dictionary) -> EnemyShip:
	var pod: EnemyShip = _pod_ships.get(p.id)
	if pod == null:
		var key: String = Assets.IMG.missions.pod
		var look := {"texture": key, "tint": null} if Assets.has_image(key) \
			else {"texture": Assets.IMG.ships.enemyC, "tint": MapGlyphs.MISSION_COLOR.rescue}
		pod = EnemyShip.new(_ship_layer, p.x, BattleLayout.ship_screen_y(p.y), Facts.format_problem(p.fact, App.i18n.locale), look, 78,
			{"glow": MapGlyphs.MISSION_COLOR.rescue, "tag_color": MapGlyphs.MISSION_COLOR.rescue})
		pod.set_meta("sim_y", float(p.y))
		pod.play_entry(400)
		_pod_ships[p.id] = pod
	return pod


func _on_pod_spawn(p: Dictionary) -> void:
	_ensure_pod(p)
	Sfx.radio_chirp()


## Tractor beam: a teal cone from the ship to the pod, which is pulled in and lands with a flash.
func _on_pod_rescued(p: Dictionary, points: int) -> void:
	var pod: EnemyShip = _pod_ships.get(p.id)
	_pod_ships.erase(p.id)
	_tag_sides.erase(p.id)
	var from := Vector2(pod.position.x, pod.position.y) if pod != null else Vector2(p.x, BattleLayout.ship_screen_y(p.y))
	var to := Vector2(BattleLayout.COCKPIT.x, BattleLayout.COCKPIT.y - 30)
	var cone := PGraphics.new()
	cone.z_index = UiTheme.DEPTH.enemies - 1
	cone.material = ParticleBurst.add_material()
	add_child(cone)
	var rescue_color: int = MapGlyphs.MISSION_COLOR.rescue
	var draw_cone := func(k: float) -> void:
		var x := from.x + (to.x - from.x) * k
		var y := from.y + (to.y - from.y) * k
		cone.clear()
		cone.fill_style(rescue_color, 0.16)
		cone.fill_triangle(to.x - 34, to.y, to.x + 34, to.y, x, y)
		cone.line_style(1, rescue_color, 0.7)
		cone.line_between(to.x - 34, to.y, x - 6, y)
		cone.line_between(to.x + 34, to.y, x + 6, y)
		for i in range(1, 5):
			var q := fmod(_time_ms / 300.0 + i / 5.0, 1.0)
			cone.line_style(1, rescue_color, 0.5 * (1 - q))
			cone.stroke_ellipse(x + (to.x - x) * q, y + (to.y - y) * q, 12 + 50 * q, 5 + 14 * q)
		if pod != null and is_instance_valid(pod):
			pod.position = Vector2(x, y)
			pod.scale = Vector2.ONE * (1 - 0.7 * k)
	draw_cone.call(0.0)
	if pod != null:
		pod.hide_tag()
	var tw := cone.create_tween()
	tw.tween_method(draw_cone, 0.0, 1.0, TRACTOR_MS / 1000.0).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	tw.tween_callback(func() -> void:
		if pod != null and is_instance_valid(pod):
			pod.queue_free()
		BattleFx.flash(self, to.x, to.y, rescue_color, 70, 400)
		BattleFx.ring(self, to.x, to.y, 30, rescue_color)
		PTween.add(cone, {"alpha": 0.0}, 200, "Linear", {"on_complete": cone.queue_free})
		if not _mission_hud.is_empty():
			var t: PText = _mission_hud.text
			t.scale = Vector2.ONE * 1.35
			PTween.add(t, {"scale": 1.0}, 300, "Back.easeOut"))
	_float_number(from.x, from.y - 30, "+%d" % points)
	Sfx.tractor_beam(TRACTOR_MS / 1000.0)


## A pod reached the far edge: the enemy picks it off with two shots from above.
func _on_pod_lost(p: Dictionary) -> void:
	var pod: EnemyShip = _pod_ships.get(p.id)
	_pod_ships.erase(p.id)
	_tag_sides.erase(p.id)
	var at := {"x": pod.position.x if pod != null else float(p.x), "y": pod.position.y if pod != null else BattleLayout.ship_screen_y(p.y)}
	for dx in [-160, 120]:
		BattleFx.beam(self, {"x": at.x + dx, "y": -10.0}, at, UiTheme.DANGER, {"width": 1.2, "duration_ms": 260})
	PTween.delayed_call(self, 80, func() -> void:
		BattleFx.ship_explosion(self, at.x, at.y, 60, UiTheme.DANGER)
		BattleFx.debris(self, at.x, at.y, 8, 60))
	if pod != null:
		pod.queue_free()
	Sfx.enemy_laser()
	PTween.delayed_call(self, 90, func() -> void: Sfx.hit())
	_vignette(UiTheme.DANGER, 0.35, 400)


# ---- minefield

func _on_mine_blast(e: Dictionary, hull: int) -> void:
	var p := _ship_point(e)
	_remove_ship(e.id)
	var at := {"x": p.x, "y": maxf(p.y, BattleLayout.COCKPIT.y - 70)}
	var mc: int = MapGlyphs.MISSION_COLOR.minefield
	BattleFx.ship_explosion(self, at.x, at.y, 120, mc)
	Explosion.explode(self, at.x, at.y, mc, 1.6)
	BattleFx.ring(self, at.x, at.y, 90, mc)
	BattleFx.flash(self, at.x, at.y, UiTheme.WHITE, 140, 260)
	BattleFx.sparks(self, at.x, at.y, UiTheme.DANGER, 20, 200)
	_camera.shake(460, 0.014)
	_vignette(UiTheme.DANGER, 0.85, 700)
	_dash.flicker(500)
	Sfx.station_destroyed()
	PTween.delayed_call(self, HULL_SOUND_DELAY_MS, func() -> void: Sfx.hull_hit())
	if hull == 1:
		PTween.delayed_call(self, 400, func() -> void: _radio_say("battle.boss.lowHull", "kito"))


# ---- ace

func _ace_name() -> String:
	var ace = sim.state.ace
	return str(ace.name) if ace != null else ""


## A vertical light streak (Phaser rectangle w x h, additive) at (x, y) with origin (0.5, oy).
func _streak(x: float, y: float, w: float, h: float, color: int, alpha: float, oy: float) -> PGraphics:
	var g := PGraphics.new()
	g.position = Vector2(x, y)
	g.z_index = UiTheme.DEPTH.fx
	g.material = ParticleBurst.add_material()
	g.fill_style(color, alpha)
	g.fill_rect(-w / 2, -h * oy, w, h)
	add_child(g)
	return g


## The ace warps in: a white streak, a gold ring; the first time a gold "ACE: name" banner and its taunt.
func _on_ace_arrive(e: Dictionary, appearance: int) -> void:
	var ship := _ensure_ship(e, 260)
	var p := ship.position
	var streak := _streak(p.x, p.y - 200, 6, 420, UiTheme.WHITE, 0.9, 0.5)
	PTween.add(streak, {"scale_x": 0.1, "alpha": 0.0}, 380, "Quad.easeOut", {"on_complete": streak.queue_free})
	BattleFx.flash(self, p.x, p.y, MapGlyphs.MISSION_COLOR.ace, 110, 420)
	BattleFx.ring(self, p.x, p.y, 70, MapGlyphs.MISSION_COLOR.ace)
	Sfx.warp(false)
	if appearance == 1:
		_show_banner(App.t("mission.ace.banner", {"name": _ace_name()}), 2200, MapGlyphs.MISSION_COLOR.ace)
	PTween.delayed_call(self, 350, func() -> void: _ace_say("mission.ace.taunt.%d" % mini(3, appearance)))


## The ace's radio taunt: alien chatter with a gold subtitle.
func _ace_say(key: String) -> void:
	_radio.say({
		"sender": App.t("mission.ace.banner", {"name": _ace_name()}),
		"line": App.t(key, {"name": _ace_name()}),
		"portrait": null,
		"color": MapGlyphs.MISSION_COLOR.ace,
		"voice_urls": [],
		"volume": App.save.settings.sfx_volume,
		"on_show": func() -> void: Sfx.alien_chatter(1.4),
	})


func _on_ace_hit(e: Dictionary, points: int) -> void:
	var ship := _ensure_ship(e)
	var p := {"x": ship.position.x, "y": ship.position.y}
	_guns_at(p)
	ship.shield_flash().set_hp(e.hp).swap_problem(Facts.format_problem(e.fact, App.i18n.locale))
	BattleFx.sparks(self, p.x, p.y, MapGlyphs.MISSION_COLOR.ace, 12, 110)
	_float_number(p.x, p.y - ship.ship_size * 0.6, "+%d" % points)
	PTween.delayed_call(self, 60, func() -> void: Sfx.shield_block())


func _on_ace_down(e: Dictionary, points: int) -> void:
	var p := _ship_point(e)
	var size: float = _ships[e.id].ship_size if _ships.has(e.id) else 70.0
	_remove_ship(e.id)
	_guns_at(p)
	var ac: int = MapGlyphs.MISSION_COLOR.ace
	BattleFx.ship_explosion(self, p.x, p.y, size * 2, ac)
	Explosion.explode(self, p.x, p.y, ac, 1.8)
	BattleFx.ring(self, p.x, p.y, size * 1.4, ac)
	for i in 3:
		PTween.delayed_call(self, 120 + i * 130, func() -> void:
			BattleFx.ship_explosion(self, p.x + _random_from(-30, 30), p.y + _random_from(-20, 20), size, UiTheme.PRIMARY))
	BattleFx.debris(self, p.x, p.y, 14, 90)
	_camera.shake(380, 0.009)
	_float_number(p.x, p.y - 40, "+%d" % points)
	_show_banner(App.t("mission.banner.aceDown"), 1600, ac)
	Sfx.laser()
	PTween.delayed_call(self, 70, func() -> void: Sfx.station_destroyed())
	PTween.delayed_call(self, 700, func() -> void: _radio_say("mission.ace.down", "tarrow"))


## It warps out: a streak shoots upward and the ship is gone.
func _on_ace_escape(e: Dictionary) -> void:
	var p := _ship_point(e)
	_remove_ship(e.id)
	var streak := _streak(p.x, p.y, 8, 420, MapGlyphs.MISSION_COLOR.ace, 0.8, 1.0)
	PTween.add(streak, {"scale_y": 1.6, "scale_x": 0.1, "alpha": 0.0}, 420, "Quad.easeIn", {"on_complete": streak.queue_free})
	BattleFx.flash(self, p.x, p.y, UiTheme.WHITE, 70, 260)
	Sfx.warp(true)


# ---------------------------------------------------------------- new contact

func _show_contact(e: Dictionary, key: String) -> void:
	_close_contact(false)
	# A wave banner still fading would sit across the card.
	_clear_banners()
	App.save = Save.add_contact(App.save, key)
	App.persist()
	var base := "battle.contact.%s.%s" % [e.faction, e.cls]
	_contact_dim = _full_rect(UiTheme.BG, 0.55, UiTheme.DEPTH.overlay - 20, true)
	_contact_dim.modulate.a = 0
	_contact_dim.gui_input.connect(func(ev: InputEvent) -> void:
		if (ev is InputEventMouseButton or ev is InputEventScreenTouch) and ev.pressed:
			_try_close_contact())
	add_child(_contact_dim)
	PTween.add(_contact_dim, {"alpha": 1.0}, 200)
	_contact_card = ContactCard.new(self, CX, 290, {
		"title": App.t("battle.contact.title"),
		"name": App.t(base + ".name"),
		"line": App.t(base + ".line"),
		"sender": App.t("story.sender.tarrow"),
		"portrait": Assets.portrait_for("tarrow"),
		"hint": App.t("battle.contact.hint." + str(e.cls)),
		"hp": Enemies.CLASS_DEFS[e.cls].hp,
		"look": Assets.enemy_look_for(e.faction, e.cls, e.id),
		"color": Assets.FACTION_COLOR[e.faction],
	})
	_contact_card.z_index = UiTheme.DEPTH.overlay - 10
	_contact_card.scale = Vector2.ONE * 0.94
	_contact_card.modulate.a = 0
	PTween.add(_contact_card, {"alpha": 1.0, "scale": 1.0}, 220, "Quad.easeOut")
	_contact_opened_at = _time_ms
	_contact_timer = PTween.delayed_call(self, CONTACT_AUTO_MS, func() -> void: _close_contact(true))
	Sfx.radio_chirp()
	PTween.delayed_call(self, 250, func() -> void: Sfx.alien_chatter(1.6))
	_contact_voice.play(Assets.voice_url_for(base + ".line", App.i18n.locale), App.save.settings.sfx_volume)


## Any key or tap: closes the card once it has been open CONTACT_MIN_MS.
func _try_close_contact() -> void:
	if _contact_card != null and _time_ms - _contact_opened_at >= CONTACT_MIN_MS:
		_close_contact(true)


## Removes the card; `resume` ends the sim's contact phase.
func _close_contact(resume: bool) -> void:
	if _contact_timer != null and _contact_timer.is_valid():
		_contact_timer.kill()
	_contact_timer = null
	if _contact_voice != null:
		_contact_voice.stop()
	for obj in [_contact_dim, _contact_card]:
		if obj == null or not is_instance_valid(obj):
			continue
		PTween.kill_tweens_of(obj)
		if obj is Control:
			(obj as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
		PTween.add(obj, {"alpha": 0.0}, 160, "Linear", {"on_complete": obj.queue_free})
	var was := _contact_card != null
	_contact_dim = null
	_contact_card = null
	if resume and was:
		handle_events(sim.end_contact())


func _remove_ship(id: int) -> void:
	var ship: EnemyShip = _ships.get(id)
	if ship != null:
		ship.destroy()
	_ships.erase(id)
	_tag_sides.erase(id)
	_slides.erase(id)


## Where the enemy is drawn right now (the live ship if it exists).
func _ship_point(e: Dictionary) -> Dictionary:
	var ship: EnemyShip = _ships.get(e.id)
	return {"x": ship.position.x, "y": ship.position.y} if ship != null else {"x": float(e.x), "y": BattleLayout.ship_screen_y(e.y)}


func _ship_size_of(e: Dictionary) -> float:
	var ship: EnemyShip = _ships.get(e.id)
	return ship.ship_size if ship != null else BattleLayout.ship_size(e.y)


func _on_kill(e: Dictionary, by_turret: bool, points: int) -> void:
	var p := _ship_point(e)
	var size := _ship_size_of(e)
	_remove_ship(e.id)
	if by_turret and not _stations.is_empty():
		var i := _nearest_station(p.x)
		BattleFx.beam(self, {"x": float(Battle.DOME_X[i]), "y": _stations[i].top}, p, UiTheme.ACCENT, {"width": 0.32})
	else:
		BattleFx.beam(self, BattleLayout.GUN_LEFT, p, UiTheme.PRIMARY)
		BattleFx.beam(self, BattleLayout.GUN_RIGHT, p, UiTheme.PRIMARY)
	BattleFx.ship_explosion(self, p.x, p.y, size, UiTheme.ACCENT if by_turret else UiTheme.PRIMARY)
	if e.role == "mine":
		# A mine goes off: an orange shock ring and a second flash.
		var mc: int = MapGlyphs.MISSION_COLOR.minefield
		BattleFx.ring(self, p.x, p.y, size * 0.9, mc)
		BattleFx.flash(self, p.x, p.y, mc, size * 1.4, 260)
		Explosion.explode(self, p.x, p.y, mc, 0.8)
	_float_number(p.x, p.y - size * 0.6, "+%d" % points)
	Sfx.laser()
	PTween.delayed_call(self, 70, func() -> void: Sfx.hit())


## The guns fire and miss: both beams converge beside the lowest enemy and carry on into space.
func _on_wrong() -> void:
	var lowest = null
	for e in sim.state.enemies:
		if lowest == null or e.y > lowest.y:
			lowest = e
	var aim: Dictionary
	if lowest != null:
		aim = BattleLayout.miss_point(_ship_point(lowest), randf())
	else:
		aim = {"x": CX + _random_from(-220, 220), "y": _random_from(140, 300)}
	BattleFx.beam(self, BattleLayout.GUN_LEFT, aim, UiTheme.PRIMARY, {"fade_into": true})
	BattleFx.beam(self, BattleLayout.GUN_RIGHT, aim, UiTheme.PRIMARY, {"fade_into": true})
	BattleFx.flash(self, aim.x, aim.y, UiTheme.PRIMARY_DIM, 18, 180)
	Sfx.laser_miss()
	PTween.delayed_call(self, WRONG_SOUND_DELAY_MS, func() -> void: Sfx.wrong())
	_dash.shake_input()


## `destroyed`: the station's last hp; it blows up into a debris field (Station.set_hp) with its own sound.
func _on_impact(e: Dictionary, dome_index: int, destroyed: bool) -> void:
	var p := _ship_point(e)
	_remove_ship(e.id)
	if dome_index < 0 or dome_index >= _stations.size():
		return
	var st: Station = _stations[dome_index]
	BattleFx.ship_explosion(self, (p.x + st.x) / 2.0, st.top, 46, UiTheme.DANGER)
	BattleFx.sparks(self, st.x, BattleLayout.STATION_Y, UiTheme.DANGER, 10, 90)
	if destroyed:
		_camera.shake(320, 0.0045)
		Sfx.station_destroyed()
		return
	_camera.shake(200, 0.003)
	Sfx.miss()


## The shield absorbed an impact: a teal hex flashes over the station and the ship bursts against it.
func _on_shield_block(e: Dictionary, dome_index: int) -> void:
	var size := _ship_size_of(e)
	_remove_ship(e.id)
	if dome_index < 0 or dome_index >= _stations.size():
		return
	var st: Station = _stations[dome_index]
	BattleFx.hex_shield(self, st.x, BattleLayout.STATION_Y, 42)
	BattleFx.ship_explosion(self, st.x, BattleLayout.STATION_Y - 40, size, UiTheme.ACCENT)
	Sfx.shield_block()


func _on_repair(dome_index: int) -> void:
	if dome_index < 0 or dome_index >= _stations.size():
		return
	var st: Station = _stations[dome_index]
	BattleFx.flash(self, st.x, BattleLayout.STATION_Y, UiTheme.OK, 70, 600)
	BattleFx.ring(self, st.x, BattleLayout.STATION_Y, 26, UiTheme.OK)
	Sfx.repair()


func _on_wave_cleared() -> void:
	_hide_explanation()
	_show_banner(App.t("battle.banner.waveCleared"), WAVE_CLEARED_BANNER_MS, UiTheme.OK)
	PTween.delayed_call(self, WAVE_CLEARED_BANNER_MS, _after_wave_cleared)


func _after_wave_cleared() -> void:
	if _ending:
		return
	if sim.offers().is_empty() or not ResourceLoader.exists(App.SCENES.upgrade):
		# Everything is at max tier: no reward screen, straight into the next wave.
		# (Also while the Upgrade scene is not there.)
		handle_events(sim.next_wave())
		_show_wave_banner()
		return
	_pause_for_overlay()
	App.launch("upgrade", {"sim": sim})


## Phaser scene.pause() before launching an overlay; the next update after App.resume_scene is the RESUME event.
func _pause_for_overlay() -> void:
	_resume_pending = true
	App.pause_scene(scene_name)


## Back from the Upgrade overlay (sim.pick_upgrade() or sim.next_wave() has been called).
func _on_resume() -> void:
	if _quiet_resume:
		_quiet_resume = false
		return
	# The boss wave opens with the boss warning instead of the wave banner.
	if sim.is_boss_wave():
		return
	_show_wave_banner()


# ---------------------------------------------------------------- attack and boarding

## An armed ship fired: a thick red beam into the cockpit, shake, red vignette, console flicker.
func _on_ship_hit(e: Dictionary) -> void:
	var ship: EnemyShip = _ships.get(e.id)
	var from: Dictionary = ship.nose if ship != null else {"x": float(e.x), "y": BattleLayout.ship_screen_y(e.y) + BattleLayout.ship_size(e.y) * 0.42}
	var to := {"x": BattleLayout.COCKPIT.x + _random_from(-40, 40), "y": BattleLayout.COCKPIT.y}
	BattleFx.beam(self, from, to, UiTheme.DANGER, {"width": 1.6, "duration_ms": 320})
	BattleFx.beam(self, from, to, UiTheme.WHITE, {"width": 0.35, "duration_ms": 200})
	BattleFx.flash(self, from.x, from.y, UiTheme.WHITE, 34, 220)
	var impact := PImage.make(self, to.x, to.y, Tex.GLOW)
	impact.set_tint(UiTheme.DANGER)
	impact.material = ParticleBurst.add_material()
	impact.z_index = UiTheme.DEPTH.hud + 3
	impact.scale = Vector2.ONE * 0.6
	PTween.add(impact, {"scale": 2.2, "alpha": 0.0}, 450, "Cubic.easeOut", {"on_complete": impact.queue_free})
	BattleFx.sparks(self, to.x, to.y - 6, UiTheme.DANGER, 12, 140)
	_camera.shake(HIT_SHAKE_MS, 0.007)
	_vignette(UiTheme.DANGER, 0.65, 520)
	_dash.flicker()
	Sfx.enemy_laser()
	PTween.delayed_call(self, HULL_SOUND_DELAY_MS, func() -> void: Sfx.hull_hit())
	if sim.state.hull == 1:
		_say_low_hull()


## Full-screen edge glow that fades from `peak` alpha.
func _vignette(color: int, peak: float, duration_ms: float) -> void:
	var v := PImage.make(self, CX, H / 2.0, Tex.VIGNETTE)
	v.set_display_size(UiTheme.GAME_WIDTH, H)
	v.set_tint(color)
	v.z_index = UiTheme.DEPTH.overlay - 30
	v.set_alpha(peak)
	PTween.add(v, {"alpha": 0.0}, duration_ms, "Quad.easeIn", {"on_complete": v.queue_free})


## Phaser rectangle over the whole view: `fill_alpha` is the fill, the node alpha (modulate) the object alpha.
func _full_rect(color: int, fill_alpha: float, z: int, interactive: bool = false) -> ColorRect:
	var r := ColorRect.new()
	r.size = Vector2(UiTheme.GAME_WIDTH, H)
	r.color = UiTheme.color(color, fill_alpha)
	r.mouse_filter = Control.MOUSE_FILTER_STOP if interactive else Control.MOUSE_FILTER_IGNORE
	r.z_index = z
	return r


## Hull at 0: alarm, long shake, white-red flash, then the Boarding scene over the paused battle.
func _on_breach() -> void:
	if _breaching or _ending:
		return
	_breaching = true
	_hide_explanation()
	_close_pause()
	Sfx.breach_alarm()
	_camera.shake(BREACH_MS, 0.009)
	var white := _full_rect(UiTheme.WHITE, 0.85, UiTheme.DEPTH.overlay - 4)
	var red := _full_rect(UiTheme.DANGER, 0.0, UiTheme.DEPTH.overlay - 5)
	add_child(white)
	add_child(red)
	var edge := PImage.make(self, CX, H / 2.0, Tex.VIGNETTE)
	edge.set_display_size(UiTheme.GAME_WIDTH, H)
	edge.set_tint(UiTheme.DANGER)
	edge.z_index = UiTheme.DEPTH.overlay - 6
	edge.set_alpha(0)
	_breach_fx = [white, red, edge]
	PTween.add(white, {"alpha": 0.0}, 260, "Quad.easeOut")
	red.modulate.a = 1.0
	PTween.add(red, {"alpha": 0.35}, 300, "Linear", {"yoyo": true, "repeat": 2})
	PTween.add(edge, {"alpha": 1.0}, 500, "Linear")
	_dash.flicker(BREACH_MS)
	PTween.delayed_call(self, BREACH_MS, _launch_boarding)


func _launch_boarding() -> void:
	if _ending or not is_inside_tree():
		return
	for o in _breach_fx:
		if is_instance_valid(o):
			o.queue_free()
	_breach_fx = []
	var s := sim.state
	var d := {
		"facts": sim.boarding_facts(),
		"seed": int(sim.config.seed + 7919 * (s.boardings + 1)) % 0x7fffffff,
		"speed_scale": _speed_scale,
		"density": sim.config.density,
		"on_done": _on_boarding_done,
	}
	if _dev.has("boarding"):
		d.dev = _dev.boarding
	if _dev.get("keypad", false):
		d.dev = d.get("dev", {}).duplicate()
		d.dev.keypad = true
	_pause_for_overlay()
	App.launch("boarding", d)


## Boarding finished: resolve it in the sim, resume, and end the mission if the ship was lost.
func _on_boarding_done(result: Dictionary) -> void:
	_breaching = false
	var events := sim.resolve_boarding(result)
	_quiet_resume = true
	App.resume_scene(scene_name)
	handle_events(events)


func _on_mission_end(won: bool) -> void:
	if _ending:
		return
	_ending = true
	_hide_explanation()
	_close_pause()
	if won and _boss_dying:
		# The death sequence plays first.
		PTween.delayed_call(self, BOSS_DEATH_MS, func() -> void:
			Sfx.win()
			_show_banner(App.t("battle.banner.won"), END_BANNER_MS, UiTheme.OK)
			PTween.delayed_call(self, END_BANNER_MS, func() -> void: _finish_mission(true)))
		return
	if won:
		Sfx.win()
	else:
		Sfx.lose()
	_show_banner(App.t("battle.banner.won" if won else "battle.banner.lost"), END_BANNER_MS, UiTheme.OK if won else UiTheme.DANGER)
	PTween.delayed_call(self, END_BANNER_MS, func() -> void: _finish_mission(won))


func _finish_mission(won: bool) -> void:
	var s := sim.state
	var boss_win: bool = won and s.boss != null and s.boss.phase == "dead"
	# Without domes (convoy, minefield) the dome bonus goes with the win.
	var domes_standing: int = sim.domes_standing() if Missions.has_domes(_mission) else (s.domes.size() if won else 0)
	var credits := Economy.mission_credits({
		"score": s.score, "won": won, "domes_standing": domes_standing,
		"salvage_tier": sim.upgrade_effects().salvage_tier, "boss_win": boss_win,
	})
	var mastery_before := Mastery.planet_mastery(planet_id, App.save)
	App.save = Save.apply_mission(App.save, {
		"planet_id": planet_id, "records": sim.records, "credits": credits, "score": s.score, "won": won,
		"accuracy": sim.accuracy(), "now": App.now_ms(),
		"boss_id": s.boss.def.id if boss_win else null,
	})
	App.persist()
	var mastery_after := Mastery.planet_mastery(planet_id, App.save)
	var freed = Story.sector_freed_by(planet_id) if boss_win else null
	App.goto("results", {
		"planet_id": planet_id,
		"mission": _mission,
		"forced_mission": _forced_mission,
		"mission_line": _mission_line(won),
		"freed_sector": freed,
		"won": won,
		"score": s.score,
		"credits": credits,
		"missed": s.missed.duplicate(),
		"accuracy": sim.accuracy(),
		"best_streak": s.best_streak,
		"mastery_before": mastery_before,
		"mastery_after": mastery_after,
		"boss": {"faction": s.boss.def.faction, "name_key": s.boss.def.name_key} if boss_win else null,
	})


## The Results line of this mission: {key, params} (null: none, e.g. a warlord).
func _mission_line(won: bool) -> Variant:
	var s := sim.state
	match _mission:
		"defend", "convoy", "minefield":
			return {"key": "mission.result.%s.%s" % [_mission, "won" if won else "lost"], "params": {}}
		"rescue":
			return {"key": "mission.result.rescue", "params": {
				"saved": s.rescue.saved if s.rescue != null else 0, "total": s.rescue.total if s.rescue != null else 0}}
		"ace":
			return {"key": "mission.result.ace.down" if s.ace != null and s.ace.down else "mission.result.ace.escaped", "params": {}}
	return null


func _nearest_station(x: float) -> int:
	var best := 0
	for i in Battle.DOME_X.size():
		if absf(Battle.DOME_X[i] - x) < absf(Battle.DOME_X[best] - x):
			best = i
	return best


## Small amber number that rises and fades (points for a kill).
func _float_number(x: float, y: float, text: String) -> void:
	var label := PText.make(self, x, y, text, TextStyles.numeral({"font_size": UiTheme.SIZES.label, "color": UiTheme.css(UiTheme.PRIMARY)}))
	label.set_origin(0.5)
	label.z_index = UiTheme.DEPTH.fx + 1
	PTween.add(label, {"y": y - 26, "alpha": 0.0}, 800, "Cubic.easeOut", {"on_complete": label.queue_free})


# ---------------------------------------------------------------- overlays

func _show_explanation(fact: Dictionary) -> void:
	_hide_explanation()
	_explain_dim = _full_rect(UiTheme.BG, 0.4, UiTheme.DEPTH.overlay - 20)
	_explain_dim.modulate.a = 0
	add_child(_explain_dim)
	PTween.add(_explain_dim, {"alpha": 1.0}, 200, "Linear")
	_explain_card = ExplanationCard.new(self, CX, 300, fact, App.i18n)
	_explain_card.z_index = UiTheme.DEPTH.overlay - 10
	_explain_card.scale = Vector2.ONE * 0.94
	_explain_card.modulate.a = 0
	PTween.add(_explain_card, {"alpha": 1.0, "scale": 1.0}, 200, "Quad.easeOut")


func _hide_explanation() -> void:
	for obj in [_explain_dim, _explain_card]:
		if obj == null or not is_instance_valid(obj):
			continue
		PTween.kill_tweens_of(obj)
		PTween.add(obj, {"alpha": 0.0}, 180, "Linear", {"on_complete": obj.queue_free})
	_explain_dim = null
	_explain_card = null


func _show_wave_banner() -> void:
	# Sometimes the enemy is heard talking as a wave begins.
	if randf() < 0.4:
		PTween.delayed_call(self, _random_from(1200, 2800), func() -> void: Sfx.alien_chatter())
	_show_banner(App.t("battle.banner.wave", {"wave": sim.state.wave}), WAVE_BANNER_MS, UiTheme.PRIMARY)


## One or two words in small caps between two hairlines (replacing any banner still showing).
func _show_banner(text: String, duration_ms: float, color: int) -> void:
	_clear_banners()
	var banner := Node2D.new()
	banner.position = Vector2(CX, BANNER_Y)
	banner.z_index = UiTheme.DEPTH.overlay - 5
	banner.modulate.a = 0
	banner.set_meta(BANNER_META, true)
	var label := PText.new(text.to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.heading, "color": UiTheme.css(color), "letter_spacing": UiTheme.LETTER_SPACING.wide,
	}))
	label.set_origin(0.5)
	var half := label.width / 2.0 + 18
	var g := PGraphics.new()
	g.line_style(UiTheme.LINE_WIDTH, color, 0.8)
	g.line_between(-half - 70, 0.5, -half, 0.5)
	g.line_between(half, 0.5, half + 70, 0.5)
	banner.add_child(g)
	banner.add_child(label)
	add_child(banner)
	var fade := minf(220.0, duration_ms / 4.0)
	PTween.add(banner, {"alpha": 1.0}, fade, "Linear")
	PTween.add(banner, {"alpha": 0.0}, fade, "Linear", {"delay": duration_ms - fade, "on_complete": banner.queue_free})


func _toggle_pause() -> void:
	if _paused:
		_close_pause()
		return
	var phase: String = sim.state.phase
	if _ending or (phase != "spawning" and phase != "explaining"):
		return
	_paused = true
	var cy := H / 2.0 - 40
	var overlay := Node2D.new()
	overlay.z_index = UiTheme.DEPTH.overlay
	overlay.add_child(_full_rect(UiTheme.BG, 0.7, 0, true))
	var title := PText.make(overlay, CX, cy - 50, App.t("battle.pause.title").to_upper(),
		TextStyles.caps({"font_size": UiTheme.SIZES.heading, "letter_spacing": UiTheme.LETTER_SPACING.wide}))
	title.set_origin(0.5)
	UiButton.new(overlay, CX, cy + 6, App.t("battle.pause.resume"), _close_pause, {"width": 180, "height": 36})
	UiButton.new(overlay, CX, cy + 54, App.t("battle.pause.abandon"), func() -> void: App.goto("star_map"),
		{"width": 180, "height": 36, "variant": "ghost"})
	add_child(overlay)
	_pause_overlay = overlay


func _close_pause() -> void:
	_paused = false
	if _pause_overlay != null and is_instance_valid(_pause_overlay):
		_pause_overlay.queue_free()
	_pause_overlay = null


# ---------------------------------------------------------------- rendering

func _render_state() -> void:
	var s := sim.state
	var b = s.boss
	if _boss != null and b != null:
		_boss.set_charge(b.charge if b.charging and not _paused else null, BattleLayout.COCKPIT)

	# Enemies follow the sim, mapped onto the stations and scaled with depth; the lowest draws on top.
	var alive := {}
	var items: Array = []
	for e in s.enemies:
		alive[e.id] = true
		var ship := _ensure_ship(e)
		var x: float = e.x
		var slide = _slides.get(e.id)
		if slide != null:
			var k := minf(1.0, (_time_ms - slide.at) / LAUNCH_SLIDE_MS)
			x = slide.from_x + (e.x - slide.from_x) * (1 - (1 - k) * (1 - k))
			if k >= 1:
				_slides.erase(e.id)
		ship.set_ship_size(BattleLayout.ship_size(e.y) * e.size)
		ship.position = Vector2(x, BattleLayout.ship_screen_y(e.y))
		ship.set_threat(threat_of(e.y))
		ship.set_charge(e.charge if e.armed else null, BattleLayout.COCKPIT)
		ship.set_meta("sim_y", float(e.y))
		items.append({
			"id": e.id, "x": ship.position.x, "y": ship.position.y, "ship_half_w": ship.ship_half_width,
			"ship_half_h": ship.ship_half_height, "tag_w": ship.tag_width, "tag_h": ship.tag_height,
		})
	for id in _ships.keys():
		if not alive.has(id):
			_remove_ship(id)
	for p in s.pods:
		var pod := _ensure_pod(p)
		pod.position = Vector2(p.x, BattleLayout.ship_screen_y(p.y))
		pod.set_meta("sim_y", float(p.y))
		items.append({
			"id": p.id, "x": pod.position.x, "y": pod.position.y, "ship_half_w": pod.ship_half_width,
			"ship_half_h": pod.ship_half_height * 0.5, "tag_w": pod.tag_width, "tag_h": pod.tag_height,
		})
	_sort_ships()
	_tag_sides = BattleLayout.layout_tags(items, _tag_sides)
	for id in _tag_sides.keys():
		var ship: EnemyShip = _ships.get(id, _pod_ships.get(id))
		if ship != null:
			ship.set_tag_side(_tag_sides[id])

	if not _stations.is_empty():
		for i in s.domes.size():
			_stations[i].set_hp(s.domes[i].hp, s.domes[i].max_hp)
	var f = s.freighter
	if f != null and _freighter != null:
		_freighter.position = Vector2(f.x, FREIGHTER_SCREEN_Y)
		_freighter.set_hp(f.hp)
	_render_mission()

	_dash.set_wave(s.wave, s.total_waves)
	_dash.set_score(s.score)
	_dash.set_streak(s.streak)
	if f != null:
		_dash.set_stations([{"hp": f.hp, "max_hp": f.max_hp}])
	elif _mission == "minefield":
		_dash.set_stations_text(str(sim.remaining_to_spawn() + s.enemies.size()))
	else:
		_dash.set_stations(s.domes)
	_dash.set_hull(s.hull, s.hull_max)
	var input: String = s.input
	var shown := I18n.MINUS + input.substr(1) if input.begins_with("-") else input
	var blink_on := int(floorf(_time_ms / 500.0)) % 2 == 0
	_dash.set_input(shown, blink_on and s.phase == "spawning" and not _paused and not _ending)


## Phaser depth DEPTH.enemies + y / 1000: ships further down draw on top (stable for equal y).
func _sort_ships() -> void:
	var kids := _ship_layer.get_children()
	var sorted := Js.sorted(kids, func(a, b) -> float: return float(a.get_meta("sim_y", 0.0)) - float(b.get_meta("sim_y", 0.0)))
	for i in sorted.size():
		if kids[i] != sorted[i]:
			for j in sorted.size():
				_ship_layer.move_child(sorted[j], j)
			return


# ---------------------------------------------------------------- dev script (debug builds)

## Pushes a key press (and release) into the viewport: the same path as the keyboard.
func _dev_key(keycode: int, unicode: int = 0) -> void:
	for pressed in [true, false]:
		var ev := InputEventKey.new()
		ev.keycode = keycode as Key
		ev.physical_keycode = keycode as Key
		ev.unicode = unicode
		ev.pressed = pressed
		get_viewport().push_input(ev)


func _dev_type(value: int) -> void:
	var text := str(value)
	for ch in text:
		if ch == "-":
			_dev_key(KEY_MINUS, "-".unicode_at(0))
		else:
			_dev_key(KEY_0 + ch.to_int(), ch.unicode_at(0))
	_dev_key(KEY_ENTER)


func _dev_lowest() -> Variant:
	var lowest = null
	for e in sim.state.enemies:
		if lowest == null or e.y > lowest.y:
			lowest = e
	return lowest


## Lowest answerable target: enemies, pods and boss targets.
func _dev_lowest_target() -> Variant:
	var lowest = _dev_lowest()
	for t in sim.state.pods + sim.boss_targets():
		if lowest == null or t.y > lowest.y:
			lowest = t
	return lowest


func _dev_once(key: String) -> bool:
	if not _dev.has(key) or _dev_done.has(key) or _dev_ms < float(_dev[key]):
		return false
	return true


## Stops the whole scene (tweens, sim, effects) for a still screenshot.
func _dev_freeze() -> void:
	process_mode = Node.PROCESS_MODE_DISABLED


func _dev_event(type: String) -> void:
	var on = _dev.get("freeze_on")
	if on is Dictionary and on.get("event") == type and not _dev_done.has("freeze_on"):
		_dev_done.freeze_on = true
		PTween.delayed_call(self, float(on.get("ms", 0)), _dev_freeze)


## Before the sim step: options that set up state.
func _dev_before(_dt: float) -> void:
	if _dev.get("boss_now", false) and not _dev_done.has("boss_now"):
		_dev_done.boss_now = true
		dev_boss_now()
	if _dev.get("no_barrage", false) and sim.state.boss != null:
		sim.state.boss.barrage_timer_ms = 1e9
		sim.state.boss.charging = false
	if _dev.has("hull"):
		sim.state.hull = int(_dev.hull)


func _dev_step(dt: float) -> void:
	if _dev.has("freeze_at_ms") and not _dev_done.has("freeze_at_ms") and _time_ms >= float(_dev.freeze_at_ms):
		_dev_done.freeze_at_ms = true
		_dev_freeze()
		return
	if _dev.get("pick_upgrade", false) and App.scene("upgrade") != null and not _dev_done.has("upgrade_%d" % sim.state.wave):
		_dev_done["upgrade_%d" % sim.state.wave] = true
		_dev_key(KEY_1, "1".unicode_at(0))
	if _paused or _ending:
		return
	_dev_ms += dt
	if _contact_card != null:
		if _dev.has("autoplay_ms") and not _dev.get("keep_contact", false) and _time_ms - _contact_opened_at >= 900:
			_dev_key(KEY_SPACE, " ".unicode_at(0))
		return
	var lowest = _dev_lowest()
	if _dev_once("breach_at_ms") and dev_force_breach():
		_dev_done.breach_at_ms = true
	if _dev_once("wrong_at_ms") and lowest != null and _accepts_input():
		_dev_done.wrong_at_ms = true
		_dev_type(lowest.fact.answer + 1)
	if _dev_once("impact_at_ms") and lowest != null and sim.state.phase == "spawning":
		_dev_done.impact_at_ms = true
		lowest.y = Battle.IMPACT_Y - 0.5
	if _dev_once("arm_at_ms") and lowest != null and sim.state.phase == "spawning":
		_dev_done.arm_at_ms = true
		lowest.armed = true
		lowest.charge = maxf(lowest.charge, 0.82)
		lowest.y = maxf(lowest.y, Battle.FIRE_LINE_Y + 40)
	if _dev_once("wreck_at_ms") and lowest != null and sim.state.phase == "spawning" and not _stations.is_empty():
		_dev_done.wreck_at_ms = true
		var dome: Dictionary = sim.state.domes[sim._dome_to_hit(lowest.x)]
		dome.hp = 1
		lowest.y = Battle.IMPACT_Y - 0.5
	var target = _dev_lowest_target()
	if _dev.has("autoplay_ms") and target != null and _accepts_input() and sim.state.phase == "spawning":
		_dev_next_answer -= dt
		if _dev_next_answer <= 0:
			_dev_next_answer = float(_dev.autoplay_ms)
			_dev_type(target.fact.answer)


# ---------------------------------------------------------------- teardown

func shutdown() -> void:
	Sfx.stop_ambience(1.5)
	Sfx.rift_stop()
	_arrival = null
	if _contact_voice != null:
		_contact_voice.stop()
	if _starfield != null:
		_starfield.destroy()
	_starfield = null
	_bg = null
	_ships.clear()
	_tag_sides.clear()
	for st in _stations:
		st.destroy()
	_stations = []
	_explain_dim = null
	_explain_card = null
	_pause_overlay = null
	if _contact_timer != null and _contact_timer.is_valid():
		_contact_timer.kill()
	_contact_timer = null
	_contact_card = null
	_contact_dim = null
	_slides.clear()
	_breach_fx = []
	if _radio != null:
		_radio.clear()
	_radio = null
	_boss = null
	_boss_bar = {}
	_freighter = null
	_pod_ships.clear()
	_mission_hud = {}
	_mission_gfx = null
	if App.scene("upgrade") != null:
		App.stop("upgrade")
	if App.scene("boarding") != null:
		App.stop("boarding")
