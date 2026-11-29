class_name BossShip
extends Node2D
## Port of src/fx/BossShip.ts: the boss: its own wide art, or (until that exists) a composite of three
## tinted carrier hulls. Engine glows in the boss colour and a slow hover bob; shield generators as
## glowing nodes on the hull with problem tags and a translucent dome over the ship while they live;
## the core glow and its tag after the shields drop; the barrage charge at the nose with aim lines;
## an enrage pulse. BossShip.new(parent, look (Assets.boss_look_for), color). Node origin = boss centre.

## Screen centre of the boss.
const BOSS_SCREEN_X := 640.0
const BOSS_SCREEN_Y := 130.0
## Width of a boss drawn from its own (wide) art.
const OWN_WIDTH := 560.0
const OWN_HEIGHT := 340.0
## Gap between the top of the screen and the top of the boss art.
const TOP_MARGIN := 6.0
## Composite fallback: centre hull and two flank hulls (frame px), squashed as if seen at an angle.
const CENTRE_FRAME := 300.0
const FLANK_FRAME := 220.0
const FLANK_X := 165.0
const FLANK_Y := -20.0
const FLANK_TILT := 0.14
const SQUASH := 0.8
## Where the tags of the generators and the core sit (relative y).
const TAG_Y := 84.0
## Barrage nose (relative).
const NOSE := Vector2(0, 118)
const CORE_Y := 22.0
## The aim lines show in the last part of the charge.
const AIM_FROM := 0.55


## Problem tag of a boss target: dark plate, problem numerals, hp pips under it. Origin = tag centre.
class TargetTag extends Node2D:
	const PIP_W := 7.0
	const PIP_H := 3.0
	const PIP_GAP := 3.0
	var _plate: PGraphics
	var _text: PText
	var _color: int
	var _hp: int
	var _max_hp: int

	func _init(x: float, y: float, problem: String, hp: int, max_hp: int, color: int) -> void:
		position = Vector2(x, y)
		_color = color
		_hp = hp
		_max_hp = max_hp
		_plate = PGraphics.new()
		_text = PText.new(problem, TextStyles.numeral({"font_size": UiTheme.SIZES.problem, "color": UiTheme.css(UiTheme.TEXT)}))
		_text.set_origin(0.5)
		add_child(_plate)
		add_child(_text)
		_draw_tag()

	func set_hp(hp: int) -> TargetTag:
		_hp = hp
		_draw_tag()
		return self

	func swap_problem(problem: String) -> TargetTag:
		PTween.kill_tweens_of(_text)
		PTween.add(_text, {"scale_y": 0.0}, 90, "Quad.easeIn", {"on_complete": _swap.bind(problem)})
		return self

	func _swap(problem: String) -> void:
		if is_queued_for_deletion():
			return
		_text.set_text(problem)
		_draw_tag()
		PTween.add(_text, {"scale_y": 1.0}, 120, "Quad.easeOut")

	func _draw_tag() -> void:
		var w := ceilf(_text.width) + 18
		var h := ceilf(_text.height) + 6
		var p := _plate
		p.clear()
		p.fill_style(UiTheme.PLATE, 0.9)
		p.fill_rect(-w / 2, -h / 2, w, h)
		p.line_style(UiTheme.LINE_WIDTH, UiTheme.PRIMARY, 0.85)
		p.stroke_rect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1)
		if _max_hp <= 1:
			return
		var total := _max_hp * PIP_W + (_max_hp - 1) * PIP_GAP
		var x0 := -total / 2
		var y0 := h / 2 + 4
		p.fill_style(UiTheme.PLATE, 0.85)
		p.fill_rect(x0 - 2, y0 - 2, total + 4, PIP_H + 4)
		for i in _max_hp:
			var x := x0 + i * (PIP_W + PIP_GAP)
			if i < _hp:
				p.fill_style(_color, 1)
				p.fill_rect(x, y0, PIP_W, PIP_H)
			else:
				p.line_style(1, _color, 0.6)
				p.stroke_rect(x + 0.5, y0 + 0.5, PIP_W - 1, PIP_H - 1)


