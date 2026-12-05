class_name UiTheme
extends RefCounted

## Unified Dark-Ice KHL Stadium Theme & UI Component Builders (Oswald + Inter Cyrillic).

const BG_DEEP := Color("#07101b")
const BG_PANEL := Color("#0e1b2c")
const BG_CARD := Color("#14253b")
const BG_CARD_HOVER := Color("#1b314e")
const BORDER_SUBTLE := Color("#243b58")
const ACCENT_BLUE := Color("#1d74d8")
const ACCENT_CYAN := Color("#38bdf8")
const ACCENT_RED := Color("#d62839")
const ACCENT_GOLD := Color("#f4b942")
const ACCENT_GREEN := Color("#22c55e")
const TEXT_PRIMARY := Color("#f1f5f9")
const TEXT_MUTED := Color("#94a3b8")

static var _theme: Theme = null
static var _font_display: Font = null
static var _font_body: Font = null
static var _font_bold: Font = null


static func font_display() -> Font:
	if _font_display == null and ResourceLoader.exists("res://assets/fonts/Oswald-Bold.ttf"):
		_font_display = load("res://assets/fonts/Oswald-Bold.ttf") as Font
	return _font_display


static func font_body() -> Font:
	if _font_body == null and ResourceLoader.exists("res://assets/fonts/Inter-Regular.ttf"):
		_font_body = load("res://assets/fonts/Inter-Regular.ttf") as Font
	return _font_body


static func font_bold() -> Font:
	if _font_bold == null and ResourceLoader.exists("res://assets/fonts/Inter-SemiBold.ttf"):
		_font_bold = load("res://assets/fonts/Inter-SemiBold.ttf") as Font
	return _font_bold


static func build_global_theme() -> Theme:
	if _theme != null:
		return _theme
	var th := Theme.new()
	var fb: Font = font_body()
	if fb:
		th.default_font = fb
	th.default_font_size = 15

	# Buttons
	var btn_normal := make_box(Color("#19304d"), Color("#2c4b70"), 7, 1, 12, 8)
	var btn_hover := make_box(Color("#224066"), ACCENT_CYAN, 7, 1, 12, 8)
	var btn_pressed := make_box(Color("#122338"), ACCENT_GOLD, 7, 1, 12, 8)
	var btn_disabled := make_box(Color("#101c2c"), Color("#1c2d42"), 7, 1, 12, 8)

	th.set_stylebox("normal", "Button", btn_normal)
	th.set_stylebox("hover", "Button", btn_hover)
	th.set_stylebox("pressed", "Button", btn_pressed)
	th.set_stylebox("disabled", "Button", btn_disabled)
	th.set_color("font_color", "Button", TEXT_PRIMARY)
	th.set_color("font_hover_color", "Button", Color.WHITE)
	th.set_color("font_disabled_color", "Button", Color("#566980"))
	if font_bold():
		th.set_font("font", "Button", font_bold())

	# OptionButton & LineEdit
	th.set_stylebox("normal", "OptionButton", btn_normal)
	th.set_stylebox("hover", "OptionButton", btn_hover)
	th.set_stylebox("pressed", "OptionButton", btn_pressed)
	th.set_stylebox("normal", "LineEdit", make_box(Color("#0b1624"), BORDER_SUBTLE, 6, 1, 10, 7))
	th.set_stylebox("focus", "LineEdit", make_box(Color("#0d1b2d"), ACCENT_CYAN, 6, 1, 10, 7))

	# PanelContainer
	th.set_stylebox("panel", "PanelContainer", make_box(BG_CARD, BORDER_SUBTLE, 10, 1, 14, 12))

	# Label
	th.set_color("font_color", "Label", TEXT_PRIMARY)

	_theme = th
	return th


static func make_box(bg: Color, border: Color, radius: int = 8, border_w: int = 1, pad_x: int = 12, pad_y: int = 10) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(border_w)
	sb.set_corner_radius_all(radius)
	sb.content_margin_left = pad_x
	sb.content_margin_right = pad_x
	sb.content_margin_top = pad_y
	sb.content_margin_bottom = pad_y
	return sb


static func style_primary_button(btn: Button, bg: Color = ACCENT_BLUE) -> Button:
	btn.add_theme_stylebox_override("normal", make_box(bg, bg.lightened(0.22), 7, 1, 16, 9))
	btn.add_theme_stylebox_override("hover", make_box(bg.lightened(0.12), Color.WHITE, 7, 1, 16, 9))
	btn.add_theme_stylebox_override("pressed", make_box(bg.darkened(0.15), ACCENT_GOLD, 7, 1, 16, 9))
	return btn


static func make_title(text_str: String, size_px: int = 24, col: Color = TEXT_PRIMARY) -> Label:
	var lbl := Label.new()
	lbl.text = text_str
	if font_display():
		lbl.add_theme_font_override("font", font_display())
	lbl.add_theme_font_size_override("font_size", size_px)
	lbl.add_theme_color_override("font_color", col)
	return lbl


static func make_label(text_str: String, size_px: int = 14, col: Color = TEXT_PRIMARY, bold: bool = false) -> Label:
	var lbl := Label.new()
	lbl.text = text_str
	var f: Font = font_bold() if bold else font_body()
	if f:
		lbl.add_theme_font_override("font", f)
	lbl.add_theme_font_size_override("font_size", size_px)
	lbl.add_theme_color_override("font_color", col)
	return lbl


static func make_club_badge(team: Dictionary, mod_base: String, size_px: int = 44) -> Control:
	var logo_rel: String = str(team.get("logo", ""))
	var tex: Texture2D = RosterLoader.load_club_logo(mod_base, logo_rel)
	if tex != null:
		var tr := TextureRect.new()
		tr.texture = tex
		tr.custom_minimum_size = Vector2(size_px, size_px)
		tr.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		tr.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		return tr

	var badge := PanelContainer.new()
	badge.custom_minimum_size = Vector2(size_px, size_px)
	var pcol := Color.from_string(str(team.get("primaryColor", "#1F4E8C")), Color("#1F4E8C"))
	var scol := Color.from_string(str(team.get("secondaryColor", "#FFFFFF")), Color.WHITE)
	badge.add_theme_stylebox_override("panel", make_box(pcol, scol, int(size_px / 2), 2, 2, 2))
	var lbl := make_title(str(team.get("short", "ХК")).substr(0, 3), maxi(12, int(size_px * 0.36)), scol)
	lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lbl.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	badge.add_child(lbl)
	return badge
