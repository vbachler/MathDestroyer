extends GameScene
## Port of src/scenes/CutsceneScene.ts (ARCHITECTURE.md v12): an optional chapter title card, then one
## full-screen picture per line with a subtitle bar (sender portrait and name, the line typed out) and
## its voice clip. The picture is the story clip (assets/story/<name>.ogv in a VideoStreamPlayer: plays
## once, forward, slowed so it lasts as long as the lines spoken over it, then holds its last frame,
## hint of zoom), else the story image (slow Ken Burns zoom), else bg_starmap; vignette, 400 ms
## crossfade. Click / Enter / Space finishes the typing, then advances; panels advance by themselves
## after the clip (+1.2 s) or, silent, after max(3.5 s, 60 ms per character). Skip / Esc ends it.
##
## Data (TS CutsceneSceneData, snake_case): {panels: [{image, sender, key}], title (i18n key or null),
## seen (story.seen keys marked at the end), on_done: {scene, data}}. Build it from a core Cutscene
## with cutscene_data(c, on_done). Dev only (screenshots): {story: "prologue" | "ending" | <skill>,
## start_panel: n} builds the cutscene from Story and starts at panel n (no title card when n > 0).

const CX := UiTheme.GAME_WIDTH / 2.0
const TITLE_MS := 1600.0
const FADE_MS := 400.0
const CHARS_PER_S := 35.0
const AFTER_VOICE_MS := 1200.0
const MIN_SILENT_MS := 3500.0
const MS_PER_CHAR_SILENT := 60.0
const ZOOM_TO := 1.06
const ZOOM_MS := 14000.0
## Clips already move, so they get only a hint of zoom.
const CLIP_ZOOM_TO := 1.02
## Length of a story clip at normal speed (81 frames at 16 fps).
const CLIP_SEC := 81.0 / 16.0
## Slowest playback, so motion never looks frozen.
const CLIP_RATE_MIN := 0.3
const BAR_TOP := 586.0
const PORTRAIT := 76.0
const PORTRAIT_X := 96.0
const TEXT_X := PORTRAIT_X + PORTRAIT / 2 + 22
const TEXT_W := UiTheme.GAME_WIDTH - TEXT_X - 96
const NULA_COLOR := 0xff3a3a
const MANIFEST := "res://assets/manifest.json"

var _d: Dictionary
var _index := -1
## The current picture: a PImage or a VideoStreamPlayer (null = plain background).
var _image: CanvasItem = null
var _portrait: PImage
var _portrait_frame: PGraphics
var _sender_text: PText
var _line_text: PText
var _subtitle: Node2D
var _voice: VoiceLine
## Voice clip lengths by line key (ms), from the asset manifest (empty when unknown).
var _voice_ms := {}
var _typing: Tween = null
var _shown := 0
var _advance_timer: Tween = null
var _voice_watch := false
var _full_line := ""
var _in_title := false
var _title_objs: Array = []
var _title_tween: Tween = null
var _done := false
var _fade: ColorRect


## Scene data for a core Cutscene (Story.prologue_cutscene() ...).
static func cutscene_data(c: Dictionary, on_done: Dictionary) -> Dictionary:
	return {"panels": c.panels, "title": c.title_key, "seen": c.seen, "on_done": on_done}


## Texture key of a story image (Assets.story_image_key in the TS port of assets.ts), loading
## res://assets/story/<name>.jpg into the registry on first use. "" when it does not exist.
static func story_image(name: String) -> String:
	var key := "story_" + name
	if Assets.has_image(key):
		return key
	var path := "res://assets/story/%s.jpg" % name
	if ResourceLoader.exists(path):
		var tex = load(path)
		if tex is Texture2D:
			Assets.add_texture(key, tex)
			return key
	return ""


## Path of the story clip of `name`, or "" when there is none.
static func clip_path(name: String) -> String:
	var path := "res://assets/story/%s.ogv" % name
	return path if ResourceLoader.exists(path) else ""


## Playback rate of a clip shown for `span_ms`: it lasts as long as the lines (never slower than 0.3).
static func clip_rate(span_ms: float) -> float:
	return clampf(CLIP_SEC * 1000.0 / maxf(1.0, span_ms), CLIP_RATE_MIN, 1.0)


## Voice clip lengths in ms by line key (the manifest's voiceMs, written by tools/process-art.mjs).
static func load_voice_ms() -> Dictionary:
	if not FileAccess.file_exists(MANIFEST):
		return {}
	var parsed = JSON.parse_string(FileAccess.get_file_as_string(MANIFEST))
	if parsed is Dictionary and parsed.get("voiceMs") is Dictionary:
		return parsed.voiceMs
	return {}


