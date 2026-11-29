extends TestCase
## Meta side of phase 2 (v11-v13): cutscene pacing and controls, codex, menu star, call card
## (mission tag, short sender that fits beside the tag), map glyphs, liberation haze and the
## freed animation, boss rings and mission icons, the star map's objective and freed counter.
## The save is swapped for an in-memory one, so the user's save file is never touched.

const CutsceneScript := preload("res://scenes/cutscene.gd")
const StarMapScript := preload("res://scenes/star_map.gd")

var _saved_save: Dictionary
var _saved_storage
var _saved_locale: String


func _begin(save: Dictionary = {}) -> void:
	_saved_save = App.save
	_saved_storage = App.storage
	_saved_locale = App.i18n.locale
	App.storage = Save.MemoryStorage.new()
	App.save = save if not save.is_empty() else Save.default_save()
	App.i18n.set_locale("hr")


func _end(node: Node = null) -> void:
	if node != null and is_instance_valid(node):
		if node.get_parent() != null:
			node.get_parent().remove_child(node)
		node.free()
	App.save = _saved_save
	App.storage = _saved_storage
	App.i18n.set_locale(_saved_locale)


func _scene(name: String, data: Dictionary = {}) -> GameScene:
	var node: GameScene = load("res://scenes/%s.gd" % name).new()
	node.scene_name = name
	node.data = data
	Engine.get_main_loop().root.add_child(node)
	return node


func _find(node: Node, cls: Variant) -> Array:
	var out: Array = []
	for c in node.get_children():
		if is_instance_of(c, cls):
			out.append(c)
		out.append_array(_find(c, cls))
	return out


func _texts(node: Node) -> Array:
	var out: Array = []
	for t in _find(node, PText):
		out.append(t.text)
	return out

# ------------------------------------------------------------------ cutscene

func test_story_clips_play_slowed_to_the_summed_voice_of_their_panels() -> void:
	var voice := CutsceneScript.load_voice_ms()
	var chars := func(key: String) -> int: return App.t(key).length()
	# A chapter: three lines over one clip.
	var ch: Array = Story.chapter_cutscene("addition").panels
	var span := 0.0
	for p in ch:
		ok(voice.has(p.key), "voice length of %s" % p.key)
		span += float(voice[p.key]) + CutsceneScript.AFTER_VOICE_MS
	eq(CutsceneScript.clip_span_ms(ch, 0, "ch_addition", voice, chars), span)
	close(CutsceneScript.clip_rate(span), clampf(81.0 / 16.0 * 1000.0 / span, 0.3, 1.0), 6)
	# From the second panel on only the remaining lines count.
	eq(CutsceneScript.clip_span_ms(ch, 1, "ch_addition", voice, chars), span - float(voice[ch[0].key]) - CutsceneScript.AFTER_VOICE_MS)
	# The prologue: one clip per line.
	var pro: Array = Story.prologue_cutscene().panels
	eq(CutsceneScript.clip_span_ms(pro, 0, "prologue_1", voice, chars), float(voice[pro[0].key]) + CutsceneScript.AFTER_VOICE_MS)
	# Without a voice clip: max(3.5 s, 60 ms per character) + 1.2 s; never slower than 0.3, never faster than 1.
	eq(CutsceneScript.clip_span_ms([{"image": "x", "key": "k"}], 0, "x", {}, func(_k): return 10), 3500.0 + 1200.0)
	eq(CutsceneScript.clip_span_ms([{"image": "x", "key": "k"}], 0, "x", {}, func(_k): return 100), 6000.0 + 1200.0)
	eq(CutsceneScript.clip_rate(100000), 0.3)
	eq(CutsceneScript.clip_rate(1000), 1.0)


func test_every_story_image_has_a_clip_and_a_picture() -> void:
	for name in Story.story_images():
		ne(CutsceneScript.clip_path(name), "", name)
		ne(CutsceneScript.story_image(name), "", name)
	eq(CutsceneScript.story_image("nope"), "")
	eq(CutsceneScript.line_portrait("nula"), "")
	eq(CutsceneScript.line_portrait("kito"), Assets.IMG.portraits.kito)


func test_cutscene_types_finishes_the_line_advances_and_marks_seen_on_skip() -> void:
	_begin()
	var d := CutsceneScript.cutscene_data(Story.chapter_cutscene("negatives"), {"scene": "star_map"})
	eq(d.title, "story.chapter.negatives.title")
	var s = _scene("cutscene", d)
	ok(s._in_title)
	ok(_texts(s).has(App.t("story.chapter.negatives.title").to_upper()))
	s.press()   # skips the title card
	no(s._in_title)
	eq(s._index, 0)
	ok(s._image is VideoStreamPlayer)
	eq(s._sender_text.text, App.t("story.sender.abacus").to_upper())
	ne(s._line_text.text, s._full_line)
	s.press()   # finishes the typing
	eq(s._line_text.text, s._full_line)
	s.press()   # next panel (same image: the clip keeps playing)
	eq(s._index, 1)
	var clip = s._image
	s.press()
	s.press()
	eq(s._index, 2)
	eq(s._image, clip)
	# NULA's line: red name and line.
	eq(s._sender_text.style.color, UiTheme.css(CutsceneScript.NULA_COLOR))
	s._finish()
	ok(Story.has_seen(App.save, "chapter:negatives"))
	_end(s)


