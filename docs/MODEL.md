# Shopper model (TwinKle)

This page describes how the shopper simulation works, and why. For each decision it gives the source and how strong
that source is. Each parameter is marked as sourced, an assumption or calibrated.

The code is in three places:
- `frontend/src/domain/model.ts`: parameters, sources, derived formulas.
- `frontend/src/sim/`: the engine, replications and sensitivity analysis.
- `backend/app/context/suggest.py`: the AI suggestion of the mix and weights.

The tests are in `frontend/src/test/sim.test.ts`, `simRunner.test.ts`, `analysis.test.ts` and `backend/tests/test_context_suggest.py`.

Keep this page in step with the code. `ENGINE_VERSION` (now **0.18.0**) goes up whenever results would change. 0.5.1: routes keep to walkpaths at bends. 0.6.0: doors chosen by stable id, category stop multiplier, dwell range, location / day tilts off by default. 0.7.0: crowd tolerance grows with fixture length. 0.8.0: a category's pull comes from its zoned floor area by default. 0.9.0: personal space at stops. 0.10.0: blocked walkers detour, browsers make room. 0.10.1: also records distinct shoppers per fixture / category, a per-mission split and every replication's values (no behaviour change). 0.11.0: unplanned stops are shorter than planned ones, and stops end sooner at a crowded fixture. 0.12.0: parties (people who come together arrive, walk, stop and leave together; the people per hour are unchanged), and a stop spot taken earlier in the same step is respected. 0.12.1: where to stand at a fixture: each free spot scores its distance + 3 m for each stranger standing at or walking to a spot within 1.2 m (Hall 1966, social distance) + up to 0.8 m of jitter; the lowest wins. Shoppers spread along a fixture when there is room (test room: browsers within 1 m of another fell from 62% to 3%). 0.13.0: checkout counters (required): shoppers who buy walk to the nearest counter after their trip, pay (30 s) and leave; the walk there passes fixtures like any other walk. 0.16.0: with location and time adjustments on, area arrival volumes and hourly patterns come from LTA station data. 0.16.1: time in a checkout queue or paying counts on the dwell map. 0.17.0: shoppers stand beside a fixture's faces: shelves and gondolas only along their long faces (never the ends or corners), tables and other fixtures on every side but not the corners; a planned stop goes to where the item sits along the fixture (a spot drawn at random) instead of the nearest end; and standing spots are spaced along every face (a fixed lattice could leave one side of a gondola without any). 0.17.2: checkout queueing and paying come off the dwell grid (no behaviour change; see Grids). 0.18.0: walkers pass corners with room: every bend of a smoothed route, which always sits at an obstacle's corner, is nudged up to 0.45 m into the open (or 66% / 33% of that where the aisle is tight), as long as both legs stay walkable and on the same kind of floor. Before, every route turning at a gondola end went through the same corner cell (test room: 14.5% of all footfall within 0.5 m of a gondola corner, now about 10%). An assumption.

