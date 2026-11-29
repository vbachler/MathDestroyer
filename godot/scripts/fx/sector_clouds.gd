class_name SectorClouds
## Port of src/fx/SectorClouds.ts: a sector's cloud texture, baked once per game (textures outlive
## scenes, so a restart reuses it) into an ImageTexture registered in Assets under
## "map-cloud-<sector id>". Drawn at full strength; the scene sets the image alpha from mastery.
## bake_sector_cloud(sector) -> {key, x0, y0, cell} (where texel (0, 0)'s top-left sits in the world).

## World units per texel. The clouds are soft, so a coarse grid scaled up with filtering is enough.
const CLOUD_CELL := 6.0
## Peak opacity of the fill and of the rim before the mastery factor (kept low: muted, dark map).
const FILL_ALPHA := 0.36
const RIM_ALPHA := 0.3

static var _baked := {}


static func bake_sector_cloud(sector: Dictionary) -> Dictionary:
	var key := "map-cloud-%s" % sector.id
	if _baked.has(sector.id) and Assets.has_image(key):
		return _baked[sector.id]
	var blobs := CloudField.sector_blobs(sector, sector.systems, Names.stable_hash("cloud:%s" % sector.id))
	var grid := CloudField.cloud_grid(blobs, CLOUD_CELL)
	var out := {"key": key, "x0": grid.x0, "y0": grid.y0, "cell": grid.cell}
	var cols := MapPalette.sector_colors(sector.hue)
	var fill: int = cols.fill
	var rim: int = cols.rim
	var fr := (fill >> 16) & 255
	var fg := (fill >> 8) & 255
	var fb := fill & 255
	var rr := (rim >> 16) & 255
	var rg := (rim >> 8) & 255
	var rb := rim & 255
	var w: int = grid.w
	var h: int = grid.h
	var field: PackedFloat32Array = grid.field
	var data := PackedByteArray()
	data.resize(w * h * 4)
	for i in field.size():
		var f := field[i]
		var fa := CloudField.cloud_fill(f) * FILL_ALPHA
		var ra := CloudField.cloud_rim(f) * RIM_ALPHA * (1 - fa)
		var a := fa + ra
		var k := i * 4
		if a <= 0.002:
			continue
		data[k] = Js.round((fr * fa + rr * ra) / a)
		data[k + 1] = Js.round((fg * fa + rg * ra) / a)
		data[k + 2] = Js.round((fb * fa + rb * ra) / a)
		data[k + 3] = Js.round(minf(1.0, a) * 255)
	var img := Image.create_from_data(w, h, false, Image.FORMAT_RGBA8, data)
	Assets.add_texture(key, ImageTexture.create_from_image(img))
	_baked[sector.id] = out
	return out


static var _hazes := {}
## Peak opacity of the Static's haze texture (the scene tints it and sets the image alpha).
const HAZE_ALPHA := 0.85


## Smooth value noise in [0, 1] on a lattice of `scale` texels, seeded (static grain for the haze).
## `cache` memoises the lattice hashes (same values as the TS, which hashes every call).
static func value_noise(x: float, y: float, scale: float, seed: int, cache: Dictionary = {}) -> float:
	var fx := x / scale
	var fy := y / scale
	var x0 := int(floor(fx))
	var y0 := int(floor(fy))
	var h := func(i: int, j: int) -> float:
		var k := "%d:%d:%d" % [seed, i, j]
		if not cache.has(k):
			cache[k] = float(Names.stable_hash(k) % 1000) / 999.0
		return cache[k]
	var sx := fx - x0
	var sy := fy - y0
	var ux := sx * sx * (3 - 2 * sx)
	var uy := sy * sy * (3 - 2 * sy)
	var h00: float = h.call(x0, y0)
	var h10: float = h.call(x0 + 1, y0)
	var h01: float = h.call(x0, y0 + 1)
	var h11: float = h.call(x0 + 1, y0 + 1)
	var a := h00 + (h10 - h00) * ux
	var b := h01 + (h11 - h01) * ux
	return a + (b - a) * uy


## The sector's haze (v13 liberation): the cloud's shape in white, broken up by two octaves of
## value noise, so a red tint reads as static over a held sector and a blue tint as calm over a free
## one. Same grid as the cloud (bake_sector_cloud), so it sits exactly on it. Baked once per game
## under "map-haze-<sector id>". Returns {key, x0, y0, cell}.
static func bake_sector_haze(sector: Dictionary) -> Dictionary:
	var key := "map-haze-%s" % sector.id
	if _hazes.has(sector.id) and Assets.has_image(key):
		return _hazes[sector.id]
	var seed := Names.stable_hash("haze:%s" % sector.id)
	var blobs := CloudField.sector_blobs(sector, sector.systems, Names.stable_hash("cloud:%s" % sector.id))
	var grid := CloudField.cloud_grid(blobs, CLOUD_CELL)
	var out := {"key": key, "x0": grid.x0, "y0": grid.y0, "cell": grid.cell}
	var w: int = grid.w
	var h: int = grid.h
	var field: PackedFloat32Array = grid.field
	var data := PackedByteArray()
	data.resize(w * h * 4)
	var cache := {}
	for i in field.size():
		var f := field[i]
		var shape := minf(1.0, CloudField.cloud_fill(f) * 1.3 + CloudField.cloud_rim(f) * 0.5)
		if shape <= 0.01:
			continue
		var x := i % w
		var y := i / w
		var n := 0.6 * value_noise(x, y, 7, seed, cache) + 0.4 * value_noise(x, y, 2.5, seed + 1, cache)
		var k := i * 4
		data[k] = 255
		data[k + 1] = 255
		data[k + 2] = 255
		data[k + 3] = Js.round(minf(1.0, shape * (0.25 + 0.95 * n * n)) * HAZE_ALPHA * 255)
	var img := Image.create_from_data(w, h, false, Image.FORMAT_RGBA8, data)
	Assets.add_texture(key, ImageTexture.create_from_image(img))
	_hazes[sector.id] = out
	return out
