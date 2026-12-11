# How the simulation works

This page explains, in plain language, what happens when you press **Play** or **Run full simulation**:
- how the store's layout is turned into something shoppers can walk through;
- how each simulated shopper decides where to go and when to stop;
- why the simulation still works after you change the layout.

For the formulas, parameter values and their sources, see [MODEL.md](MODEL.md). The engine code is in `frontend/src/sim/`.

> Everything here is a model. The shoppers follow rules built from published research and labelled assumptions, not recordings of real people. Treat the results as a way to compare layouts, not as a forecast of real sales.

---

## The short version

1. The app reads the current layout and builds a **walking map**: where people can walk, how costly each step is, and where every fixture can be reached from.
2. Shoppers **arrive** through the entrance at the scenario's rate. Each one is given a **shopping mission**: quick trip, considered purchase, exploratory or social.
3. On entering, each shopper **picks the categories they came for**. They prefer popular categories and ones that are a short walk away.
4. They **walk** the cheapest route to each one. Every time they walk past a fixture, there is a small chance they **stop unplanned**, unless it is too crowded.
5. They **leave** through the nearest exit. Everything they did is counted per fixture.

Because the walking map is rebuilt from the layout at the start of every run, any layout you can draw can be simulated, and every change you make shows up in the next run.

---

## Step 1 · Turning the layout into a walking map

Nothing about the store is hard-coded. At the start of every run the engine reads the current floor plan and builds:

**A walking grid.** The floor is split into 25 cm squares, and each square is either walkable or blocked.
- **Blocked:** walls, pillars, windows and every shelf, gondola, display, table and counter. Each is made slightly larger (by 20 cm, about half a shoulder width), so shoppers never clip through an edge. An aisle narrower than about half a metre is therefore too tight to walk through.
- **Passable:** doors, entrances and exits cut through the wall they sit in.

**Routes.** Shoppers take the shortest walkable route, around walls and fixtures, then straighten it into straight lines where they can see ahead. Nobody draws where people walk: the walls, fixtures, gondolas and shelves you place decide it, and the footfall heatmap shows where they actually went. (An earlier "walkpath" tool let designers mark preferred paths; it had no measurable effect on the results, and fixtures already define the aisles, so it was removed.)

**Fixtures and their categories.** A merchandising fixture (shelf, gondola, display, table or counter) belongs to the **category of the zone its centre stands in**. **A zone's name does not matter**: it is a label for you. What counts is the category assigned to the zone, and that category's properties: its weight (how often shoppers come for it), its stop multiplier (how often passers-by stop) and its dwell time. Renaming a zone or a category changes nothing in the results. A fixture outside every categorised zone is ignored by shoppers. For each fixture the engine works out:
- its **front**: the walkable floor within 60 cm of it, where a shopper is close enough to look at it;
- its **standing spots**: places in the front, 50 cm apart, where a shopper can stand to browse. They run along the fixture's faces: for shelves and gondolas only the long sides (nobody browses from the ends or corners), for tables and other fixtures every side except the corners;
- a **distance map**: the cheapest route, and its length in metres, from every square in the store to that fixture.

A fixture that cannot be reached from any entrance is flagged as **unreachable**: shoppers never choose it, and the results say so.

**Entrance / exit.** As in most stores, the entrance is also the exit: one object does both. Shoppers enter anywhere across its width and leave by whichever entrance / exit has the cheapest route from where they are. (A separate exit in an older plan still counts as one more way out.)

---

## Step 2 · Who comes in

Shoppers arrive at random moments, at the average rate set on the Scenario page.

The rate is **flat** across the period by default. **"Adjust for location, day and time"** is **off by default**, because its curves and tilts have no source. If a designer turns it on, the rate follows an hourly curve (a lunchtime bump, an evening peak) that depends on the district and the day type.

Each arriving shopper gets:
- a **mission**, drawn from the mission mix exactly as set (18 / 24 / 32 / 26 by default; grocery 69 / 26 / 3 / 2). Only with the adjustments switched on is it tilted for the district, the store setting and the day;
- an **entrance / exit**, chosen by the door's own id and in proportion to its width, so the same shopper uses the same door in any layout that has that door; then a point across its width;
- their own **walking pace**, within ±10 % of their mission's speed;
- for Social shoppers, a **group**, which walks 15 % slower.

If the store already holds the maximum number of shoppers, newcomers wait at the door. The maximum is Singapore's fire-code limit for shops (floor area ÷ 5 m² per person, SCDF Fire Code 2023), unless you type your own number on the Scenario page. Anyone who waits more than 5 minutes gives up and is counted as **balked**.

