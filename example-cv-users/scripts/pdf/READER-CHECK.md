# Safari and Preview search comparison

This optional tool runs locally with the project's Node 24 dependencies.
It never opens an account, invokes a print service or changes the application's
print layout. Use only the supplied synthetic fixture. Keep the files local.

## Generate the controls

From example-cv-users, choose a new folder that does not yet exist.

~~~sh
node scripts/pdf/reader-probe.mjs ./reader-lab
node --test tests/pdf-text-audit.test.mjs tests/pdf-reader-report.test.mjs
~~~

Keep the original control.html. The generator adds tracking.html, with only
the Chinese heading, continuation and footer letter spacing set to normal
in that document. It reuses the installed probe, including the font-priority,
Latin and optional #330 ligature variants when present. There is no extra
text layer. Compare the actual computed styles and line breaks. A change
in the offline copy is not a recommendation to deploy its styles.

1. In Safari open control.html and tracking.html. Use the download link on
   each to save the corresponding JSON. Do not mix variant files.
2. Export each document to PDF on A4 and Letter at the same scale and
   margins, browser headers and footers off. Record macOS, browser, printer
   settings, font availability and any change to wrapping, order or page count.
3. Reopen each saved PDF in both Safari and Preview. For each file create
   a separate blank observation for each reader. The example below uses one
   Safari export viewed in Preview. Choose new filenames for every run.

~~~sh
node scripts/pdf/reader-report.mjs --template control-zh.json control-A4.pdf > control-A4-preview.json
~~~

## Record actual observations

Set reader to Safari or Preview. Set readerVersion and systemVersion to
dotted numeric versions and paper to A4 or Letter. Preserve both hashes and
the generated terms and counts. Each term is counted across the entire
document. Use the same approach for tracking.html. The tool does not
inspect clipboard contents or perform search on behalf of a reader.

- Type each term manually in the reader's Find box. Record the number of
  matching occurrences as typedHits. If the app reports only matching pages
  or another ambiguous count, retain null.
- Manually select that term in the rendered PDF and paste it into copied.
  Preserve whitespace and unexpected characters, escaping line breaks in
  JSON. Keep null when untested. Use an empty string only if copying failed.
- Paste the actual selection into Find and record pastedHits. Use zero only
  when a search was actually made and returned no occurrences.

~~~sh
node scripts/pdf/reader-report.mjs --synthetic control-zh.json control-A4.pdf control-A4-preview.json
~~~

Exit 0 means the recorded checks passed for that one PDF and reader.
Exit 1 means a character, count or ordered-text check failed. Exit 2 means
evidence is missing. Exit 3 rejects a mismatched hash, malformed observation
or unreadable input. Do not substitute the reference for a real selection.
A clean PDF.js check cannot prove that Preview or Safari finds a word.

The comparison reports the first different Unicode scalar at a zero-based
position, separately from layout spacing, invisible characters and Unicode
normalization. A normalized match cannot override the original failure.
On a build with #330, per-page run signals are also reported. A difference
limited to a reader may need reader-specific investigation. A change affecting
the extraction itself needs a text-layer comparison. Keep the production
layout and the default control unchanged until actual Mac results are known.
