extends TestCase
## Port of tests/assets.test.ts


func test_every_texture_key_has_a_url_under_assets() -> void:
	var img := Assets.IMG
	var keys: Array = []
	keys.append_array(img.bg.values())
	keys.append_array(img.ui.values())
	keys.append_array(img.crawlers.values())
	keys.append_array(img.ships.values())
	keys.append_array(img.missions.values())
	keys.append_array(img.planets)
	keys.append_array(img.portraits.values())
	keys.append_array(img.icons.values())
	keys.append_array(Assets.FACTION_SHIP_KEYS)
	keys.append_array(Assets.BOSS_SHIP_KEYS)
	keys.append_array(Assets.STORY_IMAGE_KEYS)
	var urls := Assets.asset_urls()
	eq(urls.story_prologue_1, "assets/story/prologue_1.jpg")
	eq(urls.story_ch_typing, "assets/story/ch_typing.jpg")
	eq(Assets.STORY_IMAGE_KEYS.size(), 19)
	var sheets := Assets.sheet_urls()
	eq(Js.sorted_strings(urls.keys()), Js.sorted_strings(keys))
	eq(urls[img.icons.headStart], "assets/icons/headStart.jpg")
	eq(urls[img.ui.dash], "assets/ui/dash.png")
	eq(urls[img.bg.hangar], "assets/bg/bg_hangar.jpg")
	eq(urls[Assets.crawler_image_for("spider")], "assets/crawlers/spider.png")
	eq(sheets[Assets.crawler_walk_for("crab")], "assets/crawlers/crab_walk.png")
	eq(Js.sorted_strings(sheets.keys()), Js.sorted_strings(img.crawlerWalk.values()))
	eq(urls[img.ui.gunLeft], "assets/ui/gun_left.png")
	eq(urls[img.ui.gunRight], "assets/ui/gun_right.png")
	eq(urls[img.missions.freighter], "assets/ships/freighter.png")


func test_computed_key_lists_match_the_ts_definitions() -> void:
	var faction_keys: Array = []
	for f in Enemies.FACTIONS:
		for c in Enemies.ENEMY_CLASSES:
			if not (f == "raider" and c == "scout"):
				faction_keys.append(Assets.faction_ship_key(f, c))
	eq(Array(Assets.FACTION_SHIP_KEYS), faction_keys)
	eq(Array(Assets.BOSS_SHIP_KEYS), Array(Bosses.BOSS_FACTIONS).map(func(f): return Assets.boss_ship_key(f)))
	eq(Array(Assets.STORY_IMAGE_KEYS), Story.story_images().map(func(n): return Assets.story_image_key(n)))
	for f in Enemies.FACTIONS:
		eq(Assets.BOSS_COLOR[f], Assets.FACTION_COLOR[f])
	eq(Assets.BOSS_COLOR.final, 0xff2f5a)
	eq(Assets.line_portrait("nula"), null)
	eq(Assets.line_portrait("kito"), Assets.IMG.portraits.kito)
	eq(Assets.boss_voice_url_for("battle.boss.intro", "hr"), Assets.voice_url_for("battle.boss.intro", "hr"))


## Port of the art cases of tests/enemies.test.ts ("faction ship art (v10)").
func test_faction_ship_art_has_urls_and_a_tinted_raider_fallback() -> void:
	eq(Assets.FACTION_SHIP_KEYS.size(), 19)
	for k in Assets.FACTION_SHIP_KEYS:
		eq(Assets.asset_urls()[k], "assets/ships/%s.png" % k)
	var none := func(_k: String) -> bool: return false
	var all := func(_k: String) -> bool: return true
	var ships: Dictionary = Assets.IMG.ships
	eq(Assets.enemy_look_for("raider", "scout", 1, all), {"texture": ships.enemyB, "tint": null})
	eq(Assets.enemy_look_for("raider", "gunship", 1, none), {"texture": ships.enemyB, "tint": null})
	eq(Assets.enemy_look_for("hive", "frigate", 1, none), {"texture": ships.enemyA, "tint": 0xc8892a})
	eq(Assets.enemy_look_for("machine", "drone", 1, none), {"texture": ships.enemyC, "tint": 0x8fd6e8})
	eq(Assets.enemy_look_for("void", "carrier", 1, none), {"texture": ships.enemyA, "tint": 0xa060e0})
	eq(Assets.enemy_look_for("void", "carrier", 1, all), {"texture": "enemy_void_carrier", "tint": null})


