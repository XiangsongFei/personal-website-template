# Isolated print checks

Run from example-cv-users using the project's installed dependencies and a new output directory. Only use the supplied synthetic fixture. This does not open a server, use an account or change the deployed print stylesheet.

~~~sh
node scripts/pdf/probe.mjs ./print-lab
node --test tests/pdf-text-audit.test.mjs
~~~

Open control.html and pingfang.html locally in Safari. The second document puts PingFang SC first for the Chinese sheet only. Confirm the installed font in the browser inspector. Download each document's comparison text using its link. Save each PDF via the system dialog on both A4 and Letter at the same scale, with browser headers and footers off. Reopen the saved files. Check page breaks, search for 工作经历 and 个人简历, copy the terms and compare the resulting Unicode scalar values. Record browser and OS versions, actual font, paper size and whether the print was saved or cancelled.

~~~sh
node scripts/pdf/text-audit.mjs --synthetic control-zh.json control.pdf
node scripts/pdf/text-audit.mjs --synthetic pingfang-zh.json pingfang.pdf
~~~

To compare the English footer on Linux, append ?en to control.html and latin.html. The latter changes only the footer font priority. It tests a local font fallback for decomposed accented characters. Do not use this result as evidence of Mac behavior.

The command reads the PDF text layer with default normalization disabled. It reports exact equality, character order without layout whitespace, NFC, NFKC, first different Unicode code point, and the number of font IDs in each page. The exit code is nonzero if the page counts or ordered code points differ. Normalized equality never changes this result. Neither visual similarity nor a successful comparison proves that a specific PDF reader finds the keyword or that the printer preserved the expected font.

## Intermittent return to file management

In an isolated Playwright test, import installPrintReturnTrace from return-trace.mjs and call await context.addInitScript(installPrintReturnTrace) before opening the editor. Check window.__ecvReturnTrace on the editor, print window and file document before leaving each one. This opt-in buffer contains at most 48 lifecycle observations per document. It does not record the document text, URL, identifiers or images, and it never transmits data. The shown flag is a coarse layout observation. Also verify the visible file list, decoded images and new requests in the test itself. Recheck after cancelling, closing the print window, switching tabs, browser Back and a full refresh. Keep browser-native print results separate from headless tests.

## Search triage

Open no-ligatures.html as a third, print-lab-only comparator. It disables optional ligatures and kerning on the Chinese sheet. Record any reflow and compare all pages with control.html at identical paper, scale and browser version. Use the same audit command with the new fixture pair.

For each page, check keywords against the displayed synthetic reference. A split-run signal means the literal appears after joining text runs. Spacing means layout whitespace is involved. Mapping means only Unicode normalization recovered the count. A different count may indicate duplication, missing text or altered reading order. These diagnostic labels do not affect the original ordered-text exit gate. Record actual search results separately in Preview and Safari, including exact matches, pasted search, page and reader version. Do not upload personal documents. There are no changes to application styles.