## Step 3 · The four missions

Every mission is described by two scores:
- **goal orientation (g):** how focused the shopper is on what they came for;
- **engagement (e):** how much time they give each thing they look at.

Everything a shopper does follows from these two scores.

| Mission | Goal g | Engagement e | Walks at | Unplanned stop when passing a fixture | Time at each stop | Extra browsing walks | Comes for |
|---|---|---|---|---|---|---|---|
| Quick Trip | 0.90 | 0.20 | 1.12 m/s | 4.8 % | short (×0.80) | 1 | 1 category |
| Considered Purchase | 0.80 | 0.90 | 1.09 m/s | 7.6 % | long (×1.85) | 1 | 2 categories |
| Exploratory | 0.20 | 0.40 | 0.91 m/s | 24.4 % | medium (×1.10) | 4 | 1 category |
| Social Leisure | 0.25 | 0.90 | 0.93 m/s (0.79 in a group) | 23.0 % | long (×1.85) | 4 | 1 category |

Each mission also has a **crowd tolerance**: the number of people already stopped at a fixture that makes the shopper walk on. It is 3 for Quick, 6 for Considered, 5 for Exploratory and 8 for Social.

## Step 4 · Planning the trip

As soon as they are inside, each shopper **picks the categories they came for**, one at a time and without repeats. A category's chance of being picked is:

```
chance ∝ zone's pull ÷ (walking distance from the entrance) ^ λ
```

- Each **zone is a category**: you draw a zone, name it and describe what is there (e.g. "Discovery zone" with "new arrivals, new equipment"). Zones with the same name count as one. The zone's colour is its colour in the plan and the results.
- The **pull** is a 1–10 score for how strongly the zone draws shoppers in this type of store (1–3 low, 4–6 typical, 7–8 high, 9–10 the main reason people come). It is each zone's own score, not a share, so adding or changing one zone never moves the others; the simulation uses the ratios between zones. The AI estimates it in Design from each zone's name and description and the store type, after searching the web for published evidence (sales shares, shopper surveys, industry reports); each zone's info button lists the pages it cited, with the passage used. The estimate is made deliberately without the location (the location is applied in Scenario, to who comes). You check it in the **Zone demand** step of the Design page, can change any score, and press **Confirm zone demand** before continuing to Scenario. Unreviewed estimates show with a dashed outline; reviewed values with a tick.
- There are no lookup tables for zones or categories: the store type is context for the AI only.
- The **walking distance** is the real route length in metres, around walls and fixtures, not a straight line.
- **λ** says how much distance puts this mission off. Quick shoppers (λ = 0.20) mind distance the most; Exploratory shoppers (λ = 0.03) hardly mind it.

The trip is then the picked categories plus the mission's **browsing walks**, in a shuffled order:
- **A planned category:** the shopper goes to the nearest remaining one. Within it, they pick a fixture (nearer fixtures are likelier) and walk to the nearest free standing spot.
- **A browsing walk:** the shopper heads towards a fixture of a category picked the same way from where they now stand, but has no plan to stop there.

## Step 5 · Walking, noticing and stopping

Shoppers walk their route at their own pace, checking their position every quarter of a metre. Where a route turns round a gondola or shelf end, they swing wide by up to about half a metre, as people do, instead of brushing the corner. Two things happen on the way.

**Passing a fixture.** Each time a shopper steps into a fixture's front, that counts as one **pass**, and they roll once for an **unplanned stop**. The chance is their mission's chance from the table × the category's **stop multiplier** (1 unless an AI suggestion or observed data says otherwise; between 0.5 and 2). There is no roll:
- for the fixture they are heading to as a **planned** stop (they stop there anyway);
- for a fixture they have already stopped at on this trip.

A browsing walk's destination fixture **does** get one roll on arrival, because arriving there is a pass. That is how a browsing walk becomes a stop.

If the roll succeeds but the fixture already holds as many people as this shopper tolerates, they walk on, and it is counted as a **congestion skip**. Otherwise they stop right there, browse, and then carry on along the same route.

**Personal space.** Nobody stands on anyone. Every stop, planned or on impulse, takes a free standing spot in front of the fixture; if the shopper's own place is taken they step to the nearest free one, and if there is no free place to stand the fixture is too crowded and the stop is skipped (a congestion skip). Walkers go round people who are browsing: they step aside (to the left first, as people do in Singapore). If they are still held up after a second, they take another way round, even a longer one, whether they are heading for a fixture or the exit; if there is no other way, the person browsing scoots to another free spot at their fixture. After 3 seconds they squeeze past ("excuse me"). Nobody ever gets stuck. Walkers also drift apart when closer than 70 cm and keep left when meeting head-on. In a very narrow aisle people can still brush past each other, as they do in real stores.

