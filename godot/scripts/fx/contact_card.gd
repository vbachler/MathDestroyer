class_name ContactCard
extends Node2D
## Port of src/fx/ContactCard.ts: NEW CONTACT, shown once when a never-met enemy type appears. The
## ship large on the left in its faction glow, on the right the ship name, one radio line from the
## admiral and a short hint. Same frame language as the call card (dark backing, corner brackets).
## ContactCard.new(parent, x, y, content); (x, y) is the centre. content (TS ContactCardContent, already
## translated): {title, name, line, sender, portrait (texture key), hint, hp, look ({texture, tint}), color}.

const CARD_W := 520.0
const CARD_H := 230.0
const SHIP_BOX := 190.0
const PAD := 16.0
const TEXT_X := -CARD_W / 2 + SHIP_BOX + PAD * 2
const TEXT_W := CARD_W / 2 - TEXT_X - PAD
const PORTRAIT := 34.0


func _init(parent: Node, x: float, y: float, c: Dictionary) -> void:
	position = Vector2(x, y)
	var top := -CARD_H / 2
	var left := -CARD_W / 2
	var color: int = c.color

	var g := PGraphics.new()
	g.fill_style(UiTheme.BG, 0.9)
	g.fill_rect(left, top, CARD_W, CARD_H)
	UiPanel.draw_brackets(g, left, top, CARD_W, CARD_H, color, 0.9, 14)
	g.line_style(1, color, 0.25)
	g.line_between(left + SHIP_BOX + PAD * 1.5, top + PAD, left + SHIP_BOX + PAD * 1.5, top + CARD_H - PAD)

	# The ship, large, over a soft glow in the faction colour.
	var sx := left + PAD + SHIP_BOX / 2
	var glow := PImage.make(null, sx, 0, Tex.GLOW)
	glow.set_tint(color)
	glow.material = ParticleBurst.add_material()
	glow.scale = Vector2.ONE * ((SHIP_BOX * 1.3) / 128.0)
	glow.set_alpha(0.35)
	var look: Dictionary = c.look
	var key: String = look.texture if Assets.has_image(look.texture) else Tex.ENEMY
	var ship := PImage.make(null, sx, 0, key)
	ship.scale = Vector2.ONE * ((SHIP_BOX * 0.92) / maxf(ship.texture.get_width(), ship.texture.get_height()))
	if look.get("tint") != null:
		ship.set_tint(int(look.tint))

	var color_css := UiTheme.css(color)
	var title := PText.new(str(c.title).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.small, "color": color_css, "letter_spacing": UiTheme.LETTER_SPACING.wide}))
	title.position = Vector2(TEXT_X, top + PAD)
	var name_text := PText.new(str(c.name).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.heading, "color": UiTheme.css(UiTheme.TEXT), "letter_spacing": UiTheme.LETTER_SPACING.caps,
		"word_wrap_width": TEXT_W}))
	name_text.position = Vector2(TEXT_X, top + PAD + 20)

	# Radio line: small portrait, sender, the line in the mono font.
	var ry := top + 104
	var portrait: PImage
	if Assets.has_image(str(c.portrait)):
		portrait = PImage.make(null, TEXT_X + PORTRAIT / 2, ry + PORTRAIT / 2, c.portrait)
		portrait.set_display_size(PORTRAIT, PORTRAIT)
	else:
		portrait = PImage.make(null, TEXT_X + PORTRAIT / 2, ry + PORTRAIT / 2, Tex.GLOW)
		portrait.set_display_size(PORTRAIT, PORTRAIT)
		portrait.set_tint(UiTheme.PRIMARY_DIM)
	g.line_style(1, UiTheme.PRIMARY, 0.8)
	g.stroke_rect(TEXT_X - 1.5, ry - 1.5, PORTRAIT + 3, PORTRAIT + 3)
	var sender := PText.new(str(c.sender).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.small - 1, "letter_spacing": UiTheme.LETTER_SPACING.caps}))
	sender.position = Vector2(TEXT_X + PORTRAIT + 10, ry - 1)
	var line := PText.new(str(c.line), TextStyles.numeral({
		"font_size": UiTheme.SIZES.label, "color": UiTheme.css(UiTheme.TEXT), "line_spacing": 2,
		"word_wrap_width": TEXT_W - PORTRAIT - 10}))
	line.position = Vector2(TEXT_X + PORTRAIT + 10, ry + 14)

	# Hint with hp pips.
	var hy := top + CARD_H - PAD - 10
	var hp: int = c.hp
	var pips := PGraphics.new()
	for i in hp:
		pips.fill_style(color, 1)
		pips.fill_rect(TEXT_X + i * 13, hy - 2, 9, 4)
	var hint := PText.new(str(c.hint).to_upper(), TextStyles.caps({
		"font_size": UiTheme.SIZES.small, "color": color_css, "letter_spacing": UiTheme.LETTER_SPACING.caps}))
	hint.set_origin(0, 0.5)
	hint.position = Vector2(TEXT_X + hp * 13 + 6, hy)

	for n in [g, glow, ship, title, name_text, portrait, sender, line, pips, hint]:
		add_child(n)
	if parent != null:
		parent.add_child(self)
	PTween.add(ship, {"y": 5.0}, 1600, "Sine.easeInOut", {"yoyo": true, "repeat": -1})