## Portrait of a story line's sender; "" for NULA (shown as a red glow).
static func line_portrait(sender: String) -> String:
	return "" if sender == "nula" else Assets.portrait_for(sender)


func create(data_in: Dictionary) -> void:
	_d = _resolve(data_in)
	_index = -1
	_voice_ms = load_voice_ms()
	Sfx.start_ambience("menu")
	_voice = VoiceLine.new()
	add_child(_voice)

	# Vignette and the dark band under the subtitles, above the images.
	var vig := PImage.make(self, CX, UiTheme.GAME_HEIGHT / 2.0, Tex.VIGNETTE)
	vig.set_display_size(UiTheme.GAME_WIDTH, UiTheme.GAME_HEIGHT).set_tint(UiTheme.BG).set_alpha(0.9)
	vig.z_index = UiTheme.DEPTH.world + 1
	Backdrop.add_shade(self, 0, {"from": BAR_TOP - 90, "alpha": 0.92}, UiTheme.DEPTH.world + 2)

	_build_subtitle()
	var skip := UiButton.new(self, UiTheme.GAME_WIDTH - UiTheme.SPACING.l - 60, UiTheme.SPACING.l + 16, App.t("common.skip"),
		func(): _finish(), {"width": 120, "height": 32, "variant": "ghost", "font_size": UiTheme.SIZES.small + 1})
	skip.z_index = UiTheme.DEPTH.overlay

	# Phaser camera fadeIn / fadeOut: a black sheet over everything.
	_fade = ColorRect.new()
	_fade.color = Color.BLACK
	_fade.size = Vector2(UiTheme.GAME_WIDTH, UiTheme.GAME_HEIGHT)
	_fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_fade.z_index = 4000
	add_child(_fade)
	PTween.add(_fade, {"alpha": 0}, FADE_MS, "Linear")

	var start: int = int(_d.get("start_panel", 0))
	if _d.get("title") != null and str(_d.title) != "" and start == 0:
		_show_title(App.t(_d.title))
	else:
		_show_panel(start)


## The data as given, or (dev) built from {story, start_panel}.
func _resolve(d: Dictionary) -> Dictionary:
	if not d.has("story"):
		return d
	var id: String = d.story
	var c: Dictionary
	if id == "prologue":
		c = Story.prologue_cutscene()
	elif id == "ending":
		c = Story.ending_cutscene()
	else:
		c = Story.chapter_cutscene(id)
	var out := cutscene_data(c, d.get("on_done", {"scene": "star_map"}))
	out.start_panel = int(d.get("start_panel", 0))
	return out


func shutdown() -> void:
	if _voice != null:
		_voice.stop()


func update(_delta_ms: float) -> void:
	# A real clip: when it ends, the next panel follows after AFTER_VOICE_MS (TS VoiceLine onEnd).
	if _voice_watch and not _voice.is_playing():
		_voice_watch = false
		_schedule_advance(AFTER_VOICE_MS)
	# Forward only: the clip stops on its last frame instead of ending (and blanking).
	if _image is VideoStreamPlayer:
		var v: VideoStreamPlayer = _image
		if v.is_playing() and not v.paused:
			var length := v.get_stream_length()
			if length > 0 and v.stream_position >= length - 0.06:
				v.paused = true


func _build_subtitle() -> void:
	var y := BAR_TOP + (UiTheme.GAME_HEIGHT - BAR_TOP) / 2
	_subtitle = Node2D.new()
	_subtitle.z_index = UiTheme.DEPTH.hud
	_subtitle.modulate.a = 0
	add_child(_subtitle)
	_portrait_frame = PGraphics.new()
	_subtitle.add_child(_portrait_frame)
	_portrait = PImage.make(_subtitle, PORTRAIT_X, y, Tex.GLOW)
	_portrait.set_display_size(PORTRAIT, PORTRAIT)
	_sender_text = PText.make(_subtitle, TEXT_X, y - PORTRAIT / 2 + 2, "", TextStyles.caps({
		"font_size": UiTheme.SIZES.label, "color": UiTheme.css(UiTheme.PRIMARY), "letter_spacing": UiTheme.LETTER_SPACING.caps,
	}))
	_line_text = PText.make(_subtitle, TEXT_X, y - PORTRAIT / 2 + 24, "", TextStyles.numeral({
		"font_size": 23, "color": UiTheme.css(UiTheme.TEXT), "line_spacing": 6,
	}))