## Shield dome alpha (tweened like the TS `domeAlpha`).
var dome_alpha := 0.0

var _color: int
var _base_tint = null
var _hull_parts: Array = []
var _engines: Array = []
var _hull_box: Node2D
var _dome: PGraphics
var _scars: PGraphics
var _links: PGraphics
var _nose_glow: PImage
var _aim: PGraphics
var _gens: Array = []
var _core_glow: PImage = null
var _core_tag: TargetTag = null
var _clock := randf() * 1000.0
var _bob_y := 0.0
var _enraged := false
var _charge = null
var _cockpit := Vector2.ZERO
var _dying := false


func _init(parent: Node, look: Dictionary, color: int) -> void:
	position = Vector2(BOSS_SCREEN_X, BOSS_SCREEN_Y)
	_color = color
	_base_tint = look.get("tint")
	_hull_box = Node2D.new()
	if look.get("own", false) and Assets.has_image(look.texture):
		_engine_at(-90, -100, 120)
		_engine_at(90, -100, 120)
		_engine_at(0, -115, 150)
		var hull := PImage.make(null, 0, 0, look.texture)
		var tw: float = hull.texture.get_width()
		var th: float = hull.texture.get_height()
		# Fit the art in OWN_WIDTH x OWN_HEIGHT and keep its top edge on screen.
		var k := minf(OWN_WIDTH / tw, OWN_HEIGHT / th)
		hull.scale = Vector2(k, k)
		hull.position.y = maxf(0.0, th * k / 2 - BOSS_SCREEN_Y + TOP_MARGIN)
		_hull_parts.append(hull)
	else:
		var key: String = look.texture if Assets.has_image(look.texture) else Tex.ENEMY
		_engine_at(-FLANK_X, FLANK_Y - 80, 110)
		_engine_at(FLANK_X, FLANK_Y - 80, 110)
		_engine_at(-45, -112, 120)
		_engine_at(45, -112, 120)
		# A spine across the three hulls (the same hull art lying sideways, flattened) makes them one ship.
		var spine := PImage.make(null, 0, -42, key)
		spine.rotation = PI / 2
		spine.scale = Vector2(0.34 * (256.0 / spine.texture.get_width()), 1.62 * (256.0 / spine.texture.get_height()))
		_hull_parts.append(spine)
		for side in [-1, 1]:
			var flank := PImage.make(null, side * FLANK_X, FLANK_Y, key)
			var kf := FLANK_FRAME / flank.texture.get_width()
			flank.scale = Vector2(kf, kf * SQUASH)
			flank.rotation = -side * FLANK_TILT
			_hull_parts.append(flank)
		var centre := PImage.make(null, 0, 0, key)
		var kc := CENTRE_FRAME / centre.texture.get_width()
		centre.scale = Vector2(kc, kc * SQUASH)
		_hull_parts.append(centre)
	_tint_hull(_base_tint)
	_scars = PGraphics.new()
	_dome = PGraphics.new()
	_dome.material = ParticleBurst.add_material()
	_links = PGraphics.new()
	_nose_glow = PImage.make(null, NOSE.x, NOSE.y, Tex.GLOW)
	_nose_glow.set_tint(UiTheme.DANGER)
	_nose_glow.material = ParticleBurst.add_material()
	_nose_glow.visible = false
	_aim = PGraphics.new()
	_aim.visible = false
	for n in _engines + _hull_parts + [_scars]:
		_hull_box.add_child(n)
	for n in [_aim, _hull_box, _dome, _links, _nose_glow]:
		add_child(n)
	if parent != null:
		parent.add_child(self)


func _engine_at(x: float, y: float, w: float) -> void:
	var e := PImage.make(null, x, y, Tex.GLOW)
	e.set_tint(_color)
	e.material = ParticleBurst.add_material()
	e.scale = Vector2(w / 128.0, (w * 0.7) / 128.0)
	e.set_alpha(0.5)
	_engines.append(e)


