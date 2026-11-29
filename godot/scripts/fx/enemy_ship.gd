class_name EnemyShip
extends Node2D
## Port of src/fx/EnemyShip.ts: hostile ship: image sprite (nose down) with a faint engine glow,
## scaled by depth, and its problem on a compact dark tag beside it, joined by a hairline. The node
## origin is the ship centre. The tag keeps its size (numerals SIZES.problem) while the ship grows;
## the scene picks the tag side (set_tag_side) with BattleLayout.layout_tags().
## EnemyShip.new(parent, x, y, problem, texture, size, opts). `texture` is a key or an EnemyLook
## {texture, tint} (Assets.enemy_look_for). opts (TS EnemyShipOptions): tint (hull tint, null = none),
## glow (engine glow and shield-flash colour, default DANGER), hp, max_hp (pips under the tag),
## tag_color (tag frame while not critical, default PRIMARY), spin (hull radians per second: mines),
## core_glow (the glow sits on the centre and blinks: a mine's core).
## Threat level: 0 far, 1 approaching, 2 about to hit.

const TAG_PAD_X := 9.0
const TAG_PAD_Y := 3.0
## The aiming line shows in the last quarter of the charge.
const AIM_FROM_CHARGE := 0.75
## Nose of the hull below the centre, as a fraction of the ship size (the nose points down).
const NOSE := 0.42
## hp pips under the tag (multi-hp enemies).
const PIP_W := 7.0
const PIP_H := 3.0
const PIP_GAP := 3.0
const PIP_DY := 4.0

## Visible hull width as a fraction of the 256 px frame (measured from the alpha of each image).
const HULL_WIDTH := {
	"ship_enemy_a": 0.62,
	"ship_enemy_b": 0.56,
	"ship_enemy_c": 0.41,
}

var tag_width: float
var tag_height: float

var _hull: PImage
var _engine: PImage
var _nose_glow: PImage
var _aim: PGraphics
var _charge = null
var _hairline: PGraphics
var _plate: PGraphics
var _text: PText
var _pips: PGraphics
var _hull_frac: float
var _size := 0.0
var _side := ""
var _threat := -1
var _glow_phase := randf() * PI * 2.0
var _glow_color: int
var _tag_color: int
var _spin: float
var _core_glow: bool
var _hp: int
var _max_hp: int


func _init(parent: Node, x: float, y: float, problem: String, texture: Variant, size: float, opts: Dictionary = {}) -> void:
	position = Vector2(x, y)
	var look: Dictionary = texture if texture is Dictionary else {"texture": str(texture), "tint": null}
	var key: String = look.texture if Assets.has_image(look.texture) else Tex.ENEMY
	_hull_frac = HULL_WIDTH.get(key, 0.9)
	_glow_color = opts.get("glow", UiTheme.DANGER)
	_tag_color = opts.get("tag_color", UiTheme.PRIMARY)
	_spin = float(opts.get("spin", 0.0))
	_core_glow = opts.get("core_glow", false) == true
	_max_hp = maxi(1, int(opts.get("max_hp", 1)))
	_hp = mini(_max_hp, maxi(0, int(opts.get("hp", _max_hp))))

	_aim = PGraphics.new()
	_aim.visible = false
	_engine = PImage.make(null, 0, 0, Tex.GLOW)
	_engine.set_tint(_glow_color)
	_engine.material = ParticleBurst.add_material()
	_hull = PImage.make(null, 0, 0, key)
	var tint = opts.tint if opts.get("tint") != null else look.get("tint")
	if tint != null:
		_hull.set_tint(int(tint))
	_nose_glow = PImage.make(null, 0, 0, Tex.GLOW)
	_nose_glow.set_tint(UiTheme.DANGER)
	_nose_glow.material = ParticleBurst.add_material()
	_nose_glow.visible = false

	_text = PText.new(problem, TextStyles.numeral({"font_size": UiTheme.SIZES.problem, "color": UiTheme.css(UiTheme.TEXT)}))
	_text.set_origin(0.5)
	tag_width = ceilf(_text.width) + TAG_PAD_X * 2
	tag_height = ceilf(_text.height) + TAG_PAD_Y * 2
	_hairline = PGraphics.new()
	_plate = PGraphics.new()
	_pips = PGraphics.new()

	# A mine's core lights blink over the hull (additive), not behind it.
	var order: Array = [_aim, _hull, _engine] if _core_glow else [_aim, _engine, _hull]
	for c in order + [_nose_glow, _hairline, _plate, _text, _pips]:
		add_child(c)
	set_ship_size(size)
	set_tag_side("right")
	set_threat(0)
	if parent != null:
		parent.add_child(self)