## Chapter title card: big caps title over black, 1.6 s, then the first panel.
func _show_title(title: String) -> void:
	_in_title = true
	var holder := Node2D.new()
	holder.z_index = UiTheme.DEPTH.overlay
	holder.modulate.a = 0
	add_child(holder)
	var text := PText.make(holder, CX, UiTheme.GAME_HEIGHT / 2.0, title.to_upper(), TextStyles.title({
		"font_size": UiTheme.SIZES.hero - 10, "color": UiTheme.css(UiTheme.TEXT),
		"letter_spacing": UiTheme.LETTER_SPACING.wide * 2, "align": "center",
	}))
	text.set_origin(0.5)
	var rule := PGraphics.new()
	holder.add_child(rule)
	rule.fill_style(UiTheme.PRIMARY, 0.8)
	rule.fill_rect(CX - 40, UiTheme.GAME_HEIGHT / 2.0 + 40 - 0.5, 80, 1)
	Sfx.radio_chirp()
	_title_objs = [holder]
	_title_tween = PTween.add(holder, {"alpha": 1}, FADE_MS, "Linear", {"hold": TITLE_MS, "yoyo": true, "on_complete": func():
		_destroy_title()
		_end_title()})


func _destroy_title() -> void:
	for o in _title_objs:
		if is_instance_valid(o):
			o.queue_free()
	_title_objs = []


func _end_title() -> void:
	if not _in_title:
		return
	_in_title = false
	if not _done:
		_show_panel(0)


func _show_panel(i: int) -> void:
	if _done:
		return
	var panels: Array = _d.panels
	if i >= panels.size():
		_finish()
		return
	_index = i
	var panel: Dictionary = panels[i]
	_swap_image(panel.image, i > 0 and panels[i - 1].image == panel.image)
	_show_line(panel)


## Crossfades to the panel's picture (story clip, else story image, else bg_starmap, else plain black).
func _swap_image(name: String, same: bool) -> void:
	if same and _image != null:
		return
	var clip := clip_path(name)
	if clip != "":
		_swap_visual(_make_clip(clip, _clip_span_ms(name)))
		return
	var story := story_image(name)
	var key := story if story != "" else (Assets.IMG.bg.starmap if Assets.has_image(Assets.IMG.bg.starmap) else "")
	var old := _image
	_image = null
	if key != "":
		var img := PImage.make(self, CX, UiTheme.GAME_HEIGHT / 2.0, key)
		img.z_index = UiTheme.DEPTH.world
		img.set_alpha(0)
		var base := Backdrop.cover_scale(img.texture.get_width(), img.texture.get_height())
		img.scale = Vector2(base, base)
		PTween.add(img, {"alpha": 1}, FADE_MS)
		PTween.add(img, {"scale": base * ZOOM_TO}, ZOOM_MS, "Sine.easeOut")
		_image = img
	_fade_old(old)


## A muted story clip covering the screen, or null if it cannot play.
func _make_clip(path: String, span_ms: float) -> VideoStreamPlayer:
	var stream = load(path)
	if not stream is VideoStream:
		return null
	var v := VideoStreamPlayer.new()
	v.stream = stream
	v.expand = true
	v.loop = false
	v.volume_db = -80
	v.size = Vector2(UiTheme.GAME_WIDTH, UiTheme.GAME_HEIGHT)
	v.pivot_offset = v.size / 2
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	v.z_index = UiTheme.DEPTH.world
	v.modulate.a = 0
	add_child(v)
	# Plays once, forward, slowed so it lasts as long as the lines spoken over it; it then holds
	# its last frame.
	v.speed_scale = clip_rate(span_ms)
	v.play()
	PTween.add(v, {"scale": CLIP_ZOOM_TO}, ZOOM_MS, "Sine.easeOut")
	return v


## How long the panels showing `name` (from the current one on) are expected to last.
func _clip_span_ms(name: String) -> float:
	return clip_span_ms(_d.panels, maxi(0, _index), name, _voice_ms, func(key: String) -> int: return App.t(key).length())


## Pure part of _clip_span_ms (tests): voice length (or the silent time) + AFTER_VOICE_MS per panel.
static func clip_span_ms(panels: Array, from: int, name: String, voice_ms: Dictionary, chars_of: Callable) -> float:
	var ms := 0.0
	var i := from
	while i < panels.size() and panels[i].image == name:
		var key: String = panels[i].key
		if voice_ms.has(key):
			ms += float(voice_ms[key])
		else:
			ms += maxf(MIN_SILENT_MS, MS_PER_CHAR_SILENT * chars_of.call(key))
		ms += AFTER_VOICE_MS
		i += 1
	return ms


## Crossfades from the current visual to `next` (a clip); falls back to nothing when null.
func _swap_visual(next: CanvasItem) -> void:
	var old := _image
	_image = next
	if next != null:
		PTween.add(next, {"alpha": 1}, FADE_MS)
	_fade_old(old)


func _fade_old(old: CanvasItem) -> void:
	if old != null and is_instance_valid(old):
		old.z_index = UiTheme.DEPTH.world - 1
		PTween.add(old, {"alpha": 0}, FADE_MS, "Linear", {"delay": FADE_MS / 2, "on_complete": old.queue_free})