func test_cutscene_falls_back_to_the_image_then_bg_starmap() -> void:
	_begin()
	if not Assets.has_image(Assets.IMG.bg.starmap):
		Assets.add_texture(Assets.IMG.bg.starmap, load("res://assets/bg/bg_starmap.jpg"))
	var s = _scene("cutscene", {"panels": [{"image": "nope", "sender": "tarrow", "key": "story.prologue.1"}],
		"title": null, "seen": [], "on_done": {"scene": "menu"}})
	ok(s._image is PImage)
	eq(s._image.texture_key, Assets.IMG.bg.starmap)
	_end(s)

# ------------------------------------------------------------------ menu and codex

func test_menu_shows_the_star_only_after_the_ending() -> void:
	_begin()
	var s := _scene("menu")
	no(_texts(s).has("★"))
	_end(s)
	_begin(Story.mark_story_seen(Save.default_save(), ["prologue", "ending"]))
	s = _scene("menu")
	ok(_texts(s).has("★"))
	_end(s)


func test_codex_lists_every_entry_locked_ones_as_question_marks() -> void:
	_begin()
	var s = _scene("codex")
	eq(s._rows.size(), Story.CODEX_IDS.size())
	# A fresh save knows only the raider scout: only the raiders are open.
	for k in s._rows.size():
		var id: String = Story.CODEX_IDS[k]
		eq(s._rows[k].text, App.t("codex.raider.title").to_upper() if id == "raider" else App.t("meta.codex.locked"))
	_end(s)
	var save := Story.mark_story_seen(Save.default_save(), ["prologue"])
	_begin(save)
	s = _scene("codex")
	eq(s.selected, "lattice")
	eq(s._rows[0].text, App.t("codex.lattice.title").to_upper())
	eq(s._rows[Story.CODEX_IDS.find("hive")].text, App.t("meta.codex.locked"))
	ok(_texts(s._entry).has(App.t("codex.lattice.text")))
	s.selected = "raider"
	s._show_entry("raider")
	ok(_texts(s._entry).has(App.t("codex.raider.text")))
	_end(s)


func test_codex_messages_list_every_seen_line_with_a_replay_button() -> void:
	_begin()
	var s = _scene("codex", {"tab": "messages"})
	ok(_texts(s).has(App.t("meta.codex.empty")))
	_end(s)
	var save := Story.mark_story_seen(Save.default_save(), ["prologue", "chapter:negatives"])
	_begin(save)
	s = _scene("codex", {"tab": "messages"})
	var lines := Story.seen_lines(App.save)
	eq(lines.size(), 9)
	eq(_find(s._list, UiButton).size(), lines.size())
	ok(_texts(s._list).has(App.t("story.chapter.negatives.3")))
	# Newest at the bottom: it starts scrolled to the end.
	eq(s._scroll, s._scroll_max)
	_end(s)

# ------------------------------------------------------------------ call card

func test_call_card_shows_the_mission_tag_and_goal_and_fits_the_sender_beside_it() -> void:
	_begin()
	var root := Node2D.new()
	Engine.get_main_loop().root.add_child(root)
	var card := CallCard.new(root, func(): pass)
	var base := {
		"kind": "liberate", "portrait": Assets.IMG.portraits.tarrow, "message": "x", "planet_texture": "planet_1",
		"planet_name": "P", "mastery": 0.5, "mastery_text": "50 %", "mastery_color": UiTheme.PRIMARY, "go_label": "GO",
		"voice_urls": [], "volume": 0,
	}
	for type in ["defend", "convoy", "rescue", "minefield", "ace", "warlord"]:
		for sender in ["tarrow", "kito", "abacus"]:
			var c := base.duplicate()
			c.sender = App.t("story.sender.%s" % sender)
			c.mission = {"type": type, "name": App.t("mission.%s.name" % type), "goal": App.t("mission.%s.goal" % type)}
			card.open(c, MapLayout.CARD_ANCHORS[0])
			ok(card.boss_text.visible)
			eq(card.boss_text.text, App.t("mission.%s.name" % type).to_upper())
			eq(card.goal_text.text, App.t("mission.%s.goal" % type))
			var icon := 0 if type == "warlord" else 18
			le(card.sender_text.position.x + card.sender_text.width, card.boss_text.position.x - card.boss_text.width - 5 - icon - 10,
				"%s / %s" % [type, sender])
	# The short names used on the map fit beside every tag without an ellipsis.
	for sender in ["tarrow", "kito", "abacus"]:
		var c := base.duplicate()
		c.sender = App.t("story.senderShort.%s" % sender)
		c.mission = {"type": "minefield", "name": App.t("mission.minefield.name"), "goal": App.t("mission.minefield.goal")}
		card.open(c, MapLayout.CARD_ANCHORS[0])
		eq(card.sender_text.text, c.sender.to_upper())
	# No mission and no boss tag: no plate, no goal line.
	var plain := base.duplicate()
	plain.sender = "ABACUS"
	card.open(plain, MapLayout.CARD_ANCHORS[0])
	no(card.boss_text.visible)
	no(card.goal_text.visible)
	_end(root)