## A flat copy of the hull (no engines, glows or tags) tinted `tint`, additive, at the boss position
## and scale, added to `parent` at z `z`; the caller owns it (arrival motion trail and white-hot flash).
func silhouette(parent: Node, tint: int, z: int) -> Node2D:
	var c := Node2D.new()
	c.position = position + Vector2(0, _bob_y)
	c.scale = scale
	c.z_index = z
	for h in _hull_parts:
		var img := PImage.make(c, h.position.x, h.position.y, h.texture_key)
		img.scale = h.scale
		img.rotation = h.rotation
		img.set_tint(tint)
		img.material = ParticleBurst.add_material()
	parent.add_child(c)
	return c


## Generators at sim x (screen x = sim x), with their problems; the dome rises.
## items: [{x, problem, hp, max_hp}].
func set_generators(items: Array) -> BossShip:
	for g in _gens:
		g.halo.queue_free()
		g.node.queue_free()
		if g.tag != null:
			g.tag.queue_free()
	_gens = []
	for it in items:
		var x: float = float(it.x) - BOSS_SCREEN_X
		var y := 14 - absf(x) * 0.12
		var halo := PImage.make(_hull_box, x, y, Tex.GLOW)
		halo.set_tint(_color)
		halo.material = ParticleBurst.add_material()
		halo.scale = Vector2.ONE * (56 / 128.0)
		halo.set_alpha(0.7)
		var node := PImage.make(_hull_box, x, y, Tex.GLOW)
		node.set_tint(UiTheme.WHITE)
		node.material = ParticleBurst.add_material()
		node.scale = Vector2.ONE * (16 / 128.0)
		var tag := TargetTag.new(x, TAG_Y, it.problem, it.hp, it.max_hp, _color)
		add_child(tag)
		tag.modulate.a = 0
		PTween.add(tag, {"alpha": 1.0}, 300)
		_gens.append({"x": x, "y": y, "halo": halo, "node": node, "tag": tag, "alive": true})
	dome_alpha = 0
	PTween.add(self, {"dome_alpha": 1.0}, 600, "Quad.easeOut")
	return self


## Screen point of generator `i` (for beams and flashes).
func generator_point(i: int) -> Dictionary:
	if i < 0 or i >= _gens.size():
		return {"x": position.x, "y": position.y}
	var g: Dictionary = _gens[i]
	return {"x": position.x + g.x, "y": position.y + _bob_y + g.y}


func core_point() -> Dictionary:
	return {"x": position.x, "y": position.y + _bob_y + CORE_Y}


var nose_point: Dictionary:
	get:
		return {"x": position.x + NOSE.x, "y": position.y + _bob_y + NOSE.y}


## A problem of generator `i` was solved: ring flash, pips, tag flips to the next problem.
func generator_hit(i: int, problem: String, hp: int) -> void:
	if i < 0 or i >= _gens.size():
		return
	var g: Dictionary = _gens[i]
	if g.tag != null:
		g.tag.set_hp(hp).swap_problem(problem)
	_flash_ring(g.x, g.y, 30)
	_dome_flicker()


## Generator `i` destroyed: its glow dies and leaves a dark scar; the tag goes.
func generator_down(i: int) -> void:
	if i < 0 or i >= _gens.size():
		return
	var g: Dictionary = _gens[i]
	if not g.alive:
		return
	g.alive = false
	for n in [g.halo, g.node]:
		PTween.add(n, {"alpha": 0.0}, 250, "Linear", {"on_complete": n.queue_free})
	if g.tag != null:
		var tag: Node2D = g.tag
		g.tag = null
		PTween.add(tag, {"alpha": 0.0}, 200, "Linear", {"on_complete": tag.queue_free})
	var s := _scars
	s.fill_style(0x050505, 0.85)
	s.fill_circle(g.x, g.y, 11)
	s.fill_style(0x1a0d08, 0.6)
	s.fill_circle(g.x + 4, g.y + 3, 15)
	s.line_style(1, 0xff7a3a, 0.5)
	s.stroke_circle(g.x, g.y, 6)
	_dome_flicker()


## The shield dome collapses (last generator down).
func drop_shield() -> void:
	PTween.add(self, {"dome_alpha": 0.0}, 450, "Quad.easeIn")
	_flash_ring(0, -5, 260)


