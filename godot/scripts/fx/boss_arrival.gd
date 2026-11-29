class_name BossArrival
extends Node2D
## Port of src/fx/BossArrival.ts (v14 warlord arrival, rift jump): a flickering point grows into a
## swirling anomaly (layered additive spiral arms in the faction colour with white cores, a faint
## accretion swirl, counter-rotating dashed rings, an event-horizon rim around a deepening dark core,
## crackling lightning, stars and debris pulled in and stretched), space bends (Phaser camera barrel FX:
## here a full-screen BackBufferCopy + CanvasItem shader in its own CanvasLayer), the shake ramps and
## the red edge pulses faster. At the emerge: white flash, shockwaves, speed lines, heavy shake, and the
## boss scales out of the rift with an overshoot and a motion trail while the rift implodes into it.
##
## BossArrival.new(parent, x, y, boss, opts) with opts {color, final, strikes (Array of seconds: the
## strike times Sfx.rift_open returned, so the lightning hits with the baked crackles), lead_sec,
## camera (CameraFx), on_emerge_lead, on_emerge, on_done (Callables)}. Drives itself (_process, so it
## stops with its scene); frees itself when done. emerge_sec = arrival_emerge_sec(final).
## Deviation from the TS: the strike times come from the sound (TS passes them to the sound).

## Every tunable of the sequence (TS ARRIVAL). Times in seconds from the start of the boss wave;
## "after" times count from the emerge.
const ARRIVAL := {
	"grow_from_sec": 0.5,
	"emerge_sec": 7.5,
	"emerge_sec_final": 9.2,
	"banner_after_sec": 0.8,
	"end_after_sec": 3.5,
	"radius": 300.0,
	"radius_final": 360.0,
	"squash": 0.58,
	"arms": 5,
	"particles": 120,
	"flash_ms": 120.0,
	"emerge_ms": 700.0,
	"emerge_from": 0.15,
	"overshoot": 1.9,
	"collapse_ms": 600.0,
	"trail_every_ms": 40.0,
	"trail_count": 11,
	"shake_max": 0.005,
	"shake_emerge": 0.02,
	"barrel_max": 0.11,
}

const ARM_TEX := "rift_arm"
const SWIRL_TEX := "rift_swirl"
const HOLE_TEX := "rift_hole"
const STREAK_TEX := "rift_streak"
## Radius of the spiral in the arm/swirl textures (512 px, centre 256).
const ARM_R := 250.0
const TAU_F := PI * 2.0

## Phaser's Barrel FX (amount 1 = none) on what is already on screen.
const BARREL_SHADER := """
shader_type canvas_item;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float amount = 1.0;
void fragment() {
	vec2 uv = SCREEN_UV;
	vec2 xy = 2.0 * uv - 1.0;
	if (length(xy) < 1.0) {
		float theta = atan(xy.y, xy.x);
		float radius = pow(length(xy), amount);
		uv = 0.5 * (vec2(radius * cos(theta), radius * sin(theta)) + 1.0);
	}
	COLOR = textureLod(screen_tex, uv, 0.0);
}
"""

var emerge_sec: float
## Big lightning strikes, seconds from the start (the rift sound crackles at the same times).
var strikes: Array
## Rift size multiplier while it collapses into the ship (1 -> 0); tweened.
var collapse := 1.0

var _boss: BossShip
var _opts: Dictionary
var _color: int
var _hot: int
var _r: float
var _camera: CameraFx
var _disc: Node2D
var _halo: PImage
var _swirl: PImage
var _big_arms: Array = []
var _outer_arms: Array = []
var _inner_arms: Array = []
var _hole: PImage
var _rings: PGraphics
var _bolts: PGraphics
var _strike_glows: Array = []
var _point: PImage
var _parts: Array = []
var _edge: PImage
var _barrel_layer: CanvasLayer = null
var _barrel_mat: ShaderMaterial = null
var _bolt_list: Array = []
var _clock := 0.0
var _rot := 0.0
var _ring_rot := 0.0
var _pulse_phase := 0.0
var _barrel_phase := 0.0
var _shake_acc := 0.0
var _next_bolt := 0.0
var _strike_idx := 0
var _strike_kick := 0.0
var _lead_fired := false
var _phase := "rift"