## Port of the art cases of tests/bosses.test.ts ("boss art fallback (v11)").
func test_boss_art_falls_back_to_the_faction_carrier_look() -> void:
	eq(Assets.asset_urls()[Assets.boss_ship_key("hive")], "assets/ships/boss_hive.png")
	eq(Assets.BOSS_SHIP_KEYS.size(), 5)
	eq(Assets.boss_look_for("hive", func(k: String) -> bool: return k == "boss_hive"), {"own": true, "texture": "boss_hive", "tint": null})
	var none := func(_k: String) -> bool: return false
	eq(Assets.boss_look_for("hive", none), {"own": false, "texture": Assets.IMG.ships.enemyA, "tint": Assets.FACTION_COLOR.hive})
	var fin := Assets.boss_look_for("final", none)
	eq(fin.own, false)
	eq(fin.texture, Assets.IMG.ships.enemyC)
	eq(Assets.boss_look_for("raider", none).own, false)
	eq(Assets.boss_look_for("machine", func(k: String) -> bool: return k == "enemy_machine_carrier"),
		{"own": false, "texture": "enemy_machine_carrier", "tint": null})


func test_every_boarding_crawler_kind_has_a_still_and_a_walk_sheet() -> void:
	for kind in Boarding.CRAWLER_KINDS:
		eq(Assets.asset_urls()[Assets.crawler_image_for(kind)], "assets/crawlers/%s.png" % kind)
		eq(Assets.sheet_urls()[Assets.crawler_walk_for(kind)], "assets/crawlers/%s_walk.png" % kind)
	eq(Js.sorted_strings(Assets.IMG.crawlers.keys()), Js.sorted_strings(Array(Boarding.CRAWLER_KINDS)))


func test_planet_image_for_is_stable_and_uses_one_of_the_eight_pictures() -> void:
	var seen := {}
	for p in Content.planets():
		has(Assets.IMG.planets, Assets.planet_image_for(p.id))
		eq(Assets.planet_image_for(p.id), Assets.planet_image_for(p.id))
		seen[Assets.planet_image_for(p.id)] = true
	ge(seen.size(), 6)


func test_battle_bg_for_follows_sector_order_mod_3() -> void:
	var img := Assets.IMG
	var bgs := [img.bg.battleOcean, img.bg.battleDesert, img.bg.battleIce]
	for s in Content.sectors():
		var order: int = s.order
		for y in s.systems:
			for p in y.planets:
				eq(Assets.battle_bg_for(p.id), bgs[order % 3], p.id)
	eq(Assets.battle_bg_for("type-1.1"), img.bg.battleOcean)
	eq(Assets.battle_bg_for("type-2.1"), img.bg.battleDesert)
	eq(Assets.battle_bg_for("nope"), img.bg.battleOcean)


func test_enemy_image_for_cycles_by_id_icon_for_covers_every_upgrade_and_module() -> void:
	var ships: Dictionary = Assets.IMG.ships
	eq([1, 2, 3, 4].map(func(id): return Assets.enemy_image_for(id)),
		[ships.enemyB, ships.enemyC, ships.enemyA, ships.enemyB])
	var ids: Array = []
	for u in Upgrades.upgrades():
		ids.append(u.id)
	for m in Economy.modules():
		ids.append(m.id)
	for id in ids:
		eq(Assets.icon_for(id), "icon_%s" % id)


func test_voice_url_for_lists_the_locale_first_then_english() -> void:
	eq(Assets.voice_url_for("story.system.typing.text", "hr"), [
		"assets/voice/hr/story.system.typing.text.mp3", "assets/voice/hr/story.system.typing.text.wav",
		"assets/voice/en/story.system.typing.text.mp3", "assets/voice/en/story.system.typing.text.wav",
	])
	eq(Assets.voice_url_for("k", "en"), ["assets/voice/en/k.mp3", "assets/voice/en/k.wav"])