## The core opens: a pulsing glow at the centre with its tag.
func show_core(problem: String, hp: int, max_hp: int) -> void:
	_core_glow = PImage.make(_hull_box, 0, CORE_Y, Tex.GLOW)
	_core_glow.set_tint(_color)
	_core_glow.material = ParticleBurst.add_material()
	_core_glow.scale = Vector2.ONE * 0.2
	_core_glow.set_alpha(0)
	PTween.add(_core_glow, {"alpha": 0.95, "scale": 0.9}, 500, "Back.easeOut")
	_core_tag = TargetTag.new(0, TAG_Y, problem, hp, max_hp, _color)
	_core_tag.modulate.a = 0
	add_child(_core_tag)
	PTween.add(_core_tag, {"alpha": 1.0}, 300)


func core_hit(problem: Variant, hp: int) -> void:
	if _core_tag != null:
		_core_tag.set_hp(hp)
		if problem != null:
			_core_tag.swap_problem(problem)
	_flash_ring(0, CORE_Y, 46)
	if _core_glow != null:
		PTween.add(_core_glow, {"scale": 1.25}, 90, "Linear", {"yoyo": true})


## Barrage charge 0..1 (null = not charging); `cockpit` in screen coordinates.
func set_charge(charge: Variant, cockpit: Variant) -> BossShip:
	_charge = charge
	_cockpit = Vector2(cockpit.x, cockpit.y)
	return self


func set_enraged(on: bool) -> BossShip:
	_enraged = on
	if not on:
		_tint_hull(_base_tint)
	return self


## Death: hides tags and glows (the scene plays the explosions).
func start_death() -> void:
	_dying = true
	_charge = null
	if _core_tag != null:
		_core_tag.queue_free()
	_core_tag = null
	for g in _gens:
		if g.tag != null:
			g.tag.queue_free()
			g.tag = null
	dome_alpha = 0


## Random point on the hull, screen coordinates (for the death explosions).
func random_hull_point() -> Dictionary:
	return {"x": position.x + (randf() - 0.5) * 420, "y": position.y + _bob_y + (randf() - 0.5) * 170}


## Death: a fire that stays burning at screen point `p`, and the hull darkens by `k` (0..1).
func burn(p: Dictionary, k: float) -> void:
	var fire := PImage.make(_hull_box, p.x - position.x, p.y - position.y - _bob_y, Tex.GLOW)
	fire.set_tint(0xff7a2a)
	fire.material = ParticleBurst.add_material()
	fire.scale = Vector2.ONE * 0.5
	fire.set_alpha(0.9)
	PTween.add(fire, {"scale": 0.75, "alpha": 0.55}, 110 + randf() * 80, "Linear", {"yoyo": true, "repeat": -1})
	_tint_hull(_lerp_color(_base_tint if _base_tint != null else UiTheme.WHITE, 0x2a1810, minf(1.0, k) * 0.75))


func tick(dt_ms: float) -> void:
	_clock += dt_ms
	var t := _clock
	var fast := 2.6 if _enraged else 1.0
	_bob_y = sin((t / 1500.0) * fast) * (7.0 if _enraged else 5.0)
	_hull_box.position.y = _bob_y
	for g in _gens:
		if is_instance_valid(g.halo):
			g.halo.position.y = g.y
		if is_instance_valid(g.node) and g.alive:
			g.node.set_alpha(0.75 + 0.25 * sin(t / 140.0 + g.x))
	for i in _engines.size():
		_engines[i].set_alpha(0.42 + 0.12 * sin(t / 90.0 + i * 1.7))
	if _core_glow != null and not _dying:
		_core_glow.set_alpha(0.7 + 0.3 * sin(t / 160.0))
	if _enraged and not _dying:
		var k := 0.5 + 0.5 * sin(t / 130.0)
		_tint_hull(_lerp_color(_base_tint if _base_tint != null else UiTheme.WHITE, 0xff3a2a, 0.25 + 0.45 * k))
	_draw_dome(t)
	_draw_charge(t)