## Emerge time of a warlord's arrival (s).
static func arrival_emerge_sec(final: bool) -> float:
	return ARRIVAL.emerge_sec_final if final else ARRIVAL.emerge_sec


static func _rnd(a: float, b: float) -> float:
	return a + randf() * (b - a)


func _init(parent: Node, x: float, y: float, boss: BossShip, opts: Dictionary) -> void:
	position = Vector2(x, y)
	_boss = boss
	_opts = opts
	_color = opts.color
	_hot = BossShip._lerp_color(_color, UiTheme.WHITE, 0.7)
	var final: bool = opts.get("final", false)
	_r = ARRIVAL.radius_final if final else ARRIVAL.radius
	emerge_sec = arrival_emerge_sec(final)
	strikes = opts.get("strikes", Sfx.rift_strikes(emerge_sec)).duplicate()
	_camera = opts.get("camera")
	prepare_textures()

	boss.visible = false
	z_index = boss.z_index - 1
	_disc = Node2D.new()
	_disc.scale = Vector2(1, ARRIVAL.squash)
	_halo = _add_img(Tex.GLOW, _color)
	_swirl = _add_img(SWIRL_TEX, _color)
	if final:
		for i in 3:
			_big_arms.append(_add_img(ARM_TEX, 0x9a0a22, true))
	for i in ARRIVAL.arms:
		_outer_arms.append(_add_img(ARM_TEX, _color))
	for i in ARRIVAL.arms:
		_inner_arms.append(_add_img(ARM_TEX, _hot))
	_hole = PImage.make(null, 0, 0, HOLE_TEX)
	_hole.set_alpha(0)
	_rings = PGraphics.new()
	_rings.material = ParticleBurst.add_material()
	_bolts = PGraphics.new()
	_bolts.material = ParticleBurst.add_material()
	for i in 2:
		_strike_glows.append(_add_img(Tex.GLOW, _hot))
	_point = _add_img(Tex.GLOW, UiTheme.WHITE)
	_point.scale = Vector2.ONE * 0.1
	for n in [_halo, _swirl] + _big_arms + _outer_arms + _inner_arms + [_hole, _rings, _bolts] + _strike_glows + [_point]:
		_disc.add_child(n)
	add_child(_disc)

	for i in ARRIVAL.particles:
		var img := _add_img(STREAK_TEX, UiTheme.WHITE if randf() < 0.45 else _hot)
		img.visible = false
		img.set_alpha(1)
		add_child(img)
		_parts.append({"img": img, "a": 0.0, "r": 0.0, "r0": 1.0, "age": 0.0, "vr": 0.0, "alive": false})

	_edge = PImage.make(null, UiTheme.GAME_WIDTH / 2.0, UiTheme.GAME_HEIGHT / 2.0, Tex.VIGNETTE)
	_edge.set_display_size(UiTheme.GAME_WIDTH, UiTheme.GAME_HEIGHT)
	_edge.set_tint(UiTheme.DANGER)
	_edge.z_index = UiTheme.DEPTH.overlay - 30
	_edge.z_as_relative = false
	_edge.set_alpha(0)
	add_child(_edge)
	_edge.position = _edge.position - position

	# Space bends: the barrel distortion over the whole view (Phaser cameras.main.postFX.addBarrel).
	var shader := Shader.new()
	shader.code = BARREL_SHADER
	_barrel_layer = CanvasLayer.new()
	_barrel_layer.layer = 1
	var copy := BackBufferCopy.new()
	copy.copy_mode = BackBufferCopy.COPY_MODE_VIEWPORT
	_barrel_layer.add_child(copy)
	var rect := ColorRect.new()
	rect.size = Vector2(UiTheme.GAME_WIDTH, UiTheme.GAME_HEIGHT)
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_barrel_mat = ShaderMaterial.new()
	_barrel_mat.shader = shader
	_barrel_mat.set_shader_parameter("amount", 1.0)
	rect.material = _barrel_mat
	_barrel_layer.add_child(rect)
	add_child(_barrel_layer)
	if parent != null:
		parent.add_child(self)