**Arriving at a planned stop.** If the fixture is already at the shopper's crowd tolerance, they skip it (another congestion skip) and move on to the next part of their trip. That visit is lost: they don't wait or come back later (an assumption). Otherwise they browse.

**Groups.** Many people come with someone. Each reason for coming has a share of its people who come in groups and how big those groups are (2 to 4, pairs most often). The number of people per hour and the mix stay as set: a pair counts as two people and arrives as one party. One person leads; the others walk beside them, stop at the same shelf (each needing a free spot, so a group fills a fixture faster), and leave with them. Built-in occasions use stored values for the kind of store (errand, mixed, leisure), with more groups at weekends; your own scenario uses the AI's estimate. Sources: Moussaïd et al. 2010 (55% of people in groups on a working day, 70% on a Saturday, in a shopping street), Zanlungo, Brščić & Kanda 2015 (mall groups average about 2.5, mostly pairs), James 1953.

**How long a stop lasts.** The category's baseline time (30 s, a placeholder, unless set otherwise; the Low and High run variants use the category's low and high dwell if it has them) is multiplied by the mission's dwell factor and a random spread between ×0.67 and ×1.5. A stop made in passing (unplanned) is half as long as one the shopper came for. While they browse, a busy fixture hurries them: with as many people around as they will put up with, the stop lasts 30% less, and proportionally less in between. No stop is shorter than 5 seconds. The dwell heatmap and the time per stop in the results count the time actually spent, so both include these effects. The Stopping map shows browsing only, where shoppers actually stood. Each stop is drawn about a metre wide, so stops spread along a gondola overlap and add up into one warm area: the more stopping around a fixture, the redder. The colours rise quickly at first, so one very busy fixture does not wash out the rest: a fixture with a fifth of the busiest one's browsing still shows almost half-way up the colours. Queueing and paying at the checkout are left off it, because buyers are sent there (the checkout share), not drawn to it; a queue packed into one line would otherwise outshine the fixtures. The walk to the checkout shows on the Walking map like any other walk, and a crowded queue on the Crowding map.

## Step 6 · Paying and leaving

When the trip is done, shoppers who buy walk to a **checkout counter** (every layout needs one) and queue: they pick the counter with the shortest expected time (the walk there plus about a minute for each party already waiting). The queue runs out from the counter along open floor, turning round walls and shelves and keeping clear of the doors. One party pays at a time, taking 30 seconds to 2 minutes (about a minute on average). While waiting, shoppers may look at the shelves beside the line, with the same chance as walking past; that time counts as dwell at those shelves. Then they leave; the others go straight to the exit. The results show the average wait and the longest queue, and warn when people wait over 4 minutes on average (add a counter). Whether someone buys is a random draw at the store's **checkout share**: 60% for errand stores (grocery), 25% for leisure stores (fashion, beauty), 15% for mixed stores (electronics), from published in-store conversion ranges; for a custom store type, the AI's estimate. No Singapore figure is published: Singapore retail guides quote the same general 20–40% for physical stores, and surveys find many Singaporeans browse stores for enjoyment, which fits a modest share for leisure stores. It is the same for every mission, and a group goes if anyone in it buys. This is **not a sales forecast**: it decides who walks to the counter, so the results show how the counter's position changes which zones shoppers pass on the way. 
The shopper then walks to the exit with the cheapest route and leaves. Two safety limits exist; in a normal store neither is ever reached:
- anyone still inside after 2 hours heads out;
- anyone still inside 6 hours after the last arrival is removed and counted as **stuck**.

```mermaid
flowchart LR
  A[Arrives] -->|store full for 5 min| B[Balks]
  A --> C[Enters: picks categories by popularity and distance]
  C --> D{Next part of the trip}
  D -->|planned category| E[Walks to nearest free spot]
  D -->|browsing walk| F[Walks towards a fixture]
  D -->|trip done| X[Walks to exit, leaves]
  E -->|fixture too crowded| D
  E --> G[Browses, then continues]
  G --> D
  F --> D
  E -. passes a fixture .-> H{Stop roll}
  F -. passes a fixture .-> H
  X -. passes a fixture .-> H
  H -->|too crowded| S[Congestion skip, walks on]
  H -->|stops| U[Unplanned stop, then same route]
```

