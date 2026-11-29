extends TestCase
## Port of tests/storyline.test.ts


static func _read_json(path: String) -> Dictionary:
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(path))
	return parsed if parsed is Dictionary else {}


static func _dicts() -> Dictionary:
	var out := {}
	for l in ["hr", "en"]:
		var d := _read_json("res://locales/%s/story.json" % l)
		d.merge(_read_json("res://locales/%s/meta.json" % l), true)
		out[l] = d
	return out


static func _with(d: Dictionary, over: Dictionary) -> Dictionary:
	var out := d.duplicate()
	out.merge(over, true)
	return out


## A save located in the first system of a sector.
static func at(sector_id: String, save: Variant = null) -> Dictionary:
	var s = Content.sector_by_id(sector_id)
	return _with(save if save != null else Save.default_save(), {"location": {"sector_id": sector_id, "system_id": s.systems[0].id}})


## The save with `n` won planets of a skill.
static func with_wins(save: Dictionary, skill: String, n: int) -> Dictionary:
	var ids: Array = []
	for s in Content.sectors_of_skill(skill):
		for p in Content.planets_of_sector(s.id):
			ids.append(p.id)
	var planets: Dictionary = save.planets.duplicate()
	for id in ids.slice(0, n):
		planets[id] = progress(1)
	return _with(save, {"planets": planets})


# ---------------------------------------------------------------- story triggers

func test_the_prologue_is_due_once() -> void:
	var fresh := Save.default_save()
	eq(Story.prologue_due(fresh), true)
	var c := Story.prologue_cutscene()
	eq(c.panels.map(func(p): return p.image), ["prologue_1", "prologue_2", "prologue_3", "prologue_4", "prologue_5", "prologue_6"])
	var seen := Story.mark_story_seen(fresh, c.seen)
	eq(Story.prologue_due(seen), false)
	ok(is_same(Story.mark_story_seen(seen, c.seen), seen))


func test_one_chapter_per_skill_on_the_star_map_of_a_sector_of_that_skill() -> void:
	var fresh := at("add-5")
	eq(Story.next_cutscene(fresh).id, "chapter:addition")
	var c := Story.chapter_cutscene("addition")
	eq(c.title_key, "story.chapter.addition.title")
	ok(c.panels.all(func(p): return p.image == "ch_addition"))
	var seen := Story.mark_story_seen(fresh, c.seen)
	is_null(Story.next_cutscene(seen))
	is_null(Story.next_cutscene(at("add-10", seen)))
	eq(Story.next_cutscene(at("sub-15", seen)).id, "chapter:subtraction")
	for skill in Content.skills():
		eq(Story.next_cutscene(at(Content.sectors_of_skill(skill)[0].id)).id, "chapter:" + skill)


func test_old_saves_that_saw_a_skill_intro_skip_its_chapter_also_after_migration() -> void:
	var legacy := _with(at("mul-c"), {"story": {"seen": ["multiplication"]}})
	eq(Story.chapter_due(legacy, "multiplication"), false)
	var migrated := Save.migrate(Save.parse_json(Save.serialize(legacy)))
	has(migrated.story.seen, "chapter:multiplication")
	is_null(Story.next_cutscene(migrated))


func test_radio_drips_after_the_1st_3rd_and_6th_won_planet_of_a_skill_each_once() -> void:
	var save := at("add-5")
	is_null(Story.pending_drip(save, "addition"))
	save = with_wins(save, "addition", 1)
	eq(Story.won_planets_of_skill(save, "addition"), 1)
	eq(Story.pending_drip(save, "addition"), {"n": 1, "key": "story.drip.addition.1", "seen": "drip:addition.1"})
	save = Story.mark_story_seen(save, ["drip:addition.1"])
	is_null(Story.pending_drip(save, "addition"))
	save = with_wins(save, "addition", 3)
	eq(Story.pending_drip(save, "addition").n, 2)
	save = Story.mark_story_seen(save, ["drip:addition.2"])
	is_null(Story.pending_drip(with_wins(save, "addition", 5), "addition"))
	eq(Story.pending_drip(with_wins(save, "addition", 6), "addition").n, 3)
	is_null(Story.pending_drip(with_wins(save, "typing", 6), "typing"))
	# A lost-only planet (no wins) does not count.
	var lost := _with(at("add-5"), {"planets": {Content.planets_of_sector("add-5")[0].id: progress(0, {"wins": 0})}})
	is_null(Story.pending_drip(lost, "addition"))


func test_the_ending_plays_after_the_final_boss_once() -> void:
	var save := Story.mark_story_seen(at(Content.CORE_SECTOR_ID), ["chapter:mixed"])
	eq(Story.final_boss_id(), Bosses.boss_for(Content.CORE_PLANET_ID).id)
	eq(Story.ending_due(save), false)
	var won := _with(save, {"bosses_defeated": ["boss:add-5", Story.final_boss_id()]})
	eq(Story.ending_due(won), true)
	eq(Story.next_cutscene(won).id, "ending")
	is_null(Story.next_cutscene(_with(save, {"bosses_defeated": ["boss:add-5"]})))
	var done := Story.mark_story_seen(won, Story.ending_cutscene().seen)
	eq(Story.ending_due(done), false)
	is_null(Story.next_cutscene(done))
	eq(Story.ending_cutscene().panels.size(), 5)