> **Status of the evidence.** Nothing in the model is a measurement of a real store. Every parameter carries a status:
>
> - **sourced**: the value comes from a cited study.
> - **assumption**: the value is chosen. A citation may support the *direction* or the *form*, but not the number.
> - **calibrated** (for a category's multiplier: **observed**): the user has replaced the value with one from their own data. The note says which data.
> - **ai-suggested**: an accepted AI suggestion: an editable hypothesis, not data.
>
> The Scenario page shows these as badges. A saved result records the full parameter set it used, and the Analysis page says how many of each status the run relied on.

## 1. Decisions and their sources

| # | Decision | Choice | Source | Strength |
|---|---|---|---|---|
| D1 | How shoppers differ | By **shopping mission** only: quick trip, considered purchase, exploratory, social. No demographics, seniors or emotional state. | Babin, Darden & Griffin 1994 (utilitarian vs hedonic shopping value) | Moderate for the two axes; the four-way split is a design choice |
| D2 | What drives behaviour | Two numbers per mission: **goal orientation g** (utilitarian) and **engagement e** (hedonic). Every behaviour is derived from g and e. | Babin et al. 1994 | Moderate for the axes; **the g and e values are assumptions** |
| D3 | Default mission mix | 18 / 24 / 32 / 26 (grocery 69 / 26 / 3 / 2) | Williams, Slama & Rogers 1985: 58% recreational shoppers (browsing + social), 42% the rest (Bellenger & Korgaonkar 1980: 69%, inflated by mall sampling). Grocery: Bell, Corsten & Knox 2011, 3,014 supermarket trips (fill-in 43%, major 26%, meals 15%, immediate 11%, offers 3%). Occasions shift the mix in the direction of Arnold & Reynolds 2003 (value, adventure / idea, role shopping) | **Moderate** for the 58 / 42 split and the grocery trip goals; the split inside each pair (kept from the earlier mix) and the size of each occasion's shift are judgements |
| D4 | Choice of planned categories | Huff form: P ∝ attraction / distance^λ, drawn without replacement. **Attraction = the category's share of zoned floor area** (default), measured from the layout; or the popularity percentages if the designer switches to them | Huff 1963 (floor space as a destination's attractiveness) | Strong for the form and for floor space as attraction; **λ per mission is an assumption** |
| D4b | What makes an area attractive | The **category** assigned to a zone: its weight (Huff draw), stop multiplier and dwell. Zone, fixture and category **names are labels only**; the engine never reads them, and renaming does not mark results out of date | Design rule (tested: renaming everything gives an identical result) | — |
| D5 | Distance in the choice | **Path distance** along the least-cost route, not straight-line | Design decision (walls make straight-line distance misleading) | — |
| D6 | Route choice | Shortest walkable path on the walking grid, around walls and fixtures. No designer-drawn walkpaths: the fixtures define the aisles (walkpaths were removed after preferred paths showed no effect beyond seed noise on the sample store) | — | Design decision |
| D7 | Unplanned stops | One stop roll per pass of a fixture's front; chance = 0.30 − 0.28 g | Inman, Ferraro & Winer 2004 (unplanned buying falls as trips become goal-directed) | Weak (working paper) for the direction; **0.30 and 0.28 are assumptions** |
| D8c | Parties | Each mission has a share of its **people** who come with someone and an average size for those groups (2–4). Each arriving party draws its size by probability: P(alone) = a·m / (1 − a + a·m) for alone-share a and group mean m; sizes 2–4 fall off geometrically (pairs most common). Parties arrive at people rate × Σ(share / mean size) / Σ share, so people per hour and the mix in people are unchanged. One member leads (draws targets, rolls stops, decides when to leave); companions walk beside or just behind, stop at free spots of the same fixture until the leader moves on, count towards crowding (a party needs room for all), and walk out when the leader leaves. Built-in values: per occasion × kind of store (errand ×0.4, mixed ×1, leisure ×1.4 on the share), × 70/55 at weekends, then the whole store capped at 55% on weekdays and 70% at weekends (every mission's share scaled down together); Custom: the AI's estimate | Moussaïd et al. 2010 (55% / 70% in groups, working day / Saturday, shopping street; groups of 2–4 most frequent; abreast, slower when larger); Zanlungo, Brščić & Kanda 2015 (ATC mall: about 2.5 per group, pairs about 5.5× threes); James 1953 (truncated Poisson) | Strong for the overall shares and sizes; **the split by mission, the store-kind factors and occasion changes are judgements**; their direction follows Arnold & Reynolds 2003 (social shopping; role shopping for others) and Bell, Corsten & Knox 2011 (errand stores serve fill-in and immediate-need trips); the cap keeps the store-wide share inside what was measured |
| D8b | Stop length | An **unplanned** stop (caught the eye in passing) lasts 0.5 × a planned stop at the same zone. A stop at a **crowded** fixture ends sooner: up to 30% shorter when the fixture holds the shopper's crowd tolerance, proportionally in between, never under the 5 s minimum. Both are re-checked each step, so the heatmap and per-fixture times record the time actually spent | Inman, Ferraro & Winer 2004 (unplanned stops are reactions to in-store cues); Harrell, Hutt & Anderson 1980 and Eroglu & Machleit 1990 (crowded shoppers shorten their shopping) | Moderate for the direction; **0.5 and 30% are assumptions** (Advanced settings: Unplanned stop length, Shorter stays when crowded) |
| D8 | Crowding | A shopper skips a stop when the fixture already holds their crowd tolerance (3 / 6 / 5 / 8 people), × max(1, fixture length / 2.4 m) so a long run holds more than one bay: occupancy ≥ tolerance × that factor, the same check on a pass and at a planned stop. A skipped **planned** target is dropped (a lost visit), with no waiting or return | Eroglu & Machleit 1990 (crowding reduces approach; tolerance depends on motive) | Moderate for the mechanism; **tolerances and the dropped target are assumptions** |
| D9 | Walking speed | 1.0 × (0.85 + 0.3 g) m/s, ±10 % per shopper | Bohannon & Andrews 2011 (normal gait 1.2–1.4 m/s) as an anchor | Strong source, but **1.0 m/s and the g-scaling are assumptions** (set lower for in-store walking) |
| D10 | Groups | Social shoppers walk in groups, 15 % slower | Zanlungo, Ikeda & Kanda 2014 (groups slower in a mall) | Moderate (sourced; check the exact figure) |
| D11 | Dwell | max(5 s, category baseline × (0.5 + 1.5 e) × R), R log-uniform on [1/1.5, 1.5] | Babin et al. 1994 (direction: engaged shoppers browse longer) | **Baselines, multiplier and spread are assumptions** |
| D12 | Fixture attractiveness | Optional per-fixture multiplier, default 1, **off by default**, filled only from observed data | — | Not used until there is data |
| D12b | Category stop multiplier | Per category, scales the stop chance per pass; 0.5–2, default 1 (neutral). Status assumption (default), ai-suggested or observed | — | Neutral until accepted or observed |
| D17 | Checkout | Every layout has at least one **checkout counter** (a fixture of its own kind, not merchandise: nobody browses it). After their trip, a party that buys walks to the counter with the shortest expected time (walk + about a minute per party already queueing) and joins its **queue**: a line of places 0.5 m apart running out from the counter's side with more room, turning round walls and fixtures, never within 1 m of an entrance / exit (16 places; anyone further back waits on free floor near the end). One party pays at a time per counter, for 30 s–2 min (log-uniform, about a minute; NACS 2023, Retail Dive 2018). Moving up to a place beside a fixture is a pass with the usual unplanned-stop chance; a look is an unplanned stop made without leaving the line and lasts while they stand there (dwell). Results: people and parties who paid, average and longest wait, longest queue, per counter; a warning when the average wait is over 4 min (RetailWire 2008). The walk to the counter passes fixtures and can lead to unplanned stops like any other. Nobody leaves a long queue (assumption). Each person buys with the store's **checkout share**, whatever their mission; a party goes if anyone in it buys: 1 − (1 − share)^size, one draw per party from the arrivals stream (so layouts compare on the same buyers). Built-in share by kind of store: errand 60%, leisure 25%, mixed 15%; a custom store type uses the AI's estimate (Design). **Not a sales figure**: it only decides who walks to the counter | Published in-store conversion ranges from people-counting and retail-analytics vendors (Shopify, TruRating, T-ROC, Bumbee Labs, 2024–2026): grocery about 40–75%, fashion about 15–35%, electronics and furniture about 8–20%. No Singapore figure is published: Shopify Singapore quotes the same general 20–40%, and Sensormatic 2022 (300 adults in Singapore) found about 3 in 4 like walking through physical stores (much browsing, consistent with a modest leisure share) | Weak (vendor figures that disagree); **the three shares, the pay time and the queue geometry are assumptions** inside those ranges |
| D13 | Replications | 20 seeds per run; report mean and range; do not report differences smaller than the range | Sargent 2013 (verification and validation of simulation models) | Strong (method) |
| D14 | Robustness | Sensitivity mode: each assumed parameter ±25 %, check whether rankings change | Sargent 2013 | Strong (method) |
| D15 | Mix and weights from AI | An LLM may suggest the mix and category weights (with ranges), never behaviour values; stored as an editable hypothesis | — | A hypothesis to replace with measured counts |
| D16 | Density slowdown | Not implemented yet (optional later) | Seyfried et al. 2005 (fundamental diagram) | — |

## 2. Missions

| Mission | g | e | Stop chance per pass | Speed (m/s) | Dwell × | Browsing legs | Decay λ | Crowd tolerance | Planned targets | In groups |
|---|---|---|---|---|---|---|---|---|---|---|
| Quick Trip | 0.90 | 0.20 | 4.8 % | 1.12 | 0.80 | 1 | 0.20 | 3 | 1 | 0 % |
| Considered Purchase | 0.80 | 0.90 | 7.6 % | 1.09 | 1.85 | 1 | 0.10 | 6 | 2 | 0 % |
| Exploratory | 0.20 | 0.40 | 24.4 % | 0.91 | 1.10 | 4 | 0.03 | 5 | 1 | 0 % |
| Social Leisure | 0.25 | 0.90 | 23.0 % | 0.925 (0.79 in a group) | 1.85 | 4 | 0.15 | 8 | 1 | 100 % |

The derived columns follow from:

```
stop chance per pass = max(0, 0.30 − 0.28 · g)
speed                = 1.0 · (0.85 + 0.3 · g) m/s  × U(0.9, 1.1) per shopper  × (1 − 0.15 if in a group)
dwell multiplier     = 0.5 + 1.5 · e
browsing legs        = round-half-up(5 · (1 − g))         e.g. quick: 5 × 0.1 = 0.5 → 1
dwell per stop       = max(5 s, baseline(category) · dwell multiplier · (planned ? 1 : 0.5) · R),  R log-uniform on [1/1.5, 1.5]
                       while browsing, the stay runs down 1 / (1 − 0.3 · crowd) times as fast, crowd = others at the fixture /
                       (tolerance − 1), capped at 1: at a full fixture a stop lasts 30% less. Never under 5 s.
```

`round-half-up` tolerates floating-point error. In IEEE doubles, 5 × (1 − 0.9) is 0.49999999999999994, and it must still round to 1.

## 3. A shopper's trip

1. **Arrival.** Arrivals form a Poisson process at the scenario's flat rate. Only if the designer turns on the location, day and time-of-day adjustments (off by default, §7a) do they follow hour-by-hour rates. Each arrival gets:
   - a mission, drawn from the mix (exactly as set: 18/24/32/26 by default; grocery 69/26/3/2);
   - an entrance: one uniform number mapped to the entrances **sorted by their stable id**, each taking a share proportional to its width, so the same shopper uses the same door in every layout that has that door (if the set of doors changes, the assignment may change); then a point across its width;
   - a pace factor;
   - a group flag.

   All of these come from a separate *arrivals* random stream with a fixed number of draws per shopper. So the same seed brings the same shoppers through the door on any layout and with any behaviour parameters, and comparisons are on matched demand.
2. **Entrance queue.** If the store holds `maxConcurrent` shoppers, arrivals queue. A shopper who waits more than 300 s balks. (300 s is an assumption.) By default `maxConcurrent` is the fire-code occupant load: floor area inside the walls ÷ 5 m² per person (SCDF Fire Code 2023, Table 1.4B, shop / showroom / department store / supermarket), so the 24 × 16 m sample store holds 76. The designer can type their own number on the Scenario page instead.
3. **Planned targets.** On entry the shopper draws `targets(mission)` categories, without replacement. Each draw has probability

   ```
   P(c) ∝ W(c) / max(1 m, d(c))^λ(mission)
   ```

   - W(c) is the category's attraction: its **popularity**, the AI's estimate made on the Design page from the category, store type, location and the designer's own information, checked and confirmed by the designer before Scenario (assumption, labelled ai-suggested; values the designer types are kept). A category with no reachable fixture is never drawn. (The engine still supports the earlier zoned-floor-area basis, Huff 1963, but the app no longer offers it.)
   - d(c) is the **walking distance in metres along the least-cost route** from the entrance to the category's nearest reachable fixture.
   - The **1 m floor** (`MIN_DRAW_DISTANCE`) is a numerical safeguard: it caps the pull of a category right beside the shopper, which would otherwise be infinite. Status: assumption.
   - A category with no reachable fixture is never drawn.

   *Open question: confirm that this is the Huff form used in Michelle's logic (weight ÷ distance^λ, rather than, for example, an exponential decay).*
4. **Trip order.** The trip is the planned targets plus `browsing legs`, shuffled.
   - On a **target** step, the shopper goes to the nearest remaining target category (by path distance).
   - On a **browsing leg**, they walk towards a category drawn by the same Huff weights from where they stand, with replacement. A leg has no planned stop.
   - In both cases the fixture within the category is drawn by Huff over that category's fixtures, with the same distance exponent λ. The attraction is 1, or the observed multiplier when that is turned on. This is deliberate, not nearest-fixture: nearest-fixture would send everyone to one fixture and make a second fixture useless until it fills, while the design rule is that an extra fixture spreads the load.
   - After the last step the shopper heads for the exit with the cheapest route.

   *Assumptions introduced here: the target counts (1 / 2 / 1 / 1; grocery 2 / 4 / 1 / 1, below), the shuffled order, nearest-first visiting, and Huff-drawn browsing legs.*

   **Grocery trip sizes** (`GROCERY_TARGETS` in `domain/model.ts`). In a grocery store the quick mission stands for fill-in, meal and immediate-need trips and the considered mission for the major (stock-up) trip. Unilever's trip research (Chief Marketer, 2005) gives supermarket basket sizes: a few items 3.5, a meal 4.8, fill-in 9.1, stock-up 16.2 items. Weighted by the grocery trip shares (fill-in 43, meals 15, immediate 11), a quick-mission trip buys about 7.3 items and a stock-up 2.2 times that, so planned categories are 2 (quick) and 4 (stock-up) instead of 1 and 2. The item counts are industry figures (weak; no published sample size); turning items into categories is an assumption. They follow the store type like the built-in mix: a value the designer set is kept. On the sample store set as a grocery (120 shoppers an hour, 3 seeds) the average category is walked past by 71% of shoppers instead of 53%, and a stock-up shopper walks 82 m instead of 64 m.
5. **Movement.** Routes are shortest paths (A\*) on a 0.25 m walking grid around walls and fixtures, then straightened along lines of sight. Every walkable cell costs the same per metre.

   *Walkpaths removed.* Designers could once draw preferred / restricted / blocked walkpaths (cost 1 / 3 / wall against 1.5 elsewhere). On the sample store, removing its preferred paths changed the fixture ranking no more than changing the random seed (Spearman 0.85 either way; passes changed by a median 8 % against 6 % from seed noise), and fixtures already define the aisles, so the tool was removed (schema v8 drops saved paths with a note). The engine still accepts walkpaths in its input; with none, `offPathCost` has no effect and is left out of the sensitivity check.
   **Personal space (engine 0.9.0; assumptions).** A body is 0.2 m in radius, so two people closer than 0.4 m (BODY_GAP) overlap.
   - *Stops take a free spot.* Every stop, planned or unplanned, stands on a free standing spot of the fixture (about 0.5 m apart, beside a face: the long faces of shelves and gondolas, every side of other fixtures, never a corner) that is clear of everyone. A shopper who comes into range at an end or corner steps to a free face spot within 2.5 m first. If the shopper's own place is taken, they step to the nearest free spot within 1.2 m in sight; if there is none, there is no room to browse and the stop is a **congestion skip** (planned: the target is dropped, as in D8).
   - *Walkers go round people standing still* (browsing, or paused behind someone): a walker does not step within 0.4 m of them unless moving away. It sidesteps (left first, 0.3 or 0.5 m) onto clear floor that still sees its next waypoint. Held up for 1 s, it re-plans **another way round** everyone standing still (a longer route is fine, up to 3 × the remaining route + 15 m), to its fixture or to the exit; if there is none, the person browsing in the way **scoots** to another free spot of their fixture, away from the walker's line, and keeps browsing. Held up for 3 s, it **squeezes past** that person ("excuse me") until clear of them. A hold-up only ends after a whole unblocked step. Arriving at one's own spot never waits. Engine 0.10.0: on a crowded test room and the sample store at 300 / h, no walker stands still for more than 3.5 s (before: up to 35–50 s).
   - *Separation:* walkers drift apart within 0.7 m (0.8 m/s, at most 0.15 m per step), twice as hard from someone standing still, and keep left when meeting head-on (Singapore).
   - *Passes:* stepping back into a fixture's front within 3 s of leaving it is the same pass (no new pass or roll), so nudges at a front's edge do not create passes; stepping onto one's stop spot is not a pass.

   This can delay a walker briefly where someone browses in a narrow aisle: a local hold-up, not a general density-speed rule (Seyfried et al. 2005 is still not modelled). Measured on the sample store at 300 shoppers / h: moments with any two people overlapping fell from 12.5 % to 7.1 %, and stopped-on-stopped from hundreds to none; walker pairs brush past slightly more (0.9 % against 0.6 % of walker-moments) because sidestepping funnels walkers in aisles. Average path +4 to 9 %.
6. **Passes and unplanned stops.** A fixture's **front** is every walkable cell within 0.6 m of it. Each time a shopper walks into a fixture's front, that is one **pass** and one **stop roll** with the mission's stop chance (× the fixture multiplier, if on). There is no roll:
   - for the fixture of the planned target being walked to (the shopper stops there anyway);
   - for a fixture already stopped at this trip;
   - after a timeout.

   A browsing walk's destination fixture gets one roll on arrival, because it is a pass. Only planned stops are exempt. (Without that roll, browsing walks would only produce stops on the way, which would make them meaningless.) The chance is the mission's stop chance × the **category stop multiplier** (default 1) × the fixture multiplier if on, capped at 1. If the roll succeeds but the fixture already holds the shopper's crowd tolerance (× its length factor, see below), the stop is **skipped and counted as a congestion skip**. Otherwise the shopper stops where they stand if that is beside a face (else at the nearest free face spot), then continues the same route.
   **Length factor.** A fixture's tolerance is multiplied by max(1, length / 2.4 m), length being its longer side. Every catalogue fixture is at most 2.4 m, so they are unaffected; a 6.4 m gondola run (for example 14 SketchUp units merged on import) holds 2.67× as many. 2.4 m is an assumption.
7. **Planned stops.** At a planned target, what the shopper came for sits at a random standing spot along the fixture's faces; they stand at the free spot nearest it (preferring ones with nobody close by), so stops spread along the shelves rather than bunching at the end nearest the shopper. *Assumption:* items are spread evenly along the faces; gondola ends are not browsed (no endcaps). If the fixture already holds their tolerance, they skip it (congestion skip) and move on. *Assumption:* the target is dropped, so a skip is a lost visit; there is no waiting and no return visit (see §10).
8. **Dwell.** Every stop, planned or unplanned, lasts `max(5 s, baseline × multiplier × R)`.
   - The baseline is per category, 30 s by default (a placeholder; set in the category editor). A category can carry an optional **low / high** dwell; the Low and High run variants use those ends, Base uses the baseline.
9. **Safety limits.** These are assumptions; in a normal store they never trigger:
   - a shopper inside for more than 2 h heads for the exit (timeout);
   - anyone still inside 6 h after arrivals stop is removed (stuck).

## 4. Fixture attractiveness

`FloorPlanObject.attractiveness` is an **observed** multiplier per merchandising fixture, set in the Design inspector. The default is 1. Fill it only from data, for example this fixture's stop rate divided by the store average from video.

It is used only when the scenario turns on *Use observed fixture attractiveness*, which is off by default. When on, it scales:
- the fixture's stop chance (capped at 1);
- its pull in the Huff draw among the category's fixtures.

With it off, the model represents routes, distance and crowding only. So the Analysis page makes no claim about displays or products.

## 5. Output

**Per fixture:**
- passes;
- planned and unplanned stops;
- congestion skips;
- mean dwell per stop;
- peak occupancy (most shoppers stopped there at once);
- whether the fixture is reachable at all.

**Per category:**
- target draws;
- planned stops, unplanned stops and all stops;
- passes;
- congestion skips;
- reach (% of shoppers who stopped there);
- share of all stops;
- unplanned stops per pass.

**Per mission:** time in store, stops and unplanned stops per shopper, path length.

**Exposure and the per-mission split (0.10.1).** Each shopper remembers every fixture and category they walked past and is counted once when they leave:
- per fixture: `shoppersPassed` (distinct shoppers who passed it);
- per category: `shoppersPassed` and `passedPct` (% of visitors who walked past any of its fixtures). Exposure is a layout result; `reachPct` (stopped there) also depends on the category weights;
- `byMission`: passes, planned and unplanned stops, distinct shoppers and congestion skips per fixture, and passes, stops, shoppers passed and shoppers stopped per category, for each mission. The split adds up to the totals.

**Grids** (0.5 m): the **mean over all replications** of a full run, cell by cell (the range per fixture is in the fixture table). Live playback shows one seed and is labelled *single run*; a result saved from playback holds that run only.
- footfall: entries into the cell;
- dwell: seconds browsing in the cell (looks from a checkout queue included). Queueing and paying are not: buyers are sent to the checkout by the checkout share, not drawn to it, so it would outshine what shoppers chose to stop at (0.16.1–0.17.0 included them);
- congestion: shopper-seconds in the cell while sharing a 1 m² cell with someone;

The **Stopping map** draws the dwell grid with a wider blur than the other maps (Gaussian sigma 2.4 cells, about 1.2 m, against 1.6 cells): each stop is still where the shopper stood, but drawn about a metre wide, so stops spread along a gondola overlap and add up into one area, as a queue's do. So that one very busy fixture does not wash out the rest, colours are capped at the 97th percentile and follow the square root (gamma 0.5): a fixture with a fifth of the busiest one's browsing still shows almost half-way up the colours. The **Walking map** uses the same forgiving scale (97th percentile, square root) with the usual 1.6-cell smoothing, so side aisles with steady traffic show, not only the main route from the door. The Crowding map keeps the plain scale (99th percentile, linear), so only real hotspots stand out. Results from older engines draw the dwell grid instead.

`meta` records:
- the engine version, scenario, layout version and seed;
- the mix and weights as used (after the variant);
- the full parameter set with statuses and notes;
- each category's dwell baseline;
- the fixture-attractiveness switch;
- the constants.

**Replications.** *Run full simulation* runs 20 seeds by default (the scenario seed and the 19 after it). The saved result is the first seed's full run, plus `ensemble`: the mean, min and max over all seeds of every KPI, fixture and category figure, the per-mission KPIs and split (means, to 0.1), and `perSeed`: each replication's value of the KPIs, per-mission KPIs, fixture stops / unplanned stops / shoppers passed and category stops / exposure / reach / share, in seed order. `perSeed` allows consistency statements such as "higher in 17 of 20 replications".

**Reporting rule.** A difference between two runs is reported only when it is at least as large as the larger of the two ranges (max − min over replications). Smaller differences show as "in range". A single-seed result (from playback) has no range, so its differences are never reported. Design notes follow the same rule:
- a demand gap is noted only when every replication is on the same side of the demand share;
- a crowding note only when every replication had congestion skips at that fixture;
- a "cold fixture" note only when every replication stays below a quarter of the median passes.

## 6. Sensitivity mode

On the Simulation page, *Run sensitivity* scales each **family** of assumed parameters by −25 % and +25 %, one family at a time. A family is one of:
- a global parameter;
- one mission parameter across all four missions;
- all category dwell baselines.

Every variant runs on the same seeds as the base (common random numbers), 5 by default.

For each variant it reports:
- the Spearman rank correlation of fixture stops with the base;
- whether the top 3 fixtures and the category order are the same.

A family counts as **changed** if ρ < 0.9, the top 3 changed, or the category order changed.

Values are clamped to their valid range, and counts (tolerance, targets) round to whole numbers. Some families therefore barely move: for example, 1 target × 0.75 still rounds to 1. Sourced and calibrated parameters are not varied.

Layout conclusions that depend on fixture order should not be drawn while a family that changes the ranking is still an assumption.

## 7. Where the mix and weights come from: lookup tables first, AI on request

| Input | Built-in choice | Custom choice |
|---|---|---|
| Mission mix | **Lookup table** per scenario type (normal, promo, collab, festive; `SCENARIO_PRESETS` in `domain/missions.ts`). Every mission share has a one-line reason shown under it. | **Custom scenario**: the user describes it, and the AI suggests a mix (`POST /api/v1/scenario/suggest-mix`). |
| Category weights | **Lookup table** per retail type (`RETAIL_TYPES` in `domain/categories.ts`). Each category has a weight, a role (destination / impulse) and a one-line reason shown in Store Context. | **Custom categories**, meaning added or renamed ones, or the Other / Custom store type: the AI suggests weights (`POST /api/v1/context/suggest-weights`). Weights are relative, so it weighs the whole set together. |
| Location, day, time of day | **Area and day tables** (§7a) adjust the volume, the hourly pattern and the mix at run time. | — |

The table values are reasoned assumptions with written justifications. They are not measurements; replace them with sales, footfall or exit-survey counts when available.

**Suggest from context (one button).** In the Context section, *Suggest from context* sends the store type, location, setting, opening hours and categories (`POST /api/v1/context/suggest`) and gets back, each with low / base / high:
- the mission mix;
- per category: weight, destination or impulse, dwell in seconds (5–600), stop multiplier (0.5–2), sources (unverified), confidence;
- arrivals per open hour (1–5000).

The designer ticks which parts to apply. Applied values are labelled **ai-suggested** and stay editable. Nothing is called during a run, or when the layout or fixtures change. The event-description helper on a *Custom scenario* (`POST /api/v1/scenario/suggest-mix`) stays: it suggests a mix from the event description, without location.

**Location is counted once.** The location / day tilts are off by default (§7a), so the context call may use the location. Turning the tilts on does not count it twice: an AI mix is used as is, without the location, setting and day tilts.

**The AI calls**
- Both call Claude (`claude-opus-5-5`) with server-side refusal fallbacks and a strict JSON schema.
- The key comes from `ANTHROPIC_API_KEY` in the backend's environment and never reaches the front end.
- The AI never suggests behaviour values (speed, stop chance, dwell, tolerance).

**What the backend checks**
- Mix: bases are integers summing to 100, and every range is ordered (low ≤ base ≤ high).
- Weights: they sum to 100; every requested category appears exactly once, spelled as requested; a missing one gets the mean weight and says so.
- Sources the model reports are shown as unverified.

**Fallback.** Any failure returns labelled defaults, `default-fallback`, with the reason:
- for the mix, the normal-day mix 18/24/32/26 (grocery 69/26/3/2);
- for weights, equal weights.

Ranges are ±25 % (an assumption). The front end applies the same fallbacks if it cannot reach the backend.

**Storage.** An applied suggestion is saved for reproducibility: the mix on its scenario, the weights on the Store Context.

**Variants.** A scenario's *Run inputs* choose **low**, **base** or **high**. The run uses that end of each range, renormalised to 100. Caveat: if every value moves by the same proportion, normalising cancels it out.

## 7a. Location, day type and time of day (arrivals and mix over the day)

How many shoppers arrive, when, and with which missions. The code is in `domain/demand.ts`. **Arrival volumes and hourly patterns per area are measured** from LTA DataMall *Passenger Volume by Train Stations* (the latest three published months; 146 MRT stations). **They stay current on their own:** with `LTA_ACCOUNT_KEY` in `backend/.env`, the backend checks LTA at startup and every 12 hours and downloads a newly published month (LTA publishes each month by the 15th of the next; `backend/app/lta/station_volume.py`, cached in `backend/data/`). The app asks the backend for it when it opens (`GET /api/v1/lta/station-volume`) and otherwise uses the snapshot bundled in `frontend/src/domain/ltaStationVolume.json`; areas are worked out in `frontend/src/domain/ltaDerive.ts`. Refresh the snapshot with `python -m app.lta.station_volume --snapshot ../frontend/src/domain/ltaStationVolume.json` (from `backend/`). The months used are part of a run's demand signature, so results made with older months are marked out of date. People arriving in an area = tap-outs at its stations; volume = average daily tap-outs per station between 10:00 and 22:00, relative to the average station on a weekday; the hourly pattern is the stations' tap-outs per hour. Station arrivals are a *proxy* for footfall: they include commuters and, at interchanges, people changing to buses, and miss people who come by car, bus or on foot. **The mix tilts are reasoned assumptions**, with public sources for their direction where they exist. Each area type and day type carries a written justification that the app shows next to the input. Public facts are cited where they support the reasoning; everything else is marked as a reasoned assumption. **This mode is OFF by default** (the mix tilts are not measured): a scenario gets flat arrivals and the mix exactly as set. The designer can switch it on ("Adjust for location, day and time") to explore. In that case the engine takes its original code path and reproduces earlier results exactly.

**Starting shoppers an hour** (before the area and the hour of day; code `domain/baseRate.ts`). The reference is measured from Singapore mall traffic: Frasers Centrepoint Trust's shopper visits ÷ leases ÷ 12 opening hours a day (Causeway Point 27.3 M / 225, Hougang Mall 10.9 M / 92, both about 27 visitors per store an hour) × stores entered per mall trip (ICSC 1.3 to Wharton / Verde Group 5; midpoint 3.15) ≈ **85 an hour** for an average mall store on a normal day. The average store in those malls is about **170 m²** (net lettable area ÷ leases: Causeway Point 38,999 m² / 225, Hougang Mall 15,395 m² / 92; FCT mall profiles). Each store setting steps from it by a judgement, with sources for the direction:

| Setting | Normal day | Why | Data minimum (a check) |
|---|---|---|---|
| Shopping mall, Other | 85 | The reference | |
| Tourist attraction or airport | 90 | Visitors with time, buying on impulse (Crawford & Melewar 2003; Omar & Kent 2001) | ≥ 48: Changi's 70 M passengers ÷ about 700 outlets, before Jewel's non-flying visitors |
| MRT station | 80 | Many pass, but commuters are in a hurry (Iyer 1989; Network Rail) | ≥ 6: about 240,000 passages an hour through SMRT stations (LTA) ÷ 860 units (SMRT 2017) × 40% buying at least fortnightly (Network Rail, UK) |
| Neighbourhood centre (HDB) | 80 | A 400 m catchment of 5,000–6,000 households (NUS CDE), everyday errands | ≥ 5: 3.2 M HDB residents (HDB; SingStat), 7 in 10 visiting weekly, ÷ 15,200 heartland shops (HDB 2022) |
| Office building | 75 | Weekday trade from the building's workers in short breaks (Iyer 1989; Deliveroo for Work 2025: 32% take a full lunch hour) | |
| Street front | 85 | The same as a mall: shoppers judge shopping streets and malls alike (Teller 2008); no mix tilt either | |

A busy day (sale, launch, festive) is × 1.6 (rounded to 5): ShopperTrak expected the year's busiest Saturday 63% above an average Saturday, so 1.6 is a ceiling; UK pre-Christmas weeks rose only 4–11% week on week (Springboard, Sensormatic). A quiet day × ⅓ is a judgement (no built-in occasion uses it). A built-in starting crowd follows the store setting when it changes, when a scenario is added and when an older save opens (the old defaults were 30 / 90 / 180 with no source); a crowd typed, counted, AI-suggested or from a client form is never changed. The client's door counts replace all of this.

**Area type.** Detected from the MRT station and overridable in Store Context.

**Store size** (`sizeFactor` in `domain/baseRate.ts`). The 85 is for an average 170 m² unit, so a built-in or typed crowd is scaled by (floor area inside the walls ÷ 170 m²)^0.5, kept within ×0.5 to ×3: a store four times the size gets twice the shoppers. Bigger stores draw more people but not in proportion; the exponent and limits are judgements (assumptions). It applies with location and time on or off. The client's counts and the AI's estimate already describe the store, so they are not scaled.

**Location volume** (`domain/ltaDerive.ts`). The reference malls sit on Woodlands and Hougang stations, so the 85 already includes their stations' traffic. Station arrivals are therefore measured **against those two stations** (their weekday average), not against the average station, so an area as busy as theirs is ×1 and is not counted again. Station traffic overstates shop traffic (interchange transfers, commuters, and more shops sharing a busier crowd), so shoppers change by the **square root** of the station ratio (`LOCATION_ELASTICITY` 0.5, a judgement): 4× the station traffic gives 2× the shoppers. When an MRT station is picked (and the area is not overridden), **that station's own figure** is used; otherwise the area's average. Before 2026-12 the ratio was against the average station and not softened (a 100 m² shop near Tampines got about 2,900 shoppers on a normal weekday; now about 860). The visitor numbers are one family in the sensitivity check (§6) unless the client counted them or the AI estimated them.

| Area | Example stations | Shoppers × weekday / weekend (station ratio, softened) | Mix tilt (quick, considered, exploratory, social) | Basis |
|---|---|---|---|---|
| Shopping belt | Orchard, Somerset, Dhoby Ghaut, Bugis, City Hall | 0.75 / 0.85 (LTA; the area average includes quieter stations such as Promenade and Bras Basah; Orchard station alone is 1.11 / 1.28) | 0.75, 1.15, 1.35, 1.25 | STB describes the Orchard–Somerset belt as Singapore's retail heart, a destination for tourists and locals. Destination and comparison shopping. Spending power is represented as more *considered* trips, because the model has no income dimension. |
| Regional centre | Tampines, Jurong East, Woodlands, Bishan | 1.02 / 0.97 (LTA; interchange stations, so partly bus transfers; Tampines alone 1.10 / 1.00) | 0.95, 1.15, 1.0, 1.15 | URA designates Tampines, Jurong Lake District and Woodlands as regional centres (Bishan sub-regional): large hubs on MRT/bus interchanges. Family weekends. |
| Central Business District | Raffles Place, Tanjong Pagar, Downtown, Telok Ayer, Marina Bay | 0.55 / 0.45 (LTA; most weekday arrivals are the morning rush, before shops open) | 1.5, 0.9, 0.75, 0.7 | Office workforce. Mix reasoned: short purposeful trips. Station data shows no lunchtime peak (lunch trips are on foot). |
| Tourist / leisure | HarbourFront, Bayfront, Chinatown, Clarke Quay, Little India, Changi Airport | 0.68 / 0.79 (LTA) | 0.6, 0.9, 1.5, 1.4 | Mix reasoned: leisure visitors. |
| Heartland town centre | Ang Mo Kio, Toa Payoh, Bedok, Sengkang, … | 0.68 / 0.62 (LTA; weekday peak is residents coming home at 18:00) | 1.3, 1.0, 0.8, 0.9 | Reasoned: residents' everyday, convenience-led shopping. |
| General | any other station, or none | 1.0 / 0.97 (weekend: the network's weekend ratio) | none | No location given: the reference malls as they are. |

**Store setting.** This is the store's immediate space, set in the context strip:
- inside a shopping mall;
- MRT station or linkway;
- street front or shophouse;
- neighbourhood centre (HDB);
- office building or podium;
- tourist attraction or airport;
- other / not sure.

It is finer than the district area type and only tilts the mix (`SITE_PROFILES` in `domain/site.ts`). It never changes how many shoppers arrive. For example, an MRT linkway multiplies quick trips by 1.5 and social trips by 0.65. Every tilt is a reasoned assumption, with its description and effect shown under the picker. Where published work backs the *direction* of a tilt, it is listed in `domain/sources.ts` and shown under the info button: inside a mall, Bloch, Ridgway & Dawson 1994 (malls as places to browse and spend time) and Babin, Darden & Griffin 1994; MRT station, Iyer 1989 (time pressure cuts unplanned buying) and Network Rail passenger research (industry, UK); office building, Iyer 1989; neighbourhood centre, HDB (centres serve daily needs); tourist attraction or airport, Crawford & Melewar 2003 and Omar & Kent 2001 (impulse buying in airports). A street front has no published source. No source measures the multipliers. Replace them with an intercept survey at the store.

The effective mix = scenario mix × place tilt × day tilt, renormalised to 100%. **The district and the setting are counted once** (`placeTilt` in `domain/demand.ts`): both describe who walks past the door, so for each kind of shopper, if they push the same way only the stronger of the two applies (a mall in the shopping belt: exploratory ×1.35, not ×1.35 × 1.2); if they push opposite ways both apply and partly cancel (a mall in the CBD: quick ×1.5 × 0.85); a neutral side (×1) leaves the other unchanged. The rule is a judgement, made so the two cannot compound.

**Day type.** Weekday tilt (1.1, 1.0, 0.95, 0.85): visits fit around work and errands. Weekend tilt (0.85, 1.0, 1.15, 1.3): more leisure and family outings. The direction of the social shift is backed by Moussaïd et al. 2010 (55% of people walked with others on a working-day afternoon, 70% on a Saturday); the amounts are assumptions. The volume difference between weekdays and weekends comes from the area row above. A one-week run is Monday to Friday as weekdays plus Saturday and Sunday as weekend days, so the scenario's day type is ignored for weeks.

**Effective mix** = the scenario's mix × place tilt (area and setting, counted once) × day tilt, renormalised to 100%. The scenario's sliders set the *starting* mix; the Scenario page shows the adjusted mix (per day kind) above them.

**Time of day.** Opening hours come from Store Context (default 10:00–22:00, typical for Singapore malls). Arrivals follow an hourly shape that is normalised to average 1 over the open hours, so the base crowd level means "average arrivals per open hour at a general location":
- *Retail weekday*: lunch bump and an evening peak (18:00–20:00).
- *Retail weekend*: a broad afternoon peak.
- *Office weekday* (CBD): sharp 12:00–14:00 lunch peak and an after-work peak.
- *Leisure* (tourist): steady through the afternoon and evening.

Expected arrivals in hour *h* = base crowd level × store size × location volume (station or area, day kind) × shape(*h*). With location and time off: base crowd level × store size, flat.

A crowd the client counted at the store ("Observed": from the client form or a sheet's visitors a day), or the AI's estimate of arrivals for this store, already includes the store's size, location and day type, so it is not scaled for size and the location volume is 1 for the scenario's own day type: the day totals the client's figure and only the hourly shape is applied. In a one-week run the other day type follows the area's weekday : weekend ratio.

**Run window.** "Full day" runs from opening to closing. "1 hour", "Several hours" and "Custom" start at the chosen time and continue into the next opening if they run past closing. "One week" runs every open hour from Monday to Sunday. Closed hours are skipped, so the simulated time is the open hours back to back.

**In the engine.** Arrivals are a Poisson process with piecewise-constant hourly rates. When an exponential draw runs past the end of the hour, the draw restarts at the hour boundary with the next hour's rate; this is valid because the exponential distribution is memoryless. Each arrival's mission is drawn from the mix of the hour it arrives in. All of these draws use the arrivals random stream, so two layouts compared with the same seed still get the same shoppers. The result records the area, window, hourly expected arrivals and mixes (`meta.params.demand`), and is flagged as out of date when the location, opening hours, day type or time window change.

**How this combines with the TwinKle mix.** The starting mix is the one the run uses: the scenario's mix at its low / base / high variant (§7). Area, setting and day tilts are applied on top only for the built-in scenario mixes: a mix set by hand, suggested by the AI (which already weighed the location, setting and day) or given by the client is used as is (`domain/demand.ts`). The area and day multipliers are reasoned assumptions; they are not yet listed in the sensitivity mode.

## 8. Parameters

| Parameter | Value | Status | Source | How to calibrate |
|---|---|---|---|---|
| g per mission | 0.90 / 0.80 / 0.20 / 0.25 | assumption | Babin 1994 (axis) | Short exit survey |
| e per mission | 0.20 / 0.90 / 0.40 / 0.90 | assumption | Babin 1994 (axis) | Short exit survey |
| Distance decay λ | 0.20 / 0.10 / 0.03 / 0.15 | assumption | Huff 1963 (form) | Fit target choices to observed visits |
| Crowd tolerance | 3 / 6 / 5 / 8 people, × max(1, length / 2.4 m) | assumption | Eroglu & Machleit 1990 (mechanism) | Skip events on video |
| Planned targets | 1 / 2 / 1 / 1 (grocery 2 / 4 / 1 / 1) | assumption | Unilever trip research (grocery basket sizes, weak) | Categories per basket, exit interviews |
| Share in groups | 0 / 0 / 0 / 100 % | assumption | — | Counts of group arrivals |
| Base speed | 1.0 m/s | assumption | Bohannon & Andrews 2011 (anchor) | Timed in-store walks |
| Speed factor | 0.85 + 0.3 g | assumption | — | Speeds per mission |
| Speed spread | ±10 % | assumption | Bohannon & Andrews 2011 | Observed speed variance |
| Group slowdown | 15 % | **sourced** | Zanlungo et al. 2014 | — (check the figure) |
| Stop chance | 0.30 − 0.28 g | assumption | Inman et al. 2004 (direction) | Passes vs stops on video |
| Dwell multiplier | 0.5 + 1.5 e | assumption | Babin 1994 (direction) | Dwell per mission |
| Minimum dwell | 5 s | assumption | — | Match the stop definition used in coding |
| Dwell spread | log-uniform ×[1/1.5, 1.5] | assumption | — | Observed dwell distribution |
| Category dwell baseline | 30 s each (optional low / high) | assumption (placeholder) | — | Median stop time per category |
| Category stop multiplier | 1 (bounds 0.5–2) | assumption (neutral) | — | Stop rate per pass at the category vs the store average |
| Huff minimum distance | 1 m | assumption (numerical safeguard) | — | — |
| Planned stop skipped when full | target dropped | assumption | — | Skip events on video |
| Door choice | by entrance id, weighted by width | design rule | — | Entrance counts |
| Browsing legs | round-half-up(5 (1 − g)) | assumption | — | Path length or zones entered per trip |
| Off-walkpath cost | 1.5 | not used (no walkpaths) | — | — |
| Category attraction | popularity % | AI estimate per category, checked by the designer (assumption) | — | the designer's sales or footfall figures, given under "What you know" |
| Mission mix | 18 / 24 / 32 / 26 (grocery 69 / 26 / 3 / 2) | moderate | Williams, Slama & Rogers 1985; Bell, Corsten & Knox 2011 | Exit survey counts |
| Time step | 0.5 s | engine constant | — | — |
| Front reach, spot spacing, face end inset | 0.6 m, 0.5 m, 0.15 m | engine constants | — | — |
| Entrance wait, timeout, drain limit | 300 s, 2 h, 6 h | assumptions (safety) | — | — |
| Personal space | body 0.2 m (gap 0.4 m); separation 0.7 m, 0.8 m/s, ×2 from people standing; sidestep 0.3 / 0.5 m; patience 3 s, squeeze 2 s; spot reach 1.2 m; pass re-entry 3 s | assumption (collision avoidance) | — | Video of aisle passing |

## 9. Determinism

- All randomness comes from a seeded `mulberry32` generator. `Math.random` is never used in `src/sim/`, and a test enforces this.
- There are two streams: *arrivals* (demand) and *behaviour* (choices, rolls, dwell).
- Separation and the congestion metric read a start-of-step snapshot, so update order does not change crowding.
- Occupancy and standing spots take effect immediately, in id order. That is still fully deterministic.
- Running `step(n)` in chunks of any size gives the identical result. So the Web Worker can run replications and sensitivity variants in slices, with progress and cancel, and playback reaches the same result as a worker run.

## 10. Known simplifications and open questions

- **Open:** confirm the Huff form and the per-mission target counts against Michelle's logic.
- **Open:** check the Zanlungo et al. 2014 figure for the group slowdown, and the split inside each pair of the normal-day mix (quick : considered, browsing : social), which no source measures. (The Anić, Radas & Miller 2008 reference could not be verified and is no longer used for the mix; the real paper is Anić & Radas 2006.)
- No density slowdown (Seyfried et al. 2005), no checkout queue, and no revisits of a fixture for an unplanned stop within a trip.
- A planned target skipped for crowding is lost: no waiting at the fixture and no return visit later in the trip (assumption, not yet modelled).
- Settled: an AI mix from *Suggest from context* is used without the location / day tilts, and the district and setting tilts are counted once (§7a), so location is not counted twice.
- A pass is counted per entry into a fixture's front cells. Walking along one long gondola is one pass; leaving its front and coming back is a second.
- Every stop takes a free standing spot (0.5 m lattice); with none within 1.2 m it is a congestion skip. Walkers can still brush past each other in aisles narrower than two bodies.
- With fixture attractiveness off, every fixture of a category has the same stop chance per pass. Differences in stop rate between fixtures therefore come only from *who* passes (mission mix) and from the exclusions in §3.6, not from the fixture itself.
