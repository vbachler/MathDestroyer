extends GameScene
## Port of src/scenes/CodexScene.ts: the log (Dnevnik): tab 1 lists the codex entries (locked ones
## show "???") with the selected entry's picture and one or two sentences; tab 2 lists every story
## line heard so far, in order, each with a replay button for its voice. Esc or Back returns to the menu.
## Data: {tab: "entries" | "messages"}.

const LIST_X := 64.0
const LIST_Y := 112.0
const ROW_H := 40.0
const LIST_W := 260.0
const PANEL_X := 400.0
const PANEL_W := UiTheme.GAME_WIDTH - PANEL_X - 64
const IMAGE_Y := 112.0
const IMAGE_W := 560.0
const IMAGE_H := 315.0
const MSG_TOP := 100.0
const MSG_BOTTOM := UiTheme.GAME_HEIGHT - 28.0
const MSG_ROW := 56.0
const NULA_COLOR := 0xff3a3a
## Same values as src/fx/assets.ts FACTION_COLOR (fallback tint of a faction's scout).
const FACTION_COLOR := {"raider": 0xff5a4f, "hive": 0xc8892a, "machine": 0x8fd6e8, "void": 0xa060e0}
const CutsceneScript := preload("res://scenes/cutscene.gd")

var tab := "entries"
var selected := "lattice"
var _content: Node2D
var _voice: VoiceLine
var _scroll := 0.0
var _scroll_max := 0.0
var _list: Node2D = null
var _entry: Node2D = null
var _marker: PGraphics
var _rows: Array[PText] = []
var _unlocked: Array = []
var _drag_y := -1.0


## Picture of a codex entry: a story image, a crew portrait or the faction's scout.
## {key, tint (int or -1), kind: "wide" | "square" | "ship"}; key "" when the picture is missing.
static func entry_image(id: String) -> Dictionary:
	var story := {"lattice": "prologue_1", "static": "prologue_2", "dawn": "prologue_4", "nula": "ch_negatives"}
	if story.has(id):
		return {"key": CutsceneScript.story_image(story[id]), "tint": -1, "kind": "wide"}
	if Enemies.FACTIONS.has(id):
		# enemyLookFor(faction, 'scout', 0): raider scouts are ship_enemy_a; others their own art, else
		# the raider scout tinted with the faction colour.
		if id == "raider":
			return {"key": Assets.IMG.ships.enemyA, "tint": -1, "kind": "ship"}
		var own := "enemy_%s_scout" % id
		if not Assets.has_image(own) and ResourceLoader.exists("res://assets/ships/%s.png" % own):
			Assets.add_texture(own, load("res://assets/ships/%s.png" % own))
		if Assets.has_image(own):
			return {"key": own, "tint": -1, "kind": "ship"}
		return {"key": Assets.IMG.ships.enemyA, "tint": FACTION_COLOR[id], "kind": "ship"}
	return {"key": Assets.IMG.portraits[id], "tint": -1, "kind": "square"}


func create(d: Dictionary) -> void:
	tab = d.get("tab", "entries")
	_scroll = 0
	_list = null
	_unlocked = Story.codex_unlocked(App.save)
	selected = _unlocked[0] if not _unlocked.is_empty() else "lattice"
	Sfx.start_ambience("menu")
	Backdrop.add_backdrop(self, Assets.IMG.bg.menu, {"overscan": 1.03})
	Backdrop.add_shade(self, 0.78)
	_voice = VoiceLine.new()
	add_child(_voice)

	var tabs := [["entries", App.t("meta.codex.entries")], ["messages", App.t("meta.codex.messages")]]
	for i in tabs.size():
		var id: String = tabs[i][0]
		var b := UiButton.new(self, LIST_X + 70 + i * 152, 48, tabs[i][1], func():
			if tab != id:
				App.goto("codex", {"tab": id}),
			{"width": 140, "height": 34, "variant": "primary" if tab == id else "ghost"})
		b.z_index = UiTheme.DEPTH.hud
	var back := UiButton.new(self, UiTheme.GAME_WIDTH - UiTheme.SPACING.l - 50, 48, App.t("common.back"), func(): App.goto("menu"),
		{"width": 100, "height": 32, "variant": "ghost"})
	back.z_index = UiTheme.DEPTH.hud

	_content = Node2D.new()
	add_child(_content)
	if tab == "entries":
		_build_entries()
	else:
		_build_messages()