func _add_img(key: String, tint: int, flip: bool = false) -> PImage:
	var img := PImage.make(null, 0, 0, key)
	img.set_tint(tint)
	img.material = ParticleBurst.add_material()
	img.set_alpha(0)
	img.flip_h = flip
	return img


## Current barrel amount (1 = none); tests and screenshots read it.
func barrel_amount() -> float:
	return float(_barrel_mat.get_shader_parameter("amount")) if _barrel_mat != null else 1.0


func _set_barrel(v: float) -> void:
	if _barrel_mat != null:
		_barrel_mat.set_shader_parameter("amount", v)


## Removes everything (also when the scene goes) and restores the view.
func destroy() -> void:
	if _phase == "done":
		return
	_phase = "done"
	_set_barrel(1.0)
	queue_free()


func _process(delta: float) -> void:
	if _phase == "done":
		return
	var dt := minf(delta * 1000.0, 100.0)
	var sec := dt / 1000.0
	_clock += dt
	var t := _clock / 1000.0
	var p := clampf((t - ARRIVAL.grow_from_sec) / (emerge_sec - ARRIVAL.grow_from_sec), 0.0, 1.0)
	var g := pow(p, 1.7)

	if not _lead_fired and t >= emerge_sec - float(_opts.get("lead_sec", 0.0)):
		_lead_fired = true
		_call("on_emerge_lead")
	if _phase == "rift" and t >= emerge_sec:
		_emerge()
	while _phase == "rift" and _strike_idx < strikes.size() and t >= float(strikes[_strike_idx]):
		_strike_idx += 1
		_strike(g)

	var k := collapse
	var size := _r * (0.05 + 0.95 * g) * k
	var spin := 0.5 + 4.5 * g * g + (6.0 if _phase == "emerge" else 0.0)
	_rot -= spin * sec
	_ring_rot += (0.4 + 2.2 * g) * sec
	_draw_rift(t, g, size)
	_step_particles(sec, g, size)
	_draw_bolts(t, g, size)
	if _phase == "rift":
		_bend(sec, g, dt)


func _call(key: String) -> void:
	var fn = _opts.get(key)
	if fn is Callable and (fn as Callable).is_valid():
		fn.call()


func _draw_rift(t: float, g: float, size: float) -> void:
	var k := collapse
	var s := size / ARM_R
	var flick := 0.85 + 0.15 * sin(t * 37) * sin(t * 23)
	_halo.scale = Vector2.ONE * ((size * 4) / 128.0)
	_halo.set_alpha((0.18 + 0.47 * g) * k * flick)
	_swirl.scale = Vector2.ONE * (s * 1.15)
	_swirl.rotation = _rot * 0.35
	_swirl.set_alpha((0.1 + 0.5 * g) * k)
	var n := _outer_arms.size()
	for i in n:
		var a: PImage = _outer_arms[i]
		a.scale = Vector2.ONE * s
		a.rotation = _rot + (i * TAU_F) / n
		a.set_alpha((0.25 + 0.6 * g) * k)
	for i in _inner_arms.size():
		var a: PImage = _inner_arms[i]
		a.scale = Vector2.ONE * (s * 0.62)
		a.rotation = _rot * 1.6 + (i * TAU_F) / n + 0.6
		a.set_alpha((0.2 + 0.7 * g) * k * flick)
	var nb := _big_arms.size()
	for i in nb:
		var a: PImage = _big_arms[i]
		a.scale = Vector2.ONE * (s * 1.4 * minf(1.0, g * 1.6))
		a.rotation = -_rot * 0.7 + (i * TAU_F) / nb
		a.set_alpha(0.55 * minf(1.0, g * 2) * k)
	var hole_r := size * 0.27 * (0.55 + 0.45 * g)
	_hole.scale = Vector2.ONE * ((hole_r * 2 * 1.6) / 256.0)
	_hole.set_alpha((0.35 + 0.65 * g) * minf(1.0, k * 1.5))
	# The first flickering point of light; it fades as the dark core opens.
	var early := minf(1.0, t / 0.25) if t < ARRIVAL.grow_from_sec else maxf(0.0, 1 - g * 2.5)
	_point.scale = Vector2.ONE * ((14 + randf() * 18 + size * 0.15) / 64.0)
	_point.set_alpha(early * (0.5 + 0.5 * randf()))
	_point.set_tint(UiTheme.WHITE if randf() < 0.5 else _hot)

	var r := _rings
	r.clear()
	if k <= 0.02:
		return
	var radii := [0.32, 0.55, 0.8, 1.04]
	var dashes := [9, 14, 20, 28]
	for i in 4:
		var rad: float = size * radii[i]
		var dir := 1.0 if i % 2 == 0 else -1.0
		var off := _ring_rot * dir * (1.4 - i * 0.22)
		var step: float = TAU_F / dashes[i]
		var a := (0.25 + 0.55 * g) * k * (0.6 if i == 3 else 1.0)
		for d in dashes[i]:
			var s0: float = off + d * step
			var s1: float = s0 + step * (0.35 + 0.25 * sin(d * 1.7 + i))
			r.line_style(4, _color, 0.16 * a)
			r.begin_path()
			r.arc(0, 0, rad, s0, s1)
			r.stroke_path()
			r.line_style(1, _hot, 0.65 * a)
			r.begin_path()
			r.arc(0, 0, rad, s0, s1)
			r.stroke_path()
	# Event-horizon rim around the dark core.
	r.line_style(6, _color, (0.2 + 0.3 * g) * k * flick)
	r.stroke_circle(0, 0, hole_r * 0.92)
	r.line_style(1.5, UiTheme.WHITE, (0.3 + 0.6 * g) * k * flick)
	r.stroke_circle(0, 0, hole_r * 0.9)


