class_name Story
## Port of src/core/story.ts: incoming calls of a sector (v12: calls carry no skill intros), the story
## (prologue, chapters, radio drips, ending, codex), liberation (v13) and the star map objective.
## SenderId = "tarrow" | "kito" | "abacus"; LineSender = SenderId | "nula"; CallKind = "defend" | "liberate" | "patrol".
## Call = {planet_id, kind, story_key, sender, params: {planet: <planet name>}}
## StoryPanel = {image, sender, key}; Cutscene = {id, panels: Array[StoryPanel], title_key (or null), seen: Array}
## Objective = {key, params, key_params}   (key_params values are i18n keys, translated first)
## Computed TS constants are functions: final_boss_id(), boss_sectors(), free_total(), all_line_keys(),
## drip_skills(), story_images(). `markStorySeen(save, ...keys)` is mark_story_seen(save, keys).

## Sender of each skill intro; mirrors story.system.<id>.from in story.json.
const SYSTEM_SENDERS := {
	"typing": "tarrow",
	"addition": "tarrow",
	"subtraction": "kito",
	"multiplication": "tarrow",
	"division": "abacus",
	"negatives": "abacus",
	"missing": "tarrow",
	"mixed": "tarrow",
}
## Sender of ordinary calls; mirrors story.call.from in story.json.
const CALL_SENDER := "abacus"
## Variants per call kind: story.call.<kind>.1..3.
const CALL_VARIANTS := 3

const PROLOGUE_LINES := 6
const CHAPTER_LINES := 3
const ENDING_LINES := 5
## Radio drip n (1..3) plays after this many won planets of the skill.
const DRIP_THRESHOLDS: Array[int] = [1, 3, 6]
## Every skill in chapter order (typing is the training chapter).
const CHAPTER_SKILLS: Array[String] = [
	"typing", "addition", "subtraction", "multiplication", "division", "negatives", "missing", "mixed",
]

## Sender of every story line key (STORY.md tables). Locale texts can change; senders live here.
const LINE_SENDERS := {
	"story.prologue.1": "tarrow",
	"story.prologue.2": "tarrow",
	"story.prologue.3": "tarrow",
	"story.prologue.4": "tarrow",
	"story.prologue.5": "tarrow",
	"story.prologue.6": "tarrow",
	"story.chapter.typing.1": "kito",
	"story.chapter.typing.2": "kito",
	"story.chapter.typing.3": "kito",
	"story.chapter.addition.1": "tarrow",
	"story.chapter.addition.2": "tarrow",
	"story.chapter.addition.3": "tarrow",
	"story.chapter.subtraction.1": "kito",
	"story.chapter.subtraction.2": "kito",
	"story.chapter.subtraction.3": "kito",
	"story.chapter.multiplication.1": "abacus",
	"story.chapter.multiplication.2": "abacus",
	"story.chapter.multiplication.3": "abacus",
	"story.chapter.division.1": "tarrow",
	"story.chapter.division.2": "tarrow",
	"story.chapter.division.3": "tarrow",
	"story.chapter.negatives.1": "abacus",
	"story.chapter.negatives.2": "abacus",
	"story.chapter.negatives.3": "nula",
	"story.chapter.missing.1": "abacus",
	"story.chapter.missing.2": "abacus",
	"story.chapter.missing.3": "abacus",
	"story.chapter.mixed.1": "tarrow",
	"story.chapter.mixed.2": "tarrow",
	"story.chapter.mixed.3": "tarrow",
	"story.drip.addition.1": "kito",
	"story.drip.addition.2": "tarrow",
	"story.drip.addition.3": "abacus",
	"story.drip.subtraction.1": "kito",
	"story.drip.subtraction.2": "abacus",
	"story.drip.subtraction.3": "tarrow",
	"story.drip.multiplication.1": "abacus",
	"story.drip.multiplication.2": "kito",
	"story.drip.multiplication.3": "tarrow",
	"story.drip.division.1": "tarrow",
	"story.drip.division.2": "kito",
	"story.drip.division.3": "abacus",
	"story.drip.negatives.1": "abacus",
	"story.drip.negatives.2": "tarrow",
	"story.drip.negatives.3": "kito",
	"story.drip.missing.1": "abacus",
	"story.drip.missing.2": "tarrow",
	"story.drip.missing.3": "kito",
	"story.drip.mixed.1": "tarrow",
	"story.drip.mixed.2": "abacus",
	"story.drip.mixed.3": "kito",
	"story.ending.1": "tarrow",
	"story.ending.2": "abacus",
	"story.ending.3": "kito",
	"story.ending.4": "tarrow",
	"story.ending.5": "tarrow",
}