func _show_line(panel: Dictionary) -> void:
	var nula: bool = panel.sender == "nula"
	var color := NULA_COLOR if nula else UiTheme.PRIMARY
	var css := UiTheme.css(color)
	var portrait := line_portrait(panel.sender)
	var g := _portrait_frame
	g.clear()
	g.line_style(1, color, 0.85)
	g.stroke_rect(PORTRAIT_X - PORTRAIT / 2 - 1.5, _portrait.position.y - PORTRAIT / 2 - 1.5, PORTRAIT + 3, PORTRAIT + 3)
	if portrait != "" and Assets.has_image(portrait):
		_portrait.set_texture_key(portrait).set_display_size(PORTRAIT, PORTRAIT).clear_tint().set_blend_add(false)
	else:
		_portrait.set_texture_key(Tex.GLOW).set_display_size(PORTRAIT * 1.2, PORTRAIT * 1.2)
		_portrait.set_tint(NULA_COLOR if nula else UiTheme.PRIMARY_DIM).set_blend_add(true)
	_sender_text.set_text(App.t("story.sender.%s" % panel.sender).to_upper()).set_color(css)
	_line_text.set_color(css if nula else UiTheme.css(UiTheme.TEXT))
	_line_text.set_word_wrap_width(TEXT_W)
	_full_line = "\n".join(_line_text.get_wrapped_text(App.t(panel.key)))
	_line_text.set_word_wrap_width(0)
	_line_text.set_text("")
	PTween.kill_tweens_of(_subtitle)
	_subtitle.modulate.a = 0
	PTween.add(_subtitle, {"alpha": 1}, 260)

	if _typing != null:
		_typing.kill()
	_shown = 0
	var total := _full_line.length()
	_typing = PTween.every(self, 1000.0 / CHARS_PER_S, func():
		_shown = mini(total, _shown + 1)
		_line_text.set_text(_full_line.substr(0, _shown)), maxi(0, total - 1))

	if nula:
		Sfx.alien_chatter(1.6, 0.7)
	else:
		Sfx.radio_chirp()
	_voice_watch = false
	_schedule_advance(maxf(MIN_SILENT_MS, MS_PER_CHAR_SILENT * total))
	_voice.play(Assets.voice_url_for(panel.key, App.i18n.locale), App.save.settings.sfx_volume)
	if _voice.is_playing():
		# A real clip: wait for its end instead of the silent timer.
		if _advance_timer != null:
			_advance_timer.kill()
		_advance_timer = null
		_voice_watch = true


func _schedule_advance(ms: float) -> void:
	if _advance_timer != null:
		_advance_timer.kill()
	var index := _index
	_advance_timer = PTween.delayed_call(self, ms, func():
		if _index == index:
			_next())


## Click / Enter / Space: finish the typing first, then the next panel.
func press() -> void:
	if _done:
		return
	if _in_title:
		if _title_tween != null:
			_title_tween.kill()
		_destroy_title()
		_end_title()
		return
	if _typing != null and _shown < _full_line.length():
		_typing.kill()
		_typing = null
		_shown = _full_line.length()
		_line_text.set_text(_full_line)
		return
	_next()


func _next() -> void:
	if _advance_timer != null:
		_advance_timer.kill()
	_advance_timer = null
	_voice_watch = false
	_voice.stop()
	_show_panel(_index + 1)


## Marks the story keys seen and leaves (after the last panel or on Skip).
func _finish() -> void:
	if _done:
		return
	_done = true
	_voice_watch = false
	_voice.stop()
	if _typing != null:
		_typing.kill()
	if _advance_timer != null:
		_advance_timer.kill()
	var seen: Array = _d.get("seen", [])
	if not seen.is_empty():
		App.save = Story.mark_story_seen(App.save, seen)
		App.persist()
	var on_done: Dictionary = _d.get("on_done", {"scene": "star_map"})
	PTween.kill_tweens_of(_fade)
	PTween.add(_fade, {"alpha": 1}, FADE_MS, "Linear", {"on_complete": func():
		App.goto(on_done.scene, on_done.get("data", {}))})


func _unhandled_input(event: InputEvent) -> void:
	# Pointer up on nothing interactive (the Skip button takes its own clicks).
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT and not event.pressed:
		press()
	elif event is InputEventKey and event.pressed and not event.echo:
		var kc: int = event.keycode
		if kc == KEY_ENTER or kc == KEY_KP_ENTER or kc == KEY_SPACE:
			get_viewport().set_input_as_handled()
			press()
		elif kc == KEY_ESCAPE:
			get_viewport().set_input_as_handled()
			_finish()