func _step_particles(sec: float, g: float, size: float) -> void:
	var sq: float = ARRIVAL.squash
	var imploding := _phase == "emerge"
	var want := 0 if imploding else int(floorf(ARRIVAL.particles * (0.12 + 0.88 * g)))
	var core_r := maxf(6.0, size * 0.16)
	var alive := 0
	for pt in _parts:
		var img: PImage = pt.img
		if not pt.alive:
			if alive >= want or _clock < ARRIVAL.grow_from_sec * 1000.0:
				continue
			pt.alive = true
			pt.a = randf() * TAU_F
			pt.r = minf(680.0, size * 1.15 + 30 + _rnd(0, 220 + 280 * g))
			pt.r0 = pt.r
			pt.age = 0.0
			pt.vr = _rnd(10, 40) * (1 + 2 * g)
			img.visible = true
		alive += 1
		pt.age += sec
		var accel := 6000.0 if imploding else 40 + 900 * g
		pt.vr += accel * sec
		pt.r -= pt.vr * sec
		var w := (0.6 + 3.2 * g) * (140.0 / maxf(pt.r, 30.0))
		pt.a += w * sec
		if pt.r <= core_r or (imploding and pt.r <= 4):
			pt.alive = false
			img.visible = false
			continue
		var ca := cos(pt.a)
		var sa := sin(pt.a)
		var vx: float = -ca * pt.vr - sa * pt.r * w
		var vy: float = (-sa * pt.vr + ca * pt.r * w) * sq
		var speed := Js.hypot(vx, vy)
		var length := clampf(4 + speed * 0.07, 4.0, 90.0)
		var fade_in := minf(1.0, pt.age / 0.35)
		var inward: float = 1 - pt.r / pt.r0
		img.position = Vector2(ca * pt.r, sa * pt.r * sq)
		img.rotation = atan2(vy, vx)
		img.scale = Vector2(length / 64.0, 0.22 + 0.3 * g)
		img.set_alpha(fade_in * (0.2 + 0.4 * g + 0.4 * inward))


func _draw_bolts(t: float, g: float, size: float) -> void:
	var now := _clock
	if _phase == "rift" and t > 1 and now >= _next_bolt:
		_next_bolt = now + lerpf(420.0, 55.0, g) * _rnd(0.6, 1.4)
		_bolt_list.append(_make_bolt(size, false))
	_bolt_list = _bolt_list.filter(func(b): return now - b.born < b.life)
	var gr := _bolts
	gr.clear()
	var k := collapse
	for b in _bolt_list:
		var a: float = (1 - (now - b.born) / b.life) * (0.55 + 0.45 * randf()) * k
		gr.line_style(b.width * 4, _color, 0.22 * a)
		gr.stroke_points(b.pts, false)
		gr.line_style(b.width, UiTheme.WHITE, 0.9 * a)
		gr.stroke_points(b.pts, false)
	_strike_kick = maxf(0.0, _strike_kick - 0.05)
	for s in _strike_glows:
		s.set_alpha(s.modulate.a * 0.82)


