# The client form

A fixed, fillable form the client fills in once, so the app can pre-fill the simulation inputs. It is read **field by field**: no AI, no OCR, no letters or free-form documents. A short plain sheet of "label value" lines is also accepted (see below). Every value it fills carries a chip saying where it came from.

- **Contract:** `fixtures/client_store/client_form_fields.json` (form id `retailtwin-client-form-v1`, 230 named fields: name, label, kind and dropdown options). The reader, the Word copy and this page all follow it.
- **Blank form:** "Download blank form" on the Scenario page, as a fillable PDF (`GET /api/v1/client-form/blank.pdf`) or an editable Word copy (`/blank.docx`) with the same fields as tagged content controls.
- **Reading:** `POST /api/v1/client-form/read` (PDF or DOCX) → `{formId, values, reading, warnings, error}`. Each value keeps its raw text, page and field label. Code: `backend/app/clientform/` (reader), `frontend/src/domain/clientForm.ts` (applying it; pure), store action `applyClientForm`.

## A plain sheet instead of the form
A PDF or Word file that is not the fillable form is read as a **store sheet** when it has at least two details written one per line, as "label value" (a colon is optional), for example:

```
Location            Orchard Road
Mall Name           313 Somerset
Period              Sale Promotion
Shoppers per day    20000
Quick Trip Customers 20%
```

Code: `backend/app/clientform/text.py` (fixed label patterns, no AI or OCR); it returns the form reader's shape (`formId: "plain-document"`), so the values are applied exactly like the form's, with the same chips (the tooltip names the sheet's own label, e.g. `Shoppers per day`).

| Sheet line (examples) | Fills |
|---|---|
| Location / Nearest MRT (station) / Area | MRT station (close matches: "Orchard Road" → Orchard) |
| Mall (name) / Shopping centre | Store setting: inside a shopping mall |
| Store setting / Site | Store setting (mall, MRT, street, HDB, office, attraction) |
| Store type | Store type (beauty, fashion, electronics, grocery, lifestyle, or other) |
| Opening hours 10am – 10pm | Opening hours |
| Period / Occasion / Event: Festive, Sale, Launch, Normal | The occasion (one scenario) |
| Day: Weekend | Day type |
| Time 15:00 – 19:00 | Time window |
| … per day 2000 (weekday / weekend, or neither = a typical day) | Visitors a day → the crowd |
| … per hour 180 | Visitors an hour |
| Capacity | Most shoppers inside at once |
| Quick trip / Considered / Exploratory / Social … % | The visit mix. Kinds not given share what is left, in the occasion's own proportions (Quick Trip 20% on a sale → 20 / 55 / 14 / 11) |
| … in groups 35%, average group size 2.3 | Who they come with |

Only short lines are read (12 words or fewer, one number or one time range): sentences, as in a letter, are never guessed at, and a file with fewer than two details gets "This is not the Retail Twin client form, and no store details were found in it". Headings ("4. Footfall"), blanks ("—", "N/A") and placeholders ("(mall, level)") are skipped; lines not understood are listed. Zoning plans have no such lines, so on the start-up page they still go to the zoning-plan slot. Test sheets: `fixtures/plain_sheets/` (synthetic; `generate.py`).

## Where to upload it
- **Start-up page:** an optional third file next to the 3D model and the zoning plan. It is applied after the plan is confirmed, so its zone and entrance names can be matched.
- **Scenario page:** "Fill from client form". Once a form has been read the button reads **"Reupload PDF"**, so the form can be swapped at any time. A line under the header sums it up: "N values filled from <file>".

## What the client fills in, and how it is used
| Form section | Fields | Fills | How |
|---|---|---|---|
| Store | MRT station, where the store is, store type (+ Other), opens / closes | Store context: MRT station, store setting, store type, opening hours | MRT names match exactly or closely ("Orchard Road" → Orchard). Store name, address and the zoning-plan reference are shown but have no field in the project yet |
| Entrances (8 rows) | name as on the plan, used by | The plan's openings and escalator landings | Matched by name. Shoppers → Entrance & exit, Staff only → Staff door |
| Zones (24 rows) | name as on the plan, what it sells, brands, share of sales %, browse time, role, notes | The zone and its category | Matched by name, exactly or closely ("Make-up" → Make Up, "Skincare 2" → Skincare (2)). What it sells → description. Brands → the zone's brands, sent to the zone-demand estimate. Share of sales → popularity: **share ÷ largest share × 10** on the 1–10 pull scale. Browse time → dwell; a range "20-30" gives base 25, low 20, high 30 min. Role: Destination / Impulse; Service (no sales share) and Staff only get pull 0, and Staff only zones are closed to shoppers |
| Footfall | visitors per weekday / weekend day, capacity, busiest hours | Every form scenario, or the current scenario when no scenario row is filled | Capacity → most shoppers inside at once. Visitors per day → the crowd for a scenario row that gives no visitors per hour (or for the current scenario when there are no rows): the day's average per open hour (the chip says "worked out from 1,800 a day"). "Adjust for location and time" stays on: the location's hourly pattern makes lunch and evening busier, but the day still totals the client's figure, because the count was taken at the store (the location's volume is not applied again) |
| Visit mix | quick, considered, exploratory, social % | Every form scenario's mix (the current scenario's when no row is filled) | Used as given (not re-adjusted for location or day) |
| Groups | % in groups, average size | Every form scenario | The same share for all four shopper types |
| Scenarios (4 rows) | occasion, day, from / to, visitors per hour, notes | One scenario per filled row | Normal day, Sale, Launch, Festive, Other. Row 1 fills the current scenario (if no form filled it yet) and is active; the scenario picker at the top of the Scenario page switches between them. A row's visitors per hour were counted for its own hours, so that scenario uses them as given, the same every hour ("Adjust for location and time" off; you can turn it on). A row with only the visitors a day keeps it on (see Footfall) |
| Sources | where the numbers come from | Shown in the summary | |

**Zone demand:** a zone whose share came from the form counts as confirmed. The AI estimate runs only for zones without one, receives each zone's description and brands, and re-estimating never overwrites a form value.

**Picking an occasion** on the Scenario page keeps what the form gave: its visit mix, groups and notes stay for every built-in occasion, and so does the crowd worked out from the form's visitors a day (or a sheet's shoppers a day). Describe your own asks the AI for a mix.

## Chips
- **From client form** / **From zoning plan** beside each pre-filled value (Scenario page, Design → Zones and Zone demand). Hovering shows `file · p.N · field label`, e.g. `B1_form.pdf · p.2 · Zone 1: Share of sales %`.
- Editing a value turns its chip into **Your numbers**.
- **Uploading again:** the newest form wins. Its values replace the previous form's; a value the previous form filled and the new one leaves blank goes back to unset. A value you typed is never overwritten.

## What the app refuses or warns about
- **Not the form** (a letter, a zoning plan, any other PDF): "This is not the Retail Twin client form". Nothing is read; the blank form is offered.
- **A flattened copy** (printed to PDF, no fillable fields): "This copy has no fillable fields; send the filled form file".
- **A Word copy whose fields were changed**, or an **unknown form version**: a message, nothing read.
- **Shares or a visit mix that don't add up to 100:** a warning; they are scaled to 100 for the run, and the client's numbers stay visible in the tooltip.
- **A value that isn't a number** ("a few") or a **time window that runs backwards** (20:00 → 12:00): not applied, and listed. "14%" reads as 14.
- **A zone or entrance name that matches nothing** (e.g. "Pop-up"): listed on the Scenario page; you match it to a plan zone from the dropdown, or leave it.
- **A blank field** changes nothing and gets no chip.