---

## What comes out

For **every fixture**:
- **passes**: how often shoppers walked by;
- **stops**: planned and unplanned, counted separately;
- **congestion skips**;
- **average time per stop**;
- **peak occupancy**: the most people stopped there at once.

These add up to category and store totals. There are also heatmaps of footfall, dwell and crowding: the **mean of all 20 runs**, cell by cell. Live playback animates a single run (one seed) and says so.

**Run full simulation** repeats the day 20 times with different random seeds and reports the average and the range (lowest to highest). The Analysis page reports a difference between two layouts only when it is bigger than that range. Smaller differences could just be chance.

---

## How shoppers react to the layout

The layout affects shoppers in four ways: **distance**, **routes**, **passes** and **crowding**.

| If you… | What changes for shoppers | What you will see in the results |
|---|---|---|
| **Move a category closer to the entrance** | Its walking distance drops, so it is picked more often. The effect is strongest for Quick Trip shoppers, who mind distance most. | More planned stops for that category; shorter paths for quick trips. |
| **Move a category to a far corner** | Picked less often, especially by Quick and Social shoppers. Few routes pass it. | Fewer stops and fewer passes. It may be flagged as **off the shoppers' routes**. |
| **Put an impulse category on the way to a popular one** | Shoppers heading for the popular category pass it on the way. | More passes and unplanned stops for the impulse category. |
| **Add a second fixture for a busy category** | Shoppers spread over both, choosing the nearer one more often. | Fewer congestion skips; lower peak occupancy per fixture. |
| **Narrow an aisle below about half a metre** | It becomes impassable; routes go round. | Longer paths. If nothing else leads there, fixtures become **unreachable**. |
| **Wall off a zone or block its only path** | Its fixtures cannot be reached, so shoppers never pick it. | An **unreachable** warning, and the category's demand goes elsewhere. |
| **Leave a fixture outside every category zone** | Shoppers ignore it. | It does not appear in the fixture results. |
| **Change a display or product presentation** | Nothing, unless observed **fixture attractiveness** is switched on in the scenario. | The model has no notion of displays without real data. |

Some things the model does **not** react to, on purpose:
- **Sight lines.** A shopper notices a fixture only by walking past it, within 60 cm, not by seeing it across the store.
- **Crowds slowing people down.** Crowding only causes skipped stops, and pushes walkers slightly apart.
- **Category weights.** Moving things around never changes how popular a category is, only how easy it is to reach and pass.

---

## When the layout changes: why it still works

**Nothing depends on a particular layout.** The walking grid, routes, fixture fronts, standing spots, distance maps and category assignments are all rebuilt from the current floor plan at the start of every run, from scratch. Moving, adding or deleting walls, fixtures or zones needs no extra setup. You can import a completely different store and run it the same way.

**The rules stay the same; only the geometry changes.** Shoppers still pick categories by popularity and walking distance, take the cheapest route, roll once per pass and skip crowded fixtures. A layout change alters the distances, routes and passes, so the results move for the right reasons.

**Layouts are compared on the same shoppers.** Who arrives, when, through which entrance and with which mission come from a separate random stream that ignores the layout. So with the same seeds, two layouts are visited by exactly the same people. A difference in the results comes from the layout, not from a luckier crowd.

**Old results are marked out of date.** Every layout edit raises the layout version. Saved results record the version they were made with. The Analysis and Simulation pages flag a result as out of date, and the Scenario page shows a notice, until you re-run. Playback restarts automatically when you edit the layout.

**What a layout needs before it can run.** The Simulation page lists anything missing next to the Play button, with a link to fix it:
- at least one **entrance** on walkable floor;
- **category zones**: every category should have a zone, and fixtures stand in those zones. An imported drawing's zone names can become the categories in one click. Otherwise draw a zone over each category's area in Design and type its category in the Inspector (Category zoning);
- every zone **reachable** from the entrance;
- category weights and the mission mix each **adding up to 100 %**.

**What does not carry over automatically.** If you rename, merge or delete categories, check their weights again in the category editor. Observed fixture-attractiveness values belong to individual fixtures, so a new fixture starts at the default (×1).

---

## Where to look next

- [MODEL.md](MODEL.md): every formula, value and source, and which values are still assumptions.
- `frontend/src/sim/engine.ts`: the shopper logic.
- `frontend/src/sim/fixtures.ts`: fixture fronts, standing spots and distance maps.
- `frontend/src/sim/grid.ts`: the walking grid and walking costs.
- `frontend/src/domain/model.ts`: the parameters and their status.