func shutdown() -> void:
	if _voice != null:
		_voice.stop()

# ------------------------------------------------------------------ entries

func _build_entries() -> void:
	_marker = PGraphics.new()
	_content.add_child(_marker)
	_rows = []
	for i in Story.CODEX_IDS.size():
		var id: String = Story.CODEX_IDS[i]
		var open := _unlocked.has(id)
		var row := PText.make(_content, LIST_X, LIST_Y + i * ROW_H,
			App.t("codex.%s.title" % id).to_upper() if open else App.t("meta.codex.locked"), TextStyles.caps({
				"font_size": UiTheme.SIZES.body, "color": UiTheme.css(UiTheme.TEXT if open else UiTheme.DISABLED),
				"letter_spacing": UiTheme.LETTER_SPACING.caps,
			}))
		row.set_origin(0, 0.5)
		if open:
			var hit := HitArea.new(row.width, row.height, false)
			hit.position = Vector2(0, -row.height / 2)
			row.add_child(hit)
			hit.up.connect(func(inside: bool, _touch: bool):
				if not inside:
					return
				Sfx.click()
				selected = id
				_draw_marker()
				_show_entry(id))
		_rows.append(row)
	if not _unlocked.is_empty():
		_draw_marker()
		_show_entry(selected)


func _draw_marker() -> void:
	var m := _marker
	m.clear()
	var i := Story.CODEX_IDS.find(selected)
	m.fill_style(UiTheme.PRIMARY, 0.12)
	m.fill_rect(LIST_X - 8, LIST_Y + i * ROW_H - ROW_H / 2 + 3, LIST_W, ROW_H - 6)
	m.fill_style(UiTheme.PRIMARY, 0.9)
	m.fill_rect(LIST_X - 8, LIST_Y + i * ROW_H - ROW_H / 2 + 3, 3, ROW_H - 6)
	for k in _rows.size():
		var id: String = Story.CODEX_IDS[k]
		if _unlocked.has(id):
			_rows[k].set_color(UiTheme.css(UiTheme.PRIMARY if id == selected else UiTheme.TEXT))


func _show_entry(id: String) -> void:
	if _entry != null and is_instance_valid(_entry):
		_entry.queue_free()
	var c := Node2D.new()
	_content.add_child(c)
	_entry = c
	var pic := entry_image(id)
	var key: String = pic.key if pic.key != "" and Assets.has_image(pic.key) else ""
	if key == "" and pic.kind == "wide" and Assets.has_image(Assets.IMG.bg.starmap):
		key = Assets.IMG.bg.starmap
	var frame := PGraphics.new()
	c.add_child(frame)
	frame.fill_style(UiTheme.BG, 0.7)
	frame.fill_rect(PANEL_X, IMAGE_Y, IMAGE_W, IMAGE_H)
	# Phaser geometry mask -> a clipping Control over the picture rectangle.
	var clip := Control.new()
	clip.clip_contents = true
	clip.mouse_filter = Control.MOUSE_FILTER_IGNORE
	clip.position = Vector2(PANEL_X, IMAGE_Y)
	clip.size = Vector2(IMAGE_W, IMAGE_H)
	c.add_child(clip)
	if key != "":
		var img := PImage.make(clip, IMAGE_W / 2, IMAGE_H / 2, key)
		var tw: float = img.texture.get_width()
		var th: float = img.texture.get_height()
		var s := maxf(IMAGE_W / tw, IMAGE_H / th) if pic.kind == "wide" else minf((IMAGE_H - 24) / tw, (IMAGE_H - 24) / th)
		img.scale = Vector2(s, s)
		if pic.tint >= 0:
			img.set_tint(pic.tint)
	else:
		var glow := PImage.make(clip, IMAGE_W / 2, IMAGE_H / 2, Tex.GLOW)
		glow.set_tint(NULA_COLOR if id == "nula" else UiTheme.PRIMARY_DIM).set_blend_add()
		glow.scale = Vector2(2, 2)
	var border := PGraphics.new()
	c.add_child(border)
	border.line_style(1, UiTheme.PRIMARY, 0.5)
	border.stroke_rect(PANEL_X - 0.5, IMAGE_Y - 0.5, IMAGE_W + 1, IMAGE_H + 1)
	var title := PText.make(c, PANEL_X, IMAGE_Y + IMAGE_H + 26, App.t("codex.%s.title" % id).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.title, "color": UiTheme.css(NULA_COLOR if id == "nula" else UiTheme.PRIMARY),
		"letter_spacing": UiTheme.LETTER_SPACING.wide,
	}))
	PText.make(c, PANEL_X, title.position.y + 50, App.t("codex.%s.text" % id), TextStyles.body({
		"font_size": 20, "color": UiTheme.css(UiTheme.TEXT), "line_spacing": 6, "word_wrap_width": PANEL_W,
	}))