## A lightning arc between the arms: from the inner region outwards, midpoint-displaced (points as Vector2).
func _make_bolt(size: float, big: bool) -> Dictionary:
	var a1 := randf() * TAU_F
	var r1 := size * _rnd(0.22, 0.5)
	var a2 := a1 + _rnd(-0.9, 0.9)
	var r2 := size * _rnd(0.6, 1.15 if big else 1.0)
	var pts: Array = [Vector2(cos(a1) * r1, sin(a1) * r1), Vector2(cos(a2) * r2, sin(a2) * r2)]
	for lvl in 4:
		var next: Array = []
		for i in pts.size() - 1:
			var p0: Vector2 = pts[i]
			var p1: Vector2 = pts[i + 1]
			var len := Js.hypot(p1.x - p0.x, p1.y - p0.y)
			var d := (randf() - 0.5) * len * 0.45
			var l := len if len != 0 else 1.0
			next.append(p0)
			next.append(Vector2((p0.x + p1.x) / 2 + ((p0.y - p1.y) / l) * d, (p0.y + p1.y) / 2 + ((p1.x - p0.x) / l) * d))
		next.append(pts[pts.size() - 1])
		pts = next
	return {"pts": pts, "born": _clock, "life": _rnd(160, 240) if big else _rnd(60, 140), "width": 2.6 if big else _rnd(1, 1.6)}


## A big strike (the sound crackles at the same moment): forked bolts, glows at the ends, a kick.
func _strike(g: float) -> void:
	var size := _r * (0.05 + 0.95 * g)
	var n := 2 + int(floorf(g * 2))
	for i in n:
		var b := _make_bolt(size, true)
		_bolt_list.append(b)
		if i < _strike_glows.size():
			var glow: PImage = _strike_glows[i]
			glow.position = b.pts[b.pts.size() - 1]
			glow.scale = Vector2.ONE * ((30 + 50 * g) / 64.0)
			glow.set_alpha(1)
	_strike_kick = 1.0
	if _camera != null:
		_camera.shake(140, 0.002 + 0.004 * g, true)


## Space bends: barrel pulse, ramping shake, faster red edge pulse.
func _bend(sec: float, g: float, dt: float) -> void:
	_barrel_phase += sec * TAU_F * (0.35 + 1.6 * g)
	var swing := sin(_barrel_phase)
	_set_barrel(1 + (0.015 + ARRIVAL.barrel_max * g) * swing + 0.03 * _strike_kick)
	_shake_acc += dt
	if _shake_acc >= 180:
		_shake_acc = 0
		if g > 0.02 and _camera != null:
			_camera.shake(220, 0.0003 + ARRIVAL.shake_max * g * g)
	_pulse_phase += sec * TAU_F * (0.5 + 2.2 * g)
	var pulse := 0.55 + 0.45 * sin(_pulse_phase)
	_edge.set_alpha(minf(0.75, (0.05 + 0.33 * g) * pulse + 0.25 * _strike_kick))


