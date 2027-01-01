# NNNN. What is true when this is done, as one sentence

Date: YYYY-MM-DD

Status: Proposed

Decision record: link, for a language extension

## Need

Who has the problem, what they want to do and what happens today, with one real example. Say which measurement or listener shows the problem.

## Songs

The number of real songs that need the change, how they were counted, and how many were examined. Do not name the songs or their composers.

## What was tried

Existing constructs, importer, exporter and player, each with its result. For an extension: why none of them is enough.

## Scenarios

What proves that the problem is solved, written before the design. Each scenario names the test that runs it.

```gherkin
Scenario: one behaviour, seen from the outside
  Given the state it starts from
  When something happens
  Then an exact result that a test can check
  And what must not change
```

## Text

What a composer writes, beside the way it is written today. The text is general, readable and free of tracker terms. When readability is the reason: the number of lines, the number of characters and the longest line of both texts, for the real songs that need it.

## Default

What happens when the field is absent, and what changes for existing scores. For a changed or removed form: the old form, the new one, the benefit with its figures, the workaround that was considered, and the number of scores that use the form.

## Validation

Unit, range, and the message for a wrong value.

## Cost

Bytes and cycles of the player, lines of text in converted songs.

## Decision

The chosen design, the rejected alternatives with one reason each, and what is left out.
