class_name RadioLine
extends Node2D
## Port of src/fx/RadioLine.ts: call-card style subtitles during the boss fight (and missions):
## portrait, sender and one line in a corner, each shown for 3 s; a newer line replaces one still
## waiting and cuts the shown one short (after MIN_MS). An optional voice clip plays with each.
## RadioLine.new(parent, x, y, depth); say(msg) with msg (TS RadioMessage, already translated):
##   {sender, line, portrait (texture key or null = alien transmission, a glow in `color`), color,
##    voice_urls (Array), volume, on_show (Callable, optional), show_ms (default 3000)}.
## Its clock runs with the scene (stops while the scene is paused, like Phaser's scene time).

const W := 232.0
const H := 72.0
## Height of a subtitle box (callers place it).
const RADIO_H := H
const PAD := 8.0
const PORTRAIT := 40.0
const SHOW_MS := 3000.0
const FADE_MS := 180.0
## A line is shown at least this long before a newer one replaces it.
const MIN_MS := 1400.0

var _x: float
var _y: float
var _queue: Array = []
var _current: Node2D = null
var _timer: Tween = null
var _shown_at := 0.0
var _now := 0.0
var _voice: VoiceLine


func _init(parent: Node, x: float, y: float, depth: int) -> void:
	_x = x
	_y = y
	z_index = depth
	_voice = VoiceLine.new()
	add_child(_voice)
	if parent != null:
		parent.add_child(self)


func _process(delta: float) -> void:
	_now += delta * 1000.0


## Shows `msg` now, or next: a newer line replaces one still waiting and cuts the shown one short
## (after MIN_MS), so the subtitles keep up with the fight.
func say(msg: Dictionary) -> void:
	_queue.clear()
	_queue.append(msg)
	var c := _current
	if c == null:
		_next()
		return
	_kill_timer()
	var left := maxf(0.0, MIN_MS - (_now - _shown_at))
	_timer = PTween.delayed_call(self, left, _end.bind(c))


## Removes everything at once (scene shutdown).
func clear() -> void:
	_queue.clear()
	_kill_timer()
	if _current != null and is_instance_valid(_current):
		_current.queue_free()
	_current = null
	_voice.stop()


## The line on screen now (tests, screenshots), or null.
func current_box() -> Node2D:
	return _current


func _kill_timer() -> void:
	if _timer != null and _timer.is_valid():
		_timer.kill()
	_timer = null


func _next() -> void:
	if _queue.is_empty():
		return
	var msg: Dictionary = _queue.pop_front()
	var color: int = msg.color
	var c := Node2D.new()
	c.position = Vector2(_x - 24, _y)
	c.modulate.a = 0
	var g := PGraphics.new()
	g.fill_style(UiTheme.BG, 0.86)
	g.fill_rect(0, 0, W, H)
	UiPanel.draw_brackets(g, 0, 0, W, H, color, 0.85, 8)
	g.line_style(1, color, 0.8)
	g.stroke_rect(PAD - 1.5, PAD - 1.5, PORTRAIT + 3, PORTRAIT + 3)
	var px := PAD + PORTRAIT / 2
	var py := PAD + PORTRAIT / 2
	var portrait_key = msg.get("portrait")
	var portrait: PImage
	if portrait_key != null and Assets.has_image(str(portrait_key)):
		portrait = PImage.make(null, px, py, str(portrait_key))
		portrait.set_display_size(PORTRAIT, PORTRAIT)
	else:
		portrait = PImage.make(null, px, py, Tex.GLOW)
		portrait.set_display_size(PORTRAIT * 1.3, PORTRAIT * 1.3)
		portrait.set_tint(color)
		portrait.material = ParticleBurst.add_material()
	var crew := portrait_key != null
	var color_css := UiTheme.css(color)
	var tx := PAD + PORTRAIT + 10
	var sender := PText.new(str(msg.get("sender", "")).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.small, "color": UiTheme.css(UiTheme.TEXT_DIM) if crew else color_css,
		"letter_spacing": UiTheme.LETTER_SPACING.caps}))
	sender.position = Vector2(tx, PAD - 2)
	var line := PText.new(str(msg.get("line", "")), TextStyles.numeral({
		"font_size": UiTheme.SIZES.label, "color": UiTheme.css(UiTheme.TEXT) if crew else color_css, "line_spacing": 2,
		"word_wrap_width": W - tx - PAD}))
	line.position = Vector2(tx, PAD + 14)
	for n in [g, portrait, sender, line]:
		c.add_child(n)
	add_child(c)
	_current = c
	PTween.add(c, {"x": _x, "alpha": 1.0}, 220, "Cubic.easeOut")
	var on_show = msg.get("on_show")
	if on_show is Callable and (on_show as Callable).is_valid():
		on_show.call()
	_voice.play(msg.get("voice_urls", []), float(msg.get("volume", 0.0)))
	_shown_at = _now
	_timer = PTween.delayed_call(self, float(msg.get("show_ms", SHOW_MS)), _end.bind(c))


## Fades the shown line out, then the next one comes.
func _end(c: Node2D) -> void:
	_timer = null
	if _current != c:
		return
	_current = null
	if not is_instance_valid(c):
		_next()
		return
	PTween.add(c, {"alpha": 0.0}, FADE_MS, "Linear", {"on_complete": _faded.bind(c)})


func _faded(c: Node2D) -> void:
	c.queue_free()
	if _current == null:
		_next()
