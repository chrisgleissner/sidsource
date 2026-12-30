// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Titles, authors and names, cut to the fields of the target. The stored bytes of the source are not carried over.

import { LossCode } from "../../loss.js";
import type { TargetCapabilities } from "../capabilities.js";
import type { TrackerProject, TrackerText } from "../model.js";
import type { TranslationLog } from "./log.js";

export function translateName(text: TrackerText, length: number, element: string, log: TranslationLog): TrackerText {
  const cut = text.text.slice(0, length);
  if (cut !== text.text) log.approximate(element, `the name is cut to ${length} characters`, 0, LossCode.METADATA_DROPPED);
  return { text: cut };
}

export function translateTexts(texts: TrackerProject["texts"], caps: TargetCapabilities, log: TranslationLog): TrackerProject["texts"] {
  const { fields, joined } = caps.texts;
  const room = { ...fields };
  // One field for two texts holds "author:title".
  if (joined) {
    room.author = Math.min(fields.author, joined);
    room.title = Math.min(fields.title, joined - (texts.title.text ? texts.author.text.slice(0, room.author).length + 1 : 0));
  }
  const field = (name: keyof TrackerProject["texts"]): TrackerText => {
    const text = texts[name].text, cut = text.slice(0, room[name]).trimEnd();
    if (!room[name] && text.trim()) log.unsupported(name, `the ${name} has no field in the target`, LossCode.METADATA_DROPPED);
    else if (cut !== text.trimEnd()) log.approximate(name, `the ${name} is cut to ${room[name]} characters`, 0, LossCode.METADATA_DROPPED);
    else log.settle(name, text, cut);
    return { text: cut };
  };
  return { title: field("title"), author: field("author"), copyright: field("copyright") };
}