## Half the visible hull width at the current size.
var ship_half_width: float:
	get:
		return (_size * _hull_frac) / 2.0

var ship_half_height: float:
	get:
		return _size / 2.0

var ship_size: float:
	get:
		return _size


## Ship length in px (the 256 px frame scaled to it).
func set_ship_size(size: float) -> EnemyShip:
	if absf(size - _size) < 0.25:
		return self
	_size = size
	_hull.scale = Vector2.ONE * (size / _hull.texture.get_width())
	# Engines are at the top of the hull (the nose points down); a mine glows from its core.
	if _core_glow:
		_engine.position = Vector2.ZERO
		_engine.scale = Vector2.ONE * ((size * 1.1) / 128.0)
	else:
		_engine.position = Vector2(0, -size * 0.42)
		_engine.scale = Vector2((size * 0.9) / 128.0, (size * 0.55) / 128.0)
	if _side != "":
		_layout_tag(_side, true)
	return self


func set_tag_side(side: String) -> EnemyShip:
	if side == _side:
		return self
	_layout_tag(side, false)
	return self


func set_threat(level: int) -> EnemyShip:
	if level == _threat:
		return self
	_threat = level
	_draw_tag()
	return self


## Nose of the hull in view coordinates (where an armed ship's shot leaves).
var nose: Dictionary:
	get:
		return {"x": position.x, "y": position.y + _size * NOSE}


## Armed ship: `charge` 0..1 (null = unarmed). A red glow at the nose grows with the charge; in the
## last quarter a hairline red aiming line runs to `target` (the cockpit, view coords).
func set_charge(charge: Variant, target: Variant) -> EnemyShip:
	_charge = charge
	if charge == null:
		_nose_glow.visible = false
		_aim.visible = false
		return self
	var c := minf(1.0, maxf(0.0, charge))
	var flicker := 0.85 + 0.15 * sin(_glow_phase * 3.1)
	# Charging starts high on the screen where ships are small: the glow has a visible floor from
	# the first moment and grows over the whole charge.
	_nose_glow.visible = true
	_nose_glow.position = Vector2(0, _size * NOSE)
	_nose_glow.scale = Vector2.ONE * ((_size * (0.6 + 1.0 * c)) / 128.0)
	_nose_glow.set_alpha((0.5 + 0.45 * c) * flicker)
	var g := _aim
	if c < AIM_FROM_CHARGE:
		g.visible = false
		return self
	var k := (c - AIM_FROM_CHARGE) / (1.0 - AIM_FROM_CHARGE)
	g.clear()
	g.visible = true
	g.line_style(UiTheme.LINE_WIDTH, UiTheme.DANGER, (0.25 + 0.55 * k) * flicker)
	g.line_between(0, _size * NOSE, target.x - position.x, target.y - position.y)
	return self


## hp left (multi-hp enemies show it as pips under the tag).
func set_hp(hp: int) -> EnemyShip:
	var v := mini(_max_hp, maxi(0, hp))
	if v == _hp:
		return self
	_hp = v
	_draw_tag()
	return self


## Armour hit: a ring in the glow colour flashes round the hull.
func shield_flash() -> EnemyShip:
	var r := maxf(ship_half_width, _size * 0.42) + 6
	var glow := PImage.make(null, 0, 0, Tex.GLOW)
	glow.set_tint(_glow_color)
	glow.material = ParticleBurst.add_material()
	glow.scale = Vector2.ONE * ((r * 2.4) / 128.0)
	glow.set_alpha(0.75)
	var ring := PGraphics.new()
	ring.line_style(2, _glow_color, 1)
	ring.stroke_circle(0, 0, r)
	ring.line_style(1, UiTheme.WHITE, 0.7)
	ring.stroke_circle(0, 0, r - 3)
	var at := _nose_glow.get_index() + 1
	add_child(glow)
	move_child(glow, at)
	add_child(ring)
	move_child(ring, at + 1)
	PTween.add(glow, {"alpha": 0.0}, 380, "Quad.easeOut", {"on_complete": glow.queue_free})
	PTween.add(ring, {"scale": 1.18, "alpha": 0.0}, 420, "Cubic.easeOut", {"on_complete": ring.queue_free})
	return self


## Hides the problem tag (a rescued pod being pulled in).
func hide_tag() -> EnemyShip:
	for part in [_hairline, _plate, _text, _pips]:
		part.visible = false
	return self


## Swaps the tag to the next problem with a quick vertical flip.
func swap_problem(problem: String) -> EnemyShip:
	PTween.kill_tweens_of(_text)
	PTween.add(_text, {"scale_y": 0.0}, 90, "Quad.easeIn", {"on_complete": _swap_text.bind(problem)})
	return self


