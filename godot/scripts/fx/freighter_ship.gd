class_name FreighterShip
extends Node2D
## Port of src/fx/Freighter.ts: the convoy's freighter (v13): the long hull (nose right) with blinking
## convoy lights, an engine glow at the stern, hp pips above it and fires that grow with the damage.
## FreighterShip.new(parent, x, y, max_hp). The node origin is the hull centre.

## Drawn length of the freighter (px) and its hull height as a share of that (the art is ~5.3 : 1).
const FREIGHTER_W := 300.0
const HULL_H := FREIGHTER_W * 0.19
## Convoy running lights: green to starboard, white along the spine, red to port.
const LIGHTS := [
	{"x": -0.46, "y": -0.32, "color": 0x7fe08a, "phase": 0.0},
	{"x": -0.2, "y": -0.34, "color": 0xffffff, "phase": 0.25},
	{"x": 0.06, "y": -0.34, "color": 0xffffff, "phase": 0.5},
	{"x": 0.3, "y": -0.3, "color": 0x7fe08a, "phase": 0.75},
	{"x": -0.46, "y": 0.32, "color": 0xff5a4f, "phase": 0.5},
	{"x": 0.3, "y": 0.3, "color": 0xff5a4f, "phase": 0.0},
]
const PIP_W := 16.0
const PIP_H := 4.0
const PIP_GAP := 4.0

var _engine: PImage
var _lights: Array = []
var _pips: PGraphics
var _fires: Array = []
var _hull: Node2D
var _clock := 0.0
var _hp: int
var _max_hp: int
var _boost := 0.0


func _init(parent: Node, x: float, y: float, max_hp: int) -> void:
	position = Vector2(x, y)
	_max_hp = max_hp
	_hp = max_hp
	_engine = PImage.make(self, -FREIGHTER_W * 0.5, 0, Tex.GLOW)
	_engine.set_tint(0x7cc4ff)
	_engine.material = ParticleBurst.add_material()
	_engine.scale = Vector2(70 / 128.0, 34 / 128.0)
	_engine.set_alpha(0.6)
	if Assets.has_image(Assets.IMG.missions.freighter):
		var img := PImage.make(self, 0, 0, Assets.IMG.missions.freighter)
		img.scale = Vector2.ONE * (FREIGHTER_W / img.texture.get_width())
		_hull = img
	else:
		# Stand-in: a grey hull with a pointed bow and cargo bays.
		var g := PGraphics.new()
		g.fill_style(0x59606b, 1)
		g.fill_rect(-FREIGHTER_W / 2, -HULL_H / 2, FREIGHTER_W * 0.82, HULL_H)
		g.fill_triangle(FREIGHTER_W * 0.32, -HULL_H / 2, FREIGHTER_W / 2, 0, FREIGHTER_W * 0.32, HULL_H / 2)
		g.fill_style(0xb06a3a, 1)
		for i in 6:
			g.fill_rect(-FREIGHTER_W * 0.44 + i * 38, -HULL_H * 0.32, 30, HULL_H * 0.64)
		add_child(g)
		_hull = g
	for l in LIGHTS:
		var img := PImage.make(self, l.x * FREIGHTER_W, l.y * HULL_H * 1.6, Tex.GLOW)
		img.set_tint(l.color)
		img.material = ParticleBurst.add_material()
		img.scale = Vector2.ONE * (14 / 128.0)
		_lights.append(img)
	_pips = PGraphics.new()
	add_child(_pips)
	_draw_pips()
	if parent != null:
		parent.add_child(self)


func set_hp(hp: int) -> FreighterShip:
	var v := maxi(0, mini(_max_hp, hp))
	if v == _hp:
		return self
	var lost := v < _hp
	_hp = v
	_draw_pips()
	# One fire per lost hp, along the cargo deck; a repair puts the newest out.
	var want := _max_hp - v
	while _fires.size() < want:
		var fx := (-0.38 + 0.15 * _fires.size() + (randf() - 0.5) * 0.06) * FREIGHTER_W
		var fire := PImage.make(null, fx, (randf() - 0.5) * HULL_H * 0.5, Tex.GLOW)
		fire.set_tint(0xff7a2a)
		fire.material = ParticleBurst.add_material()
		fire.scale = Vector2.ONE * (26 / 128.0)
		fire.set_alpha(0.8)
		add_child(fire)
		move_child(fire, _pips.get_index())
		_fires.append(fire)
	while _fires.size() > want:
		(_fires.pop_back() as Node).queue_free()
	if _hull is PImage:
		var k := float(v) / _max_hp
		var c := Js.round(150 + 105 * k)
		(_hull as PImage).set_tint((255 << 16) | (c << 8) | c)
	if lost:
		rotation_degrees = -1.2
		PTween.add(self, {"angle": 0.0}, 260, "Back.easeOut")
	return self


## Departure: the engine flares and keeps burning bright.
func set_leaving() -> FreighterShip:
	_boost = 1.0
	return self


## Where a shot at the freighter lands near `x` (view coords).
func hit_point(x: float) -> Dictionary:
	var local := maxf(-FREIGHTER_W * 0.42, minf(FREIGHTER_W * 0.42, x - position.x))
	return {"x": position.x + local, "y": position.y + (randf() - 0.5) * HULL_H * 0.5}


func tick(dt_ms: float) -> void:
	_clock += dt_ms
	var t := _clock / 1000.0
	for i in LIGHTS.size():
		var on := fmod(t * 0.9 + LIGHTS[i].phase, 1.0) < 0.18
		_lights[i].set_alpha(1.0 if on else 0.18)
	var flare := 0.55 + 0.08 * sin(t * 13) + 0.45 * _boost
	_engine.set_alpha(minf(1.0, flare))
	_engine.scale = Vector2((70 + 110 * _boost) / 128.0, (34 + 20 * _boost) / 128.0)
	_engine.position.x = -FREIGHTER_W * 0.5 - 20 * _boost
	for i in _fires.size():
		var f: PImage = _fires[i]
		f.set_alpha(0.55 + 0.35 * sin(t * 17 + i * 2.1))
		f.scale = Vector2.ONE * ((22 + 8 * sin(t * 11 + i)) / 128.0)


func _draw_pips() -> void:
	var g := _pips
	g.clear()
	var total := _max_hp * PIP_W + (_max_hp - 1) * PIP_GAP
	var x0 := -total / 2
	var y0 := -HULL_H / 2 - 16
	g.fill_style(UiTheme.PLATE, 0.85)
	g.fill_rect(x0 - 3, y0 - 3, total + 6, PIP_H + 6)
	for i in _max_hp:
		var x := x0 + i * (PIP_W + PIP_GAP)
		var low := _hp <= 2
		if i < _hp:
			g.fill_style(UiTheme.DANGER if low else 0x7cc4ff, 1)
			g.fill_rect(x, y0, PIP_W, PIP_H)
		else:
			g.line_style(UiTheme.LINE_WIDTH, 0x7cc4ff, 0.5)
			g.stroke_rect(x + 0.5, y0 + 0.5, PIP_W - 1, PIP_H - 1)