func test_seen_lines_are_listed_in_the_order_they_were_seen() -> void:
	var save := Story.mark_story_seen(Save.default_save(), ["prologue", "chapter:addition", "drip:addition.1", "addition", "ending"])
	var lines := Story.seen_lines(save)
	eq(lines.slice(0, 6), [1, 2, 3, 4, 5, 6].map(func(i): return "story.prologue.%d" % i))
	eq(lines.slice(6, 10), ["story.chapter.addition.1", "story.chapter.addition.2", "story.chapter.addition.3",
		"story.drip.addition.1"])
	eq(lines.slice(10), [1, 2, 3, 4, 5].map(func(i): return "story.ending.%d" % i))
	eq(Story.seen_lines(Save.default_save()), [])


# ---------------------------------------------------------------- codex

func test_codex_unlocks_world_and_crew_with_the_prologue_factions_on_first_contact_nula_with_chapter_5() -> void:
	var fresh := Save.default_save()
	eq(Story.codex_unlocked(fresh), ["raider"])   # raider scouts are the initial contact
	var prologue := Story.mark_story_seen(fresh, ["prologue"])
	eq(Story.codex_unlocked(prologue), ["lattice", "static", "dawn", "tarrow", "kito", "abacus", "raider"])
	var met := _with(prologue, {"contacts": prologue.contacts + ["void:frigate"]})
	has(Story.codex_unlocked(met), "void")
	no(Story.codex_unlocked(met).has("hive"))
	no(Story.codex_unlocked(met).has("nula"))
	has(Story.codex_unlocked(Story.mark_story_seen(met, ["chapter:negatives"])), "nula")
	has(Story.codex_unlocked(_with(prologue, {"story": {"seen": ["prologue", "negatives"]}})), "nula")


# ---------------------------------------------------------------- objective line

func test_objective_free_the_system_then_the_boss_then_the_next_sector() -> void:
	var sector: Dictionary = Content.sector_by_id("add-5")
	var last: Dictionary = sector.systems[sector.systems.size() - 1]
	var boss_planet: String = Bosses.boss_planet_of_sector("add-5")
	var save := _with(Save.default_save(), {"location": {"sector_id": "add-5", "system_id": last.id}})
	eq(Story.objective_for(save), {"key": "meta.objective.freeSystem", "params": {"system": last.name}, "key_params": {}})
	var planets := {}
	for p in last.planets:
		if p.id != boss_planet:
			planets[p.id] = progress(2)
	save = _with(save, {"planets": planets})
	eq(Story.objective_for(save), {"key": "meta.objective.boss", "params": {},
		"key_params": {"boss": Bosses.boss_for(boss_planet).name_key}})
	save = _with(save, {"bosses_defeated": [Bosses.boss_for(boss_planet).id]})
	eq(Story.objective_for(save).key, "meta.objective.nextSector")


func test_typing_sectors_send_the_player_on_once_the_system_is_won_none_after_the_final_boss() -> void:
	var typing: Dictionary = Content.sectors_of_skill("typing")[0]
	var first: Dictionary = typing.systems[0]
	var won := {}
	for p in first.planets:
		won[p.id] = progress(1)
	var save := _with(Save.default_save(), {"planets": won, "location": {"sector_id": typing.id, "system_id": first.id}})
	eq(Story.objective_for(_with(save, {"planets": {}})),
		{"key": "meta.objective.freeSystem", "params": {"system": first.name}, "key_params": {}})
	eq(Story.objective_for(save).key, "meta.objective.nextSector")
	var core := _with(at(Content.CORE_SECTOR_ID), {"bosses_defeated": [Story.final_boss_id()]})
	is_null(Story.objective_for(core))
	is_null(Story.objective_for(_with(Save.default_save(), {"location": {"sector_id": "nope", "system_id": "nope"}})))


# ---------------------------------------------------------------- story locale

static func _required() -> Array:
	var out: Array = Story.all_line_keys().duplicate()
	for s in Story.CHAPTER_SKILLS:
		out.append("story.chapter.%s.title" % s)
	for id in Story.CODEX_IDS:
		out.append_array(["codex.%s.title" % id, "codex.%s.text" % id])
	out.append_array(["story.sender.tarrow", "story.sender.kito", "story.sender.abacus", "story.sender.nula",
		"meta.objective.label", "meta.objective.freeSystem", "meta.objective.boss", "meta.objective.nextSector"])
	return out


func test_every_story_codex_and_objective_key_exists_in_hr_and_en() -> void:
	for d in _dicts().values():
		for k in _required():
			ok(str(d.get(k, "")) != "", k)


func test_has_every_prologue_chapter_drip_and_ending_line_each_with_a_known_sender() -> void:
	eq(Story.all_line_keys().size(), 6 + 3 * Story.CHAPTER_SKILLS.size() + 3 * Story.drip_skills().size() + 5)
	for sender in Story.LINE_SENDERS.values():
		has(["tarrow", "kito", "abacus", "nula"], sender)
	eq(Story.LINE_SENDERS["story.chapter.negatives.3"], "nula")


func test_lines_stay_short_at_most_100_characters() -> void:
	for d in _dicts().values():
		for k in _required():
			le(str(d.get(k, "")).length(), 100, k)


func test_the_old_skill_intros_no_longer_say_the_admiral_is_missing() -> void:
	var d := _dicts()
	no(RegEx.create_from_string("(?i)admiral|flagship").search(d.en["story.system.division.text"]) != null)
	no(RegEx.create_from_string("(?i)found me").search(d.en["story.system.missing.text"]) != null)
	eq(d.en["story.sender.tarrow"], "Admiral Mara Tarrow")
	eq(d.hr["story.sender.kito"], "Glavni inženjer Kito Ren")
