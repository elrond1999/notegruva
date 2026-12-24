# Suggest a set by a secondary header and its part

## docs/spec/batch-ingestion.md

### Suggestions

Replace

> - **The rule** is `suggestSetsForStagedPages` (core, `staging-match.ts`, pure): a page with exactly the same catalog number or store order number as a page of a set (the order number shown as printed, "samme ordrenummer 000049457"), or else whose parsed title, or one of its running titles (*`groupPages`* → *Running titles*), `titlesMatch`es the set's title (`title`, or `ingest_title` before analysis names it) and names no other arranger (`arrangersConflict`). A running title counts only when the parsed title names no set, when the page's running titles match one set, and when its numbers are the set's title's (`sameNumbers`). The catalog number wins over a title, since a medley's part may print a song of the medley as its title. Never a near title, never a copyright line. Several sets fitting equally (two arrangements, an arranger unread) are all named, and the person picks. `groupSuggestions` puts the pages for one set (or one same few sets) together.

With

> - **The rule** is `suggestSetsForStagedPages` (core, `staging-match.ts`, pure): a page with exactly the same catalog number or store order number as a page of a set (the order number shown as printed, "samme ordrenummer 000049457"), or else whose parsed title, or one of its running titles (*`groupPages`* → *Running titles*), `titlesMatch`es the set's title (`title`, or `ingest_title` before analysis names it) and names no other arranger (`arrangersConflict`). A running title counts only when the parsed title names no set, when the page's running titles match one set, and when its numbers are the set's title's (`sameNumbers`). The catalog number wins over a title, since a medley's part may print a song of the medley as its title. Never a near title, never a copyright line. Several sets fitting equally (two arrangements, an arranger unread) are all named, and the person picks. `groupSuggestions` puts the pages for one set (or one same few sets) together.
>
> Only if print identifiers, the parsed title and running titles give no match, try one other header line together with a part. Never override an existing title match by comparing numbers. Require one readable instrument part. Compare at most 12 distinct, trimmed nonempty lines up to 120 characters from the top 22% of the stored OCR, including the raw lines. If line coordinates are unavailable use the first such lines of OCR text. Require exact normalized title equality. A library suffix such as “v2” or “versjon 2” may be absent from the header. Keep numbers in the title itself. Do not cross a stated edition. Ignore the parsed title itself and reject conflicting composer or arranger credits.
>
> The instrument, voice number and part must agree with an assigned or expected voice. Keys and clefs must agree where both are known. Exactly one distinct normalized header may qualify before dismissals. Show all eligible editions of that header together. Respect “Ikke her” and the set the page came from. This match only suggests a set. It never files a page or changes automatic matching by music.

## docs/use-cases.md

### Notegruva also says where waiting pages may belong

Replace

> Nothing moves by itself; a person decides.

With

> When the title reader picked a subtitle, another heading that names the work together with a matching instrument part can also suggest a set. These text suggestions never move a page. A person chooses where it belongs. Clear matches by music can still place pages automatically.
