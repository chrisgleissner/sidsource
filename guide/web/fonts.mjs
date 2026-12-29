import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import fonteditor from "fonteditor-core";
import { parse } from "parse5";

export const characterSet = (text) => [...new Set(Array.from(text, (char) => char.codePointAt(0)))];

function* visibleText(node) {
  if (node.tagName === "style" || node.tagName === "script") return;
  if (node.nodeName === "#text") yield node.value;
  for (const { name, value } of node.attrs ?? []) {
    if (name === "alt" || name === "title" || name === "aria-label") yield value;
  }
  for (const child of node.childNodes ?? []) yield* visibleText(child);
}

export async function writeWoff2(input, output, subset, family) {
  await fonteditor.woff2.init();
  const font = fonteditor.createFont(readFileSync(input), { type: extname(input).slice(1), subset });
  const { name } = font.get();
  const style = name.preferredSubFamily ?? name.fontSubFamily;
  const fullName = `${family} ${style}`;
  // The OFL reserves “Plex”. Rename the modified font in its metadata as well as in CSS.
  Object.assign(name, {
    fontFamily: family,
    fontSubFamily: style,
    uniqueSubFamily: fullName,
    fullName,
    postScriptName: fullName.replaceAll(" ", ""),
    preferredFamily: family,
    preferredSubFamily: style,
  });
  writeFileSync(output, font.write({ type: "woff2" }));
}

export async function buildGuideFonts(pages, source, target) {
  const siteText = "Skip to the text SIDSource User's Guide First tune GitHub Contents PDF Player Play the whole tune Stop Playing Loading the compiler and the SID engine… The sound engine stopped could not be loaded";
  const subset = characterSet(siteText + pages.flatMap((html) => [...visibleText(parse(html))]).join(""));
  mkdirSync(target, { recursive: true });
  cpSync(join(source, "LICENSE.txt"), join(target, "LICENSE.txt"));
  for (const [face, styles] of Object.entries({
    Serif: ["Regular", "SemiBold", "Italic"],
    Sans: ["Regular", "SemiBold"],
    Mono: ["Regular", "SemiBold"],
  })) {
    for (const style of styles) {
      await writeWoff2(join(source, `IBMPlex${face}-${style}.ttf`),
        join(target, `guide-${face.toLowerCase()}-${style.toLowerCase()}.woff2`), subset, `SIDSource Guide ${face}`);
    }
  }
}