## Keys in save.story.seen. Older saves hold bare skill ids (the old intros) = chapter seen.
const SEEN_PROLOGUE := "prologue"
const SEEN_ENDING := "ending"

## Codex ids in order: world and crew, the factions, NULA.
const CODEX_IDS: Array[String] = [
	"lattice", "static", "dawn", "tarrow", "kito", "abacus", "raider", "hive", "machine", "void", "nula",
]

## Sender of each story.freed.<faction> line (STORY.md "Sector freed").
const FREED_SENDERS := {"raider": "tarrow", "hive": "kito", "machine": "abacus", "void": "tarrow"}


static func stable_hash(text: String) -> int:
	return Names.stable_hash(text)


# ====================================================================== calls

static func _make_call(planet_id: String, kind: String) -> Variant:
	var planet = Content.planet_by_id(planet_id)
	if planet == null:
		push_error("unknown planet %s" % planet_id)
		return null
	var params := {"planet": planet.name}
	var variant := 1 + (Names.stable_hash(planet_id) % CALL_VARIANTS)
	return {"planet_id": planet_id, "kind": kind, "story_key": "story.call.%s.%d" % [kind, variant],
		"sender": CALL_SENDER, "params": params}


## defend when under attack, liberate when hostile, else patrol.
static func _kind_of(planet_id: String, save: Dictionary, now: float) -> String:
	if Galaxy.under_attack(planet_id, save, now):
		return "defend"
	return "liberate" if Galaxy.planet_hold(planet_id, save) == "hostile" else "patrol"


## Up to `max_calls` calls for the sector (see story.ts sectorCalls). Unknown sector -> [].
static func sector_calls(sector_id: String, save: Dictionary, now: float, max_calls: int) -> Array:
	var planets: Array = []
	var order := 0
	for p in Content.planets_of_sector(sector_id):
		planets.append({"id": p.id, "order": order})
		order += 1
	var picked: Array = []

	var attacked: Array = []
	for p in planets:
		if Galaxy.under_attack(p.id, save, now):
			attacked.append({"id": p.id, "order": p.order, "due_at": Mastery.planet_progress(save, p.id).due_at})
	for p in Js.sorted(attacked, func(a, b): return (a.due_at - b.due_at) if a.due_at != b.due_at else (a.order - b.order)):
		picked.append({"id": p.id, "kind": "defend"})

	var taken := func(id: String) -> bool:
		for c in picked:
			if c.id == id:
				return true
		return false
	for p in planets:
		if not taken.call(p.id) and Galaxy.planet_hold(p.id, save) == "hostile":
			picked.append({"id": p.id, "kind": "liberate"})
			break

	var patrol: Array = []
	for p in planets:
		if not taken.call(p.id) and Galaxy.planet_hold(p.id, save) != "hostile":
			patrol.append({"id": p.id, "order": p.order, "m": Mastery.planet_mastery(p.id, save)})
	patrol = Js.sorted(patrol, func(a, b): return (a.m - b.m) if a.m != b.m else (a.order - b.order))
	if not patrol.is_empty():
		picked.append({"id": patrol[0].id, "kind": "patrol"})

	var out: Array = []
	var n := mini(picked.size(), maxi(0, max_calls))
	for i in n:
		out.append(_make_call(picked[i].id, picked[i].kind))
	return out


## A call for one specific planet (defend / liberate / patrol). Unknown planet id: error and null (TS throws).
static func call_for(planet_id: String, save: Dictionary, now: float) -> Variant:
	return _make_call(planet_id, _kind_of(planet_id, save, now))


## Records that the intro of `skill_id` has been shown. Returns a new SaveData (the same one if seen).
static func mark_seen(save: Dictionary, skill_id: String) -> Dictionary:
	if save.story.seen.has(skill_id):
		return save
	var out := save.duplicate()
	var seen: Array = save.story.seen.duplicate()
	seen.append(skill_id)
	out.story = {"seen": seen}
	return out


# ====================================================================== v12: the story

## Skills with radio drip lines (story.drip.<skill>.1..3).
static func drip_skills() -> Array:
	return Array(CHAPTER_SKILLS).filter(func(s): return s != "typing")


static func line_sender(key: String) -> String:
	return LINE_SENDERS.get(key, "tarrow")


static func prologue_keys() -> Array:
	var out: Array = []
	for i in PROLOGUE_LINES:
		out.append("story.prologue.%d" % (i + 1))
	return out


static func chapter_keys(skill: String) -> Array:
	var out: Array = []
	for i in CHAPTER_LINES:
		out.append("story.chapter.%s.%d" % [skill, i + 1])
	return out


