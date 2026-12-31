# Original ABX study material

Build the repository and run `node scripts/prepare-abx.mjs OUTPUT_DIRECTORY` from the repository root.
The script compiles `study.yaml`, applies four documented single edits, and writes the edited scores, replica
reports and listening pages (`listening-a.html` to `listening-d.html`; the script prints which page holds which
change). The pairs cover a quiet note change, a small filter change, a missing hit in dense
percussion and a shorter synthetic sample. The small filter change is below the threshold of `replica` (verdict
`transparent`): it is a control, at which listeners are expected to guess. Give participants only the HTML pages. Keep the scores and reports
for comparison with their saved results.

See [the listening protocol](../../../doc/analysis.md#listening-protocol-and-pooled-results) for recording answers.
