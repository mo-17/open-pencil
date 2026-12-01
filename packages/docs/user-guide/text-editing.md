---
pageClass: guide
title: Text Editing
description: Add text, style all of it or a few words, make lists, size the text box, and choose fonts.
---

# Text Editing

Text is typed and styled right on the canvas. The Typography section of the Design panel holds its settings.

## Add Text

Press <Keys mac="T" other="T" />, then:

- Click and type. The text box grows as you type.
- Or drag a box first. The text wraps inside its width.

To finish, press <Keys mac="Esc" other="Esc" /> or click outside the text.

## Change Text

Double-click a text to edit it, or select it and press <Keys mac="Enter" other="Enter" />. All of its text is selected, so you can type over it.

While editing:

- Click to put the cursor somewhere, or drag to select.
- Double-click selects a word, and a triple-click all the text.
- The usual text keys work, such as <Keys mac="⌥ ←" other="Ctrl ←" /> to move by a word and <Keys mac="⇧" other="Shift" /> with an arrow to select.

## Style Text

Select a text layer to style all of it, or select some characters while editing to style only those.

<GuideLegend>

<GuideImage name="text-editing/typography" alt="The Typography section of the Design panel with five numbered parts: font, weight and size, spacing, alignment, and formatting" />

1. **Font**. The gear next to it opens the font settings.
2. **Font weight** and **Font size**.
3. **Line height** and **Letter spacing**.
4. **Text alignment**, across and up and down.
5. **Bold**, **Italic**, **Underline**, and **Strikethrough**. Bold, italic, and underline also have shortcuts: <Keys mac="⌘ B" other="Ctrl B" />, <Keys mac="⌘ I" other="Ctrl I" />, and <Keys mac="⌘ U" other="Ctrl U" />.

</GuideLegend>

Below these, **Text case** shows text in capitals or lowercase without retyping it. Typing next to styled characters takes their style.

## Make a List

Under **Lists and paragraphs**, choose a bulleted or numbered list for the selected lines. The fields below set the space between list items, the space between paragraphs, and the indent of a paragraph's first line. **Hanging lists** puts bullets and numbers outside the text's edge, so the lines of text stay aligned.

## Size the Text Box

The buttons under **Resizing** in the Layout section choose how the box follows its text:

- **Auto width**: the box grows sideways, and the text stays on one line unless you press <Keys mac="Enter" other="Enter" />.
- **Auto height**: the width stays and the text wraps, while the box grows down.
- **Fixed size**: the box keeps its size. Set **Truncation** to **Ending ellipsis** to end the text with "…" where it no longer fits, or after a number of lines.

## Choose a Font

Click the font name in Typography, then type to search. Each font in the list shows in its own typeface, with where it comes from.

Which fonts you can choose depends on where you run OpenPencil:

- **Desktop app**: the fonts on your computer, and fonts from Google Fonts, Fontsource, Bunny Fonts, and Fontshare. Downloaded fonts are kept for next time.
- **Browser**: Fontsource, Bunny Fonts, and Fontshare. Chrome and Edge also show the fonts on your computer once you allow it.

Choose sources in **Settings → Fonts**, which the gear next to the font name opens. Inter is always there.

## Fine-Tune a Variable Font

A variable font, such as Inter, can be drawn at any weight, width, or other setting it supports. Typography lists these settings with their values: type or drag a value to change one. Choosing a weight or another font puts them back.

**Optical size** reads **Auto** while it follows the font size. Set a value, or choose **Fixed** from its menu, to keep it the same at any size.

## When a Font Is Missing

When a file uses a font OpenPencil can't load, a note shows above the canvas. Open it to see which fonts are missing and what shows instead.

- **Select layers** selects the text that uses them.
- **Retry fonts** tries again, for example after you allow access to your computer's fonts or turn on another source.

A missing style, such as Bold, can be drawn from another style of the same font. A missing font shows as Inter.

## Text on a Path

Text that follows a curve in a Figma file keeps its shape here. You can edit its text and style, but not yet put new text on a path.


## Font Sources

- **Default font** — Inter is loaded automatically
- **Desktop app** — system fonts plus enabled Google Fonts, Fontsource, Bunny Fonts, and Fontshare catalogs
- **Imported font files** — in the desktop app, open **Font settings** beside the family picker and
  import a TTF, OTF, or WOFF file. OpenPencil reads the font's internal family and style, validates
  it before CanvasKit registration, records available license evidence, and stores a checksummed
  local copy for restart and offline use.
- **Browser** — system fonts are available in Chrome and Edge with local-font permission. Enabled Fontsource, Bunny Fonts, and Fontshare providers can load online fonts, subject to network access and browser CORS rules; Google Fonts is disabled in the OpenPencil browser app
- **Downloaded fonts** — the desktop app caches downloaded faces for reuse on the same machine

Allow system font access and choose online providers in **Settings › Fonts**, which the gear next to the font family opens; in the desktop app it also manages downloaded fonts and fallback packs.

## Missing Fonts and Substitutions

When a requested family or style cannot be loaded, OpenPencil displays a warning above the editor instead of silently treating fallback rendering as faithful typography.

Expand the warning to see every affected face and its active substitute. Use **Select layers** to locate all affected text nodes or **Retry fonts** after changing network access, local-font permission, or provider settings. A style may be synthesized from another loaded face in the same family; a missing family falls back to Inter when available.

An imported face takes priority over a same-named system or downloaded face. The lowcode preview
then embeds the same loaded bytes in Compiler output, so the canvas and preview do not silently use
different font files. If the font's OpenType `OS/2 fsType` explicitly restricts embedding, Compiler
omits the bytes and `@font-face` rule and reports `font-license-embedding-restricted` instead. The
license badge still reflects evidence, not renderability: **License unknown** requires manual review
and does not mean free.

## Tips

- The font list is preloaded at startup so the picker opens without delay.
- IME input (Chinese, Japanese, Korean) is fully supported.
- Rich text formatting is preserved when opening and saving .fig files.
- See [Components](./components) for how text overrides work in component instances.