static func chapter_title_key(skill: String) -> String:
	return "story.chapter.%s.title" % skill


static func drip_key(skill: String, n: int) -> String:
	return "story.drip.%s.%d" % [skill, n]


static func ending_keys() -> Array:
	var out: Array = []
	for i in ENDING_LINES:
		out.append("story.ending.%d" % (i + 1))
	return out


## Every story line key (for locale and voice checks).
static func all_line_keys() -> Array:
	return LINE_SENDERS.keys()


## Story images (assets/story/<name>.jpg, clip <name>.ogv), all optional.
static func story_images() -> Array:
	var out: Array = []
	for i in PROLOGUE_LINES:
		out.append("prologue_%d" % (i + 1))
	for s in CHAPTER_SKILLS:
		out.append("ch_" + s)
	for i in ENDING_LINES:
		out.append("ending_%d" % (i + 1))
	return out


static func seen_chapter_key(skill: String) -> String:
	return "chapter:" + skill


static func seen_drip_key(skill: String, n: int) -> String:
	return "drip:%s.%d" % [skill, n]


static func has_seen(save: Dictionary, key: String) -> bool:
	return save.story.seen.has(key)


## The save with `keys` added to story.seen (the same object when nothing is new).
static func mark_story_seen(save: Dictionary, keys: Array) -> Dictionary:
	var fresh: Array = []
	for k in keys:
		if not save.story.seen.has(k) and not fresh.has(k):
			fresh.append(k)
	if fresh.is_empty():
		return save
	var out := save.duplicate()
	out.story = {"seen": save.story.seen + fresh}
	return out


static func prologue_cutscene() -> Dictionary:
	var panels: Array = []
	var keys := prologue_keys()
	for i in keys.size():
		panels.append({"image": "prologue_%d" % (i + 1), "sender": line_sender(keys[i]), "key": keys[i]})
	return {"id": "prologue", "panels": panels, "title_key": null, "seen": [SEEN_PROLOGUE]}


static func chapter_cutscene(skill: String) -> Dictionary:
	var panels: Array = []
	for key in chapter_keys(skill):
		panels.append({"image": "ch_" + skill, "sender": line_sender(key), "key": key})
	return {"id": "chapter:" + skill, "panels": panels, "title_key": chapter_title_key(skill), "seen": [seen_chapter_key(skill)]}


static func ending_cutscene() -> Dictionary:
	var panels: Array = []
	var keys := ending_keys()
	for i in keys.size():
		panels.append({"image": "ending_%d" % (i + 1), "sender": line_sender(keys[i]), "key": keys[i]})
	return {"id": "ending", "panels": panels, "title_key": null, "seen": [SEEN_ENDING]}


## True until the prologue has been seen (the menu's Start plays it).
static func prologue_due(save: Dictionary) -> bool:
	return not has_seen(save, SEEN_PROLOGUE)


## True when the chapter of `skill` has not been seen (neither chapter:<skill> nor a legacy bare id).
static func chapter_due(save: Dictionary, skill: String) -> bool:
	return not has_seen(save, seen_chapter_key(skill)) and not has_seen(save, skill)


## Save id of the final boss (the core).
static func final_boss_id() -> String:
	var b = Bosses.boss_for(Content.CORE_PLANET_ID)
	return b.id if b != null else "boss:core"


## True after the final boss is beaten until the ending has been seen.
static func ending_due(save: Dictionary) -> bool:
	return save.bosses_defeated.has(final_boss_id()) and not has_seen(save, SEEN_ENDING)


## Skill of the sector the player is in (null for an unknown location).
static func location_skill(save: Dictionary) -> Variant:
	var s = Content.sector_by_id(save.location.sector_id)
	return s.skill if s != null else null


## The cutscene the star map plays before it shows: the ending, else the chapter of the location's
## skill. Null = none. (The menu's Start plays the prologue.)
static func next_cutscene(save: Dictionary) -> Variant:
	if ending_due(save):
		return ending_cutscene()
	var skill = location_skill(save)
	if skill != null and chapter_due(save, skill):
		return chapter_cutscene(skill)
	return null


## Won planets of a skill: planets of its sectors with at least one mission won.
static func won_planets_of_skill(save: Dictionary, skill: String) -> int:
	var n := 0
	for s in Content.sectors_of_skill(skill):
		for p in Content.planets_of_sector(s.id):
			if Mastery.planet_progress(save, p.id).wins > 0:
				n += 1
	return n