## The ship bursts out: flash, shockwaves, speed lines, heavy shake, scale-in with trail, rift implodes.
func _emerge() -> void:
	_phase = "emerge"
	var scene := get_parent()
	var x := position.x
	var y := position.y
	var color := _color

	var white := ColorRect.new()
	white.size = Vector2(UiTheme.GAME_WIDTH, UiTheme.GAME_HEIGHT)
	white.color = UiTheme.color(UiTheme.WHITE)
	white.mouse_filter = Control.MOUSE_FILTER_IGNORE
	white.z_index = UiTheme.DEPTH.overlay - 4
	scene.add_child(white)
	PTween.add(white, {"alpha": 0.0}, ARRIVAL.flash_ms, "Quad.easeIn", {"on_complete": white.queue_free})
	if _camera != null:
		_camera.shake(650, ARRIVAL.shake_emerge, true)

	# Shockwaves (a fat colour ring and a thin fast white one) and a burst of light.
	for spec in [[7.0, color, 950.0, 820.0], [2.0, UiTheme.WHITE, 650.0, 950.0]]:
		var ring := PGraphics.new()
		ring.position = Vector2(x, y)
		ring.z_index = UiTheme.DEPTH.fx
		ring.material = ParticleBurst.add_material()
		scene.add_child(ring)
		var w: float = spec[0]
		var c: int = spec[1]
		var to: float = spec[3]
		var draw := func(v: float) -> void:
			var r := 30 + (to - 30) * v
			var a := 1 - v
			ring.clear()
			ring.line_style(w * 4, c, 0.18 * a)
			ring.stroke_ellipse(0, 0, r * 2, r * 1.5)
			ring.line_style(w, c, 0.9 * a)
			ring.stroke_ellipse(0, 0, r * 2, r * 1.5)
		var tw := ring.create_tween()
		tw.tween_method(draw, 0.0, 1.0, spec[2] / 1000.0).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
		tw.tween_callback(ring.queue_free)
	for spec in [[UiTheme.WHITE, 2.0, 9.0, 320.0, 1.0], [color, 3.0, 8.0, 700.0, 0.45]]:
		var burst := PImage.make(scene, x, y, Tex.GLOW)
		burst.set_tint(spec[0])
		burst.material = ParticleBurst.add_material()
		burst.z_index = UiTheme.DEPTH.fx
		burst.scale = Vector2.ONE * spec[1]
		burst.set_alpha(spec[4])
		PTween.add(burst, {"scale": spec[2], "alpha": 0.0}, spec[3], "Quad.easeOut", {"on_complete": burst.queue_free})
	# Speed lines flying out of the rift.
	for i in 26:
		var a := (i / 26.0) * TAU_F + _rnd(-0.1, 0.1)
		var line := PImage.make(scene, x, y, STREAK_TEX)
		line.material = ParticleBurst.add_material()
		line.z_index = UiTheme.DEPTH.fx
		line.rotation = a
		line.set_tint(color if i % 3 == 0 else UiTheme.WHITE)
		line.scale = Vector2(_rnd(2, 4), _rnd(0.6, 1.2))
		var dist := _rnd(500, 900)
		PTween.add(line, {"x": x + cos(a) * dist, "y": y + sin(a) * dist * 0.75, "alpha": 0.0, "scale_x": _rnd(5, 8)},
			_rnd(300, 450), "Quad.easeOut", {"on_complete": line.queue_free})
	BattleFx.sparks(scene, x, y + 20, color, 30, 320)

	# The ship: scale-in with an overshoot, a white-hot overlay, and a trail of fading copies.
	var boss := _boss
	boss.visible = true
	boss.scale = Vector2.ONE * ARRIVAL.emerge_from
	var hot := boss.silhouette(scene, UiTheme.WHITE, boss.z_index)
	_back_out_scale(boss)
	_back_out_scale(hot)
	PTween.add(hot, {"alpha": 0.0}, 550, "Quad.easeIn", {"on_complete": hot.queue_free})
	var trail := func() -> void:
		if not is_instance_valid(boss) or boss.is_queued_for_deletion():
			return
		var ghost := boss.silhouette(scene, color, boss.z_index - 1)
		ghost.modulate.a = 0.5
		PTween.add(ghost, {"alpha": 0.0, "scale": boss.scale.x * 0.8}, 380, "Quad.easeOut", {"on_complete": ghost.queue_free})
	PTween.every(scene, ARRIVAL.trail_every_ms, trail, ARRIVAL.trail_count - 1)

	# The rift implodes into the ship; space snaps back.
	var col := create_tween()
	col.tween_method(func(v: float) -> void: collapse = 1.0 - back_in(v, 2.2), 0.0, 1.0, ARRIVAL.collapse_ms / 1000.0)
	var snap := create_tween()
	snap.tween_method(func(v: float) -> void: _set_barrel(1.22 + (1.0 - 1.22) * elastic_out(v)), 0.0, 1.0, 0.52)
	_edge.set_alpha(0.7)
	PTween.add(_edge, {"alpha": 0.0}, 900, "Quad.easeIn")
	_call("on_emerge")
	PTween.delayed_call(scene, maxf(ARRIVAL.collapse_ms, 900.0) + 100, func() -> void:
		var done = _opts.get("on_done")
		destroy()
		if done is Callable and (done as Callable).is_valid():
			done.call())