func test_every_sender_has_a_short_name_in_both_locales() -> void:
	for locale in I18n.LOCALES:
		var i18n := I18n.new(I18n.load_dicts(), locale)
		for sender in ["tarrow", "kito", "abacus", "nula"]:
			ne(i18n.t("story.senderShort.%s" % sender), "story.senderShort.%s" % sender)

# ------------------------------------------------------------------ map

func test_mission_glyphs_draw_for_every_type() -> void:
	var g := PGraphics.new()
	for type in MapGlyphs.MISSION_COLOR.keys():
		g.clear()
		MapGlyphs.draw_mission_glyph(g, type, 10, 10, 12)
		gt(g._items.size(), 0, type)
	g.clear()
	MapGlyphs.draw_free_glyph(g, 10, 10, 12, GalaxyView.FREE_BLUE)
	gt(g._items.size(), 0)
	eq(MapGlyphs.MISSION_COLOR.warlord, UiTheme.DANGER)
	g.free()


func test_sector_haze_sits_on_the_cloud_grid() -> void:
	var sector: Dictionary = Content.sectors()[3]
	var cloud := SectorClouds.bake_sector_cloud(sector)
	var haze := SectorClouds.bake_sector_haze(sector)
	eq(haze.x0, cloud.x0)
	eq(haze.y0, cloud.y0)
	eq(haze.cell, cloud.cell)
	var a := Assets.texture(cloud.key)
	var b := Assets.texture(haze.key)
	eq(b.get_width(), a.get_width())
	eq(b.get_height(), a.get_height())
	var noise := SectorClouds.value_noise(3.3, 4.7, 7, 123)
	ge(noise, 0.0)
	le(noise, 1.0)
	eq(SectorClouds.value_noise(3.3, 4.7, 7, 123), noise)


func test_galaxy_haze_red_over_held_blue_over_free_and_the_freed_animation() -> void:
	_begin()
	var root := Node2D.new()
	Engine.get_main_loop().root.add_child(root)
	var g := GalaxyView.new(root)
	var sector_id: String = Story.boss_sectors()[0]
	var i := -1
	for k in Content.sectors().size():
		if Content.sectors()[k].id == sector_id:
			i = k
	var save := App.save.duplicate()
	g.refresh_territory(save, 0)
	eq(g._free[i], 0)
	g.update(1000, 16)
	gt(g._hazes[i].red.modulate.a, 0.2)
	eq(g._hazes[i].blue.modulate.a, 0.0)
	var boss = Bosses.boss_for(Bosses.boss_planet_of_sector(sector_id))
	save.bosses_defeated = [boss.id]
	g.refresh_territory(save, 0)
	eq(g._free[i], 1)
	g.play_freed(sector_id)
	g.update(1016, 16)
	gt(g._hazes[i].red.modulate.a, 0.2)
	for n in 100:
		g.update(1032 + n * 16, 16)
	eq(g._hazes[i].red.modulate.a, 0.0)
	gt(g._hazes[i].blue.modulate.a, 0.1)
	eq(GalaxyView.mix(0xff0000, 0x0000ff, 0.5), 0x800080)
	eq(GalaxyView.mix(0x123456, 0xabcdef, 0), 0x123456)
	_end(root)


func test_system_view_marks_the_boss_planet_and_dims_it_once_beaten() -> void:
	_begin()
	var root := Node2D.new()
	Engine.get_main_loop().root.add_child(root)
	var v := SystemView.new(root)
	var planet_id = Bosses.boss_planet_of_sector("add-10")
	var system = Content.system_by_id(Content.planet_by_id(planet_id).system_id)
	v.show(system, App.save, 0)
	for p in v._planets:
		eq(p.mission, Missions.mission_for(p.id))
		eq(p.boss_id != null, p.id == planet_id)
	var save := App.save.duplicate()
	save.bosses_defeated = [Bosses.boss_for(planet_id).id]
	v.refresh(save, 0)
	for p in v._planets:
		eq(p.boss_down, p.id == planet_id)
	v.update(0, 16)
	_end(root)


func test_star_map_hud_shows_the_freed_counter_and_the_objective() -> void:
	var save := Save.default_save()
	save = Story.mark_story_seen(save, ["prologue", "chapter:typing"])
	_begin(save)
	var system = Content.system_by_id(App.save.location.system_id)
	var text := StarMapScript.objective_text(Story.objective_for(App.save))
	eq(text, App.t("meta.objective.label", {"goal": App.t("meta.objective.freeSystem", {"system": system.name})}))
	eq(StarMapScript.objective_text(null), "")
	var boss_goal := StarMapScript.objective_text({"key": "meta.objective.boss", "params": {}, "key_params": {"boss": "battle.boss.raider.name"}})
	ok(boss_goal.contains(App.t("battle.boss.raider.name")))
	_end()