## The radio drip due for `skill`: the lowest unseen n whose threshold is reached
## ({n, key, seen}; null = none).
static func pending_drip(save: Dictionary, skill: String) -> Variant:
	if not drip_skills().has(skill):
		return null
	var won := won_planets_of_skill(save, skill)
	for i in DRIP_THRESHOLDS.size():
		var n := i + 1
		if won >= DRIP_THRESHOLDS[i] and not has_seen(save, seen_drip_key(skill, n)):
			return {"n": n, "key": drip_key(skill, n), "seen": seen_drip_key(skill, n)}
	return null


# ---------------------------------------------------------------------- codex

## Unlocked codex entries, in CODEX_IDS order: world and crew after the prologue, a faction on
## first contact (any save.contacts entry of it), NULA once chapter 5 (negatives) is seen.
static func codex_unlocked(save: Dictionary) -> Array:
	var prologue := has_seen(save, SEEN_PROLOGUE)
	var out: Array = []
	for id in CODEX_IDS:
		var unlocked := prologue
		if Enemies.FACTIONS.has(id):
			unlocked = false
			for c in save.contacts:
				if str(c).begins_with(id + ":"):
					unlocked = true
					break
		elif id == "nula":
			unlocked = not chapter_due(save, "negatives")
		if unlocked:
			out.append(id)
	return out


## Every story line the player has heard, in the order seen (no duplicates).
static func seen_lines(save: Dictionary) -> Array:
	var out: Array = []
	for s in save.story.seen:
		var keys: Array = []
		if s == SEEN_PROLOGUE:
			keys = prologue_keys()
		elif s == SEEN_ENDING:
			keys = ending_keys()
		elif s.begins_with("chapter:"):
			for skill in CHAPTER_SKILLS:
				if s == seen_chapter_key(skill):
					keys = chapter_keys(skill)
					break
		elif s.begins_with("drip:"):
			for skill in drip_skills():
				for n in range(1, DRIP_THRESHOLDS.size() + 1):
					if s == seen_drip_key(skill, n):
						keys.append(drip_key(skill, n))
		for k in keys:
			if not out.has(k):
				out.append(k)
	return out


# ---------------------------------------------------------------------- liberation (v13)

## Every boss sector (each has a warlord); freeing all of them is the campaign.
static func boss_sectors() -> Array:
	var out: Array = []
	for s in Content.sectors():
		if Bosses.boss_planet_of_sector(s.id) != null:
			out.append(s.id)
	return out


static func free_total() -> int:
	return boss_sectors().size()


## A sector is free once its warlord is defeated; typing sectors are free from the start (unknown ids: false).
## `save` needs only bosses_defeated.
static func is_sector_free(sector_id: String, save: Dictionary) -> bool:
	var sector = Content.sector_by_id(sector_id)
	if sector == null:
		return false
	if sector.skill == "typing":
		return true
	var planet = Bosses.boss_planet_of_sector(sector_id)
	var boss = Bosses.boss_for(planet) if planet != null else null
	return boss != null and save.bosses_defeated.has(boss.id)


## Boss sectors freed so far ("Freed 3 / 25").
static func freed_count(save: Dictionary) -> int:
	var n := 0
	for id in boss_sectors():
		if is_sector_free(id, save):
			n += 1
	return n


## The sector a won warlord mission frees (null for other planets).
static func sector_freed_by(planet_id: String) -> Variant:
	var boss = Bosses.boss_for(planet_id)
	return boss.id.substr("boss:".length()) if boss != null else null


static func freed_key(faction: String) -> String:
	return "story.freed." + faction


# ---------------------------------------------------------------------- star map objective

## The one goal shown under the freed counter (see story.ts objectiveFor): free the system, then
## the warlord, then fly on (null after the final boss and for an unknown location).
static func objective_for(save: Dictionary) -> Variant:
	var sector = Content.sector_by_id(save.location.sector_id)
	var system = Content.system_by_id(save.location.system_id)
	if sector == null or system == null:
		return null
	var boss_planet = Bosses.boss_planet_of_sector(sector.id)
	for p in system.planets:
		if p.id != boss_planet and Mastery.planet_progress(save, p.id).wins == 0:
			return {"key": "meta.objective.freeSystem", "params": {"system": system.name}, "key_params": {}}
	var boss = Bosses.boss_for(boss_planet) if boss_planet != null else null
	if boss != null and not save.bosses_defeated.has(boss.id):
		return {"key": "meta.objective.boss", "params": {}, "key_params": {"boss": boss.name_key}}
	if boss != null and boss.id == final_boss_id():
		return null
	return {"key": "meta.objective.nextSector", "params": {}, "key_params": {}}