## Scale 0.15 -> 1 over emerge_ms with Phaser Back.easeOut (overshoot 1.9).
func _back_out_scale(node: Node2D) -> void:
	var from := node.scale.x
	var tw := node.create_tween()
	tw.tween_method(func(v: float) -> void: node.scale = Vector2.ONE * (from + (1.0 - from) * back_out(v, ARRIVAL.overshoot)),
		0.0, 1.0, ARRIVAL.emerge_ms / 1000.0)


## Phaser Back.easeOut / Back.easeIn with an overshoot, Elastic.easeOut (amplitude 0.1, period 0.1).
static func back_out(v: float, s: float) -> float:
	var u := v - 1.0
	return u * u * ((s + 1) * u + s) + 1


static func back_in(v: float, s: float) -> float:
	return v * v * ((s + 1) * v - s)


static func elastic_out(v: float, amplitude: float = 0.1, period: float = 0.1) -> float:
	if v <= 0:
		return 0.0
	if v >= 1:
		return 1.0
	var s := period / 4
	var amp := amplitude
	if amp < 1:
		amp = 1
	else:
		s = period * asin(1 / amp) / TAU_F
	return amp * pow(2, -10 * v) * sin((v - s) * TAU_F / period) + 1


# ---------------------------------------------------------------- textures (made once)

## Draws the rift textures once (cached in Assets): call while the battle scene builds so the
## arrival never hitches. Canvas "lighter" white strokes = an additive alpha buffer.
static func prepare_textures() -> void:
	if Assets.has_image(ARM_TEX):
		return
	var taper := func(u: float) -> float: return pow(sin(PI * minf(1.0, u * 1.05)), 0.8)
	var arm := PackedFloat32Array()
	arm.resize(512 * 512)
	# Wide soft body, a brighter band, a hot core line and a few thin filaments beside it.
	_strand(arm, 0, 0.45, 12, ARM_R, func(u): return 6 + 70 * taper.call(u), func(u): return 0.18 * taper.call(u))
	_strand(arm, 0, 0.45, 12, ARM_R, func(u): return 3 + 26 * taper.call(u), func(u): return 0.38 * taper.call(u))
	_strand(arm, 0, 0.45, 12, ARM_R * 0.97, func(u): return 1.5 + 6 * taper.call(u), func(u): return 0.9 * taper.call(u))
	for f in [[0.18, 0.43, 0.35], [-0.16, 0.47, 0.3], [0.32, 0.41, 0.2]]:
		var fa: float = f[2]
		_strand(arm, f[0], f[1], 16, ARM_R * 0.95, func(u): return 1.2 + 2.5 * taper.call(u), func(u): return fa * taper.call(u), 4)
	Assets.add_texture(ARM_TEX, _white_texture(arm, 512, 512))

	var swirl := PackedFloat32Array()
	swirl.resize(512 * 512)
	# Radial body: 0.35 at the centre, 0.12 at 0.35 R, 0 at R.
	for py in 512:
		var dy := py + 0.5 - 256
		for px in 512:
			var dx := px + 0.5 - 256
			var d := sqrt(dx * dx + dy * dy) / ARM_R
			if d < 1.0:
				swirl[py * 512 + px] = 0.35 - 0.23 * d / 0.35 if d < 0.35 else 0.12 * (1.0 - d) / 0.65
	for i in 70:
		var r0 := 10 + randf() * 60
		var r_max := minf(ARM_R, r0 + 60 + randf() * 200)
		var a := 0.05 + randf() * 0.15
		_strand(swirl, randf() * TAU_F, 0.3 + randf() * 0.25, r0, r_max, func(u): return 1 + 3 * sin(PI * u),
			func(u): return a * sin(PI * u))
	Assets.add_texture(SWIRL_TEX, _white_texture(swirl, 512, 512))

	var hole := Image.create(256, 256, false, Image.FORMAT_RGBA8)
	for py in 256:
		for px in 256:
			var d := Vector2(px + 0.5 - 128, py + 0.5 - 128).length() / 128.0
			hole.set_pixel(px, py, Color(0, 0, 0, _stops(d, [[0.0, 1.0], [0.5, 0.96], [0.72, 0.55], [1.0, 0.0]])))
	Assets.add_texture(HOLE_TEX, ImageTexture.create_from_image(hole))

	var streak := Image.create(64, 8, false, Image.FORMAT_RGBA8)
	for px in 64:
		var a := _stops((px + 0.5) / 64.0, [[0.0, 0.0], [0.8, 0.7], [0.95, 1.0], [1.0, 0.0]])
		for py in 8:
			var v := 0.0
			if py >= 2 and py <= 5:
				v = a
			if py >= 1 and py <= 6:
				var s := 0.35 * a
				v = s + v * (1 - s)
			streak.set_pixel(px, py, Color(1, 1, 1, v))
	Assets.add_texture(STREAK_TEX, ImageTexture.create_from_image(streak))