# ------------------------------------------------------------------ messages

func _build_messages() -> void:
	var keys := Story.seen_lines(App.save)
	if keys.is_empty():
		var empty := PText.make(_content, UiTheme.GAME_WIDTH / 2.0, UiTheme.GAME_HEIGHT / 2.0, App.t("meta.codex.empty"),
			TextStyles.body({"color": UiTheme.css(UiTheme.TEXT_DIM)}))
		empty.set_origin(0.5)
		return
	var view_h := MSG_BOTTOM - MSG_TOP
	# Phaser geometry mask -> a clipping Control over the list band.
	var clip := Control.new()
	clip.clip_contents = true
	clip.mouse_filter = Control.MOUSE_FILTER_PASS
	clip.position = Vector2(0, MSG_TOP)
	clip.size = Vector2(UiTheme.GAME_WIDTH, view_h)
	_content.add_child(clip)
	var list := Node2D.new()
	clip.add_child(list)
	_list = list
	for i in keys.size():
		var key: String = keys[i]
		var y := i * MSG_ROW + MSG_ROW / 2
		var sender := Story.line_sender(key)
		var nula := sender == "nula"
		UiButton.new(list, LIST_X + 18, y, "▶", func():
			_voice.play(Assets.voice_url_for(key, App.i18n.locale), App.save.settings.sfx_volume),
			{"width": 36, "height": 30, "variant": "ghost", "font_size": UiTheme.SIZES.small + 1})
		var portrait := CutsceneScript.line_portrait(sender)
		if portrait != "" and Assets.has_image(portrait):
			PImage.make(list, LIST_X + 66, y, portrait).set_display_size(40, 40)
		else:
			PImage.make(list, LIST_X + 66, y, Tex.GLOW).set_display_size(44, 44) \
				.set_tint(NULA_COLOR if nula else UiTheme.PRIMARY_DIM).set_blend_add()
		PText.make(list, LIST_X + 100, y - 11, App.t("story.sender.%s" % sender).to_upper(), TextStyles.caps({
			"font_size": UiTheme.SIZES.small, "color": UiTheme.css(NULA_COLOR if nula else UiTheme.TEXT_DIM),
			"letter_spacing": UiTheme.LETTER_SPACING.caps,
		})).set_origin(0, 0.5)
		PText.make(list, LIST_X + 100, y + 9, App.t(key), TextStyles.numeral({
			"font_size": UiTheme.SIZES.body, "color": UiTheme.css(NULA_COLOR if nula else UiTheme.TEXT),
		})).set_origin(0, 0.5)
	_scroll_max = maxf(0, keys.size() * MSG_ROW - view_h)
	# Newest at the bottom: start scrolled to the end.
	set_scroll(_scroll_max)


func set_scroll(v: float) -> void:
	_scroll = minf(_scroll_max, maxf(0, v))
	if _list != null:
		_list.position.y = -_scroll


func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_ESCAPE:
		get_viewport().set_input_as_handled()
		App.goto("menu")
		return
	if _list == null:
		return
	if event is InputEventMouseButton:
		if event.pressed and (event.button_index == MOUSE_BUTTON_WHEEL_UP or event.button_index == MOUSE_BUTTON_WHEEL_DOWN):
			# Browser wheel deltaY of one notch is 100 (Chrome / Edge on Windows).
			var notches: float = event.factor if event.factor > 0 else 1.0
			set_scroll(_scroll + 100.0 * notches * (1 if event.button_index == MOUSE_BUTTON_WHEEL_DOWN else -1) * 0.6)
		elif event.button_index == MOUSE_BUTTON_LEFT:
			_drag_y = make_input_local(event).position.y if event.pressed else -1.0
	elif event is InputEventMouseMotion and _drag_y >= 0 and (event.button_mask & MOUSE_BUTTON_MASK_LEFT) != 0:
		var y: float = make_input_local(event).position.y
		set_scroll(_scroll - (y - _drag_y))
		_drag_y = y