func _draw_dome(t: float) -> void:
	var d := _dome
	d.clear()
	if dome_alpha <= 0.01:
		return
	var a := dome_alpha * (0.85 + 0.15 * sin(t / 300.0))
	var cy := -6 + _bob_y
	d.fill_style(_color, 0.07 * a)
	d.fill_ellipse(0, cy, 600, 300)
	d.line_style(1.5, _color, 0.55 * a)
	d.stroke_ellipse(0, cy, 600, 300)
	d.line_style(1, _color, 0.22 * a)
	d.stroke_ellipse(0, cy, 560, 262)
	# A shimmer band sweeping across the dome.
	var sx := fmod(t / 6.0, 700.0) - 350
	d.line_style(2, UiTheme.WHITE, 0.12 * a)
	d.line_between(sx - 30, cy - 120, sx + 30, cy + 120)


func _draw_charge(t: float) -> void:
	var l := _links
	l.clear()
	# Hairlines from each live generator to its tag.
	for g in _gens:
		if not g.alive or g.tag == null:
			continue
		l.line_style(UiTheme.LINE_WIDTH, UiTheme.PRIMARY, 0.55)
		l.line_between(g.x, g.y + _bob_y + 8, g.x, TAG_Y - 16)
	if _core_tag != null:
		l.line_style(UiTheme.LINE_WIDTH, UiTheme.PRIMARY, 0.55)
		l.line_between(0, CORE_Y + _bob_y + 14, 0, TAG_Y - 16)
	if _charge == null:
		_nose_glow.visible = false
		_aim.visible = false
		return
	var c: float = _charge
	var flicker := 0.85 + 0.15 * sin(t / 25.0)
	_nose_glow.visible = true
	_nose_glow.position = Vector2(NOSE.x, NOSE.y + _bob_y)
	_nose_glow.scale = Vector2.ONE * ((40 + 150 * c) / 128.0)
	_nose_glow.set_alpha((0.45 + 0.5 * c) * flicker)
	_nose_glow.set_tint(0xffd0c0 if c > 0.85 and sin(t / 30.0) > 0 else UiTheme.DANGER)
	var g := _aim
	if c < AIM_FROM:
		g.visible = false
		return
	var k := (c - AIM_FROM) / (1 - AIM_FROM)
	g.clear()
	g.visible = true
	var tx := _cockpit.x - position.x
	var ty := _cockpit.y - position.y
	g.line_style(1 + k, UiTheme.DANGER, (0.25 + 0.6 * k) * flicker)
	for dx in [-70, 0, 70]:
		g.line_between(NOSE.x, NOSE.y + _bob_y, tx + dx * (1 - k), ty)


func _flash_ring(x: float, y: float, r: float) -> void:
	var glow := PImage.make(self, x, y + _bob_y, Tex.GLOW)
	glow.set_tint(_color)
	glow.material = ParticleBurst.add_material()
	glow.scale = Vector2.ONE * ((r * 2.4) / 128.0)
	glow.set_alpha(0.8)
	var ring := PGraphics.new()
	ring.line_style(2, _color, 1)
	ring.stroke_circle(0, 0, r)
	ring.line_style(1, UiTheme.WHITE, 0.7)
	ring.stroke_circle(0, 0, r - 3)
	ring.position = Vector2(x, y + _bob_y)
	add_child(ring)
	PTween.add(glow, {"alpha": 0.0}, 380, "Quad.easeOut", {"on_complete": glow.queue_free})
	PTween.add(ring, {"scale": 1.2, "alpha": 0.0}, 420, "Cubic.easeOut", {"on_complete": ring.queue_free})


func _dome_flicker() -> void:
	if dome_alpha <= 0.01:
		return
	dome_alpha = 1.8
	PTween.add(self, {"dome_alpha": 1.0}, 260, "Quad.easeOut")


func _tint_hull(tint: Variant) -> void:
	for h in _hull_parts:
		if tint == null:
			h.clear_tint()
		else:
			h.set_tint(int(tint))


static func _lerp_color(a: int, b: int, k: float) -> int:
	var out := 0
	for sh in [16, 8, 0]:
		var ca: int = (a >> sh) & 0xff
		var cb: int = (b >> sh) & 0xff
		out |= Js.round(ca + (cb - ca) * k) << sh
	return out