## Piecewise-linear gradient stops [[offset, alpha], ...] at t (clamped to the ends).
static func _stops(t: float, stops: Array) -> float:
	if t <= stops[0][0]:
		return stops[0][1]
	for i in range(1, stops.size()):
		if t <= stops[i][0]:
			var a: Array = stops[i - 1]
			var b: Array = stops[i]
			return lerpf(a[1], b[1], (t - a[0]) / (b[0] - a[0]))
	return stops[stops.size() - 1][1]


## Soft dot stamped along a curve: radial gradient a / 0.45a at 0.4 / 0 at r, added to `buf` (512 wide).
static func _puff(buf: PackedFloat32Array, x: float, y: float, r: float, a: float) -> void:
	if r <= 0 or a <= 0:
		return
	var x0 := maxi(0, int(floorf(x - r)))
	var x1 := mini(511, int(ceilf(x + r)))
	var y0 := maxi(0, int(floorf(y - r)))
	var y1 := mini(511, int(ceilf(y + r)))
	var inv := 1.0 / r
	for py in range(y0, y1 + 1):
		var dy := (py + 0.5 - y) * inv
		var row := py * 512
		for px in range(x0, x1 + 1):
			var dx := (px + 0.5 - x) * inv
			var d := sqrt(dx * dx + dy * dy)
			if d >= 1.0:
				continue
			buf[row + px] += a * (1.0 - 1.375 * d) if d < 0.4 else a * 0.75 * (1.0 - d)


## A logarithmic spiral strand from r0 to r_max around (256, 256): stamped soft dots whose width and
## brightness follow width(u) / alpha(u) (u = 0 inner .. 1 outer), so the strand tapers at both ends.
static func _strand(buf: PackedFloat32Array, phase: float, b: float, r0: float, r_max: float,
		width: Callable, alpha: Callable, wobble: float = 0.0) -> void:
	var th_max := log(r_max / r0) / b
	var steps := 900
	var acc := 0.0
	var px := 0.0
	var py := 0.0
	for i in steps + 1:
		var u := float(i) / steps
		var th := u * th_max
		var r := r0 * exp(b * th) + (sin(th * 7 + phase * 3) * wobble * u if wobble != 0 else 0.0)
		var x := 256 + r * cos(th + phase)
		var y := 256 + r * sin(th + phase)
		if i > 0:
			acc += Js.hypot(x - px, y - py)
		px = x
		py = y
		var w: float = width.call(u)
		var spacing := maxf(1.0, w * 0.3)
		if i == 0 or acc >= spacing:
			acc = 0
			_puff(buf, x, y, w / 2, minf(1.0, float(alpha.call(u)) * (spacing / maxf(w, 1.0)) * 2.2))


static func _white_texture(buf: PackedFloat32Array, w: int, h: int) -> ImageTexture:
	var bytes := PackedByteArray()
	bytes.resize(w * h * 4)
	bytes.fill(255)
	for i in w * h:
		bytes[i * 4 + 3] = int(minf(1.0, buf[i]) * 255.0 + 0.5)
	return ImageTexture.create_from_image(Image.create_from_data(w, h, false, Image.FORMAT_RGBA8, bytes))