func _swap_text(problem: String) -> void:
	if is_queued_for_deletion():
		return
	_text.set_text(problem)
	tag_width = ceilf(_text.width) + TAG_PAD_X * 2
	if _side != "":
		_layout_tag(_side, true)
	PTween.add(_text, {"scale_y": 1.0}, 120, "Quad.easeOut")


## Engine glow shimmer; call every frame.
func tick(dt_ms: float) -> void:
	_glow_phase += dt_ms * 0.012
	if _spin != 0:
		_hull.rotation += (_spin * dt_ms) / 1000.0
	if _core_glow:
		# A mine's core blinks red, faster as it closes in (threat).
		var rate := 3.2 if _threat == 2 else (1.8 if _threat == 1 else 1.0)
		_engine.set_alpha(0.7 if sin(_glow_phase * rate) > 0.2 else 0.1)
	else:
		_engine.set_alpha(0.32 + 0.1 * sin(_glow_phase) + 0.05 * sin(_glow_phase * 2.7))
	if _charge != null:
		# A hot white core flickers in once the shot is close.
		var c: float = _charge
		_nose_glow.set_tint(0xffb0a0 if c > 0.85 and sin(_glow_phase * 7) > 0 else UiTheme.DANGER)


## Arrival: fades in while the hull drops into place.
func play_entry(duration_ms: float = 500.0) -> EnemyShip:
	modulate.a = 0
	PTween.add(self, {"alpha": 1.0}, duration_ms, "Quad.easeOut")
	for part in [_hull, _engine]:
		var y: float = part.position.y
		part.position.y = y - 18
		PTween.add(part, {"y": y}, duration_ms, "Cubic.easeOut")
	return self


func destroy() -> void:
	queue_free()


func _layout_tag(side: String, force: bool) -> void:
	if not force and side == _side:
		return
	_side = side
	var dir := 1.0 if side == "right" else -1.0
	var near := dir * (ship_half_width + BattleLayout.TAG_GAP)
	_text.position = Vector2(near + dir * (tag_width / 2.0), 0)
	_draw_tag()


func _draw_tag() -> void:
	if _side == "":
		return
	var dir := 1.0 if _side == "right" else -1.0
	var w := tag_width
	var h := tag_height
	var near := dir * (ship_half_width + BattleLayout.TAG_GAP)
	var left := near if dir > 0 else near - w
	var critical := _threat == 2
	var frame := UiTheme.DANGER if critical else _tag_color

	var p := _plate
	p.clear()
	# Opaque enough to stay legible over the bright planet.
	p.fill_style(UiTheme.PLATE, 0.9)
	p.fill_rect(left, -h / 2, w, h)
	p.line_style(UiTheme.LINE_WIDTH, frame, 0.75 if _threat == 0 else 1.0)
	p.stroke_rect(left + 0.5, -h / 2 + 0.5, w - 1, h - 1)
	if _threat >= 1:
		# Short bar on the outer edge: a shape cue that does not depend on colour.
		p.fill_style(frame, 1)
		p.fill_rect(left + w - 3 if dir > 0 else left, -h / 2, 3, h)

	var g := _hairline
	g.clear()
	var from := dir * (ship_half_width + 2)
	g.line_style(UiTheme.LINE_WIDTH, frame, 0.7)
	g.line_between(from, 0.5, near, 0.5)
	if critical:
		# Downward chevron on the hairline: about to hit.
		var mx := (from + near) / 2.0
		g.fill_style(frame, 1)
		g.fill_triangle(mx - 4, -3, mx + 4, -3, mx, 3)

	var pg := _pips
	pg.clear()
	if _max_hp <= 1:
		return
	# hp pips centred under the tag: filled = hp left, outlined = armour already broken.
	var total := _max_hp * PIP_W + (_max_hp - 1) * PIP_GAP
	var x0 := left + (w - total) / 2.0
	var y0 := h / 2.0 + PIP_DY
	pg.fill_style(UiTheme.PLATE, 0.85)
	pg.fill_rect(x0 - 2, y0 - 2, total + 4, PIP_H + 4)
	for i in _max_hp:
		var x := x0 + i * (PIP_W + PIP_GAP)
		if i < _hp:
			pg.fill_style(_glow_color, 1)
			pg.fill_rect(x, y0, PIP_W, PIP_H)
		else:
			pg.line_style(1, _glow_color, 0.6)
			pg.stroke_rect(x + 0.5, y0 + 0.5, PIP_W - 1, PIP_H - 1)
