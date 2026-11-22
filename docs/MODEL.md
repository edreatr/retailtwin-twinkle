# Shopper model (TwinKle)

This page describes how the shopper simulation works, and why. For each decision it gives the source and how strong
that source is. Each parameter is marked as sourced, an assumption or calibrated.

The code is in three places:
- `frontend/src/domain/model.ts`: parameters, sources, derived formulas.
- `frontend/src/sim/`: the engine, replications and sensitivity analysis.
- `backend/app/context/suggest.py`: the AI suggestion of the mix and weights.

The tests are in `frontend/src/test/sim.test.ts`, `simRunner.test.ts`, `analysis.test.ts` and `backend/tests/test_context_suggest.py`.

Keep this page in step with the code. `ENGINE_VERSION` (now **0.4.0**) goes up whenever results would change.

> **Status of the evidence.** Nothing in the model is a measurement of a real store. Every parameter carries a status:
>
> - **sourced**: the value comes from a cited study.
> - **assumption**: the value is chosen. A citation may support the *direction* or the *form*, but not the number.
> - **calibrated**: the user has replaced the value with one from their own data. The note says which data.
>
> The Scenario page shows these as badges. A saved result records the full parameter set it used, and the Analysis page says how many of each status the run relied on.

## 1. Decisions and their sources

| # | Decision | Choice | Source | Strength |
|---|---|---|---|---|
| D1 | How shoppers differ | By **shopping mission** only: quick trip, considered purchase, exploratory, social. No demographics, seniors or emotional state. | Babin, Darden & Griffin 1994 (utilitarian vs hedonic shopping value) | Moderate for the two axes; the four-way split is a design choice |
| D2 | What drives behaviour | Two numbers per mission: **goal orientation g** (utilitarian) and **engagement e** (hedonic). Every behaviour is derived from g and e. | Babin et al. 1994 | Moderate for the axes; **the g and e values are assumptions** |
| D3 | Default mission mix | 32 / 43 / 14 / 11 | Anić, Radas & Miller 2008, used as a survey-weight proxy | **Weak**: different country and store format |
| D4 | Choice of planned categories | Huff form: P ∝ weight / distance^λ, drawn without replacement | Huff 1963 | Strong for the form; **λ per mission is an assumption** |
| D5 | Distance in the choice | **Path distance** along the least-cost route, not straight-line | Design decision (walls make straight-line distance misleading) | — |
| D6 | Route choice | Least-cost path on the walking grid; marked walkpath cells cost 1, other floor 1.5 | — | **Assumption** (walkpath cost 1.5) |
| D7 | Unplanned stops | One stop roll per pass of a fixture's front; chance = 0.30 − 0.28 g | Inman, Ferraro & Winer 2004 (unplanned buying falls as trips become goal-directed) | Weak (working paper) for the direction; **0.30 and 0.28 are assumptions** |
| D8 | Crowding | A shopper skips a stop when the fixture already holds their crowd tolerance (3 / 6 / 5 / 8 people) | Eroglu & Machleit 1990 (crowding reduces approach; tolerance depends on motive) | Moderate for the mechanism; **tolerances are assumptions** |
| D9 | Walking speed | 1.0 × (0.85 + 0.3 g) m/s, ±10 % per shopper | Bohannon & Andrews 2011 (normal gait 1.2–1.4 m/s) as an anchor | Strong source, but **1.0 m/s and the g-scaling are assumptions** (set lower for in-store walking) |
| D10 | Groups | Social shoppers walk in groups, 15 % slower | Zanlungo, Ikeda & Kanda 2014 (groups slower in a mall) | Moderate (sourced; check the exact figure) |
| D11 | Dwell | max(5 s, category baseline × (0.5 + 1.5 e) × R), R log-uniform on [1/1.5, 1.5] | Babin et al. 1994 (direction: engaged shoppers browse longer) | **Baselines, multiplier and spread are assumptions** |
| D12 | Fixture attractiveness | Optional per-fixture multiplier, default 1, **off by default**, filled only from observed data | — | Not used until there is data |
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
dwell per stop       = max(5 s, baseline(category) · dwell multiplier · R),  R log-uniform on [1/1.5, 1.5]
```

`round-half-up` tolerates floating-point error. In IEEE doubles, 5 × (1 − 0.9) is 0.49999999999999994, and it must still round to 1.

## 3. A shopper's trip

1. **Arrival.** Arrivals form a Poisson process at the scenario's rate. Each arrival gets:
   - a mission, drawn from the mix;
   - an entrance, and a point across its width;
   - a pace factor;
   - a group flag.

   All of these come from a separate *arrivals* random stream with a fixed number of draws per shopper. So the same seed brings the same shoppers through the door on any layout and with any behaviour parameters, and comparisons are on matched demand.
2. **Entrance queue.** If the store holds `maxConcurrent` shoppers, arrivals queue. A shopper who waits more than 300 s balks. (300 s is an assumption.)
3. **Planned targets.** On entry the shopper draws `targets(mission)` categories, without replacement. Each draw has probability

   ```
   P(c) ∝ W(c) / max(1 m, d(c))^λ(mission)
   ```

   - W(c) is the category weight used by the run (see §7, variants).
   - d(c) is the **walking distance in metres along the least-cost route** from the entrance to the category's nearest reachable fixture.
   - A category with no reachable fixture is never drawn.

   *Open question: confirm that this is the Huff form used in Michelle's logic (weight ÷ distance^λ, rather than, for example, an exponential decay).*
4. **Trip order.** The trip is the planned targets plus `browsing legs`, shuffled.
   - On a **target** step, the shopper goes to the nearest remaining target category (by path distance).
   - On a **browsing leg**, they walk towards a category drawn by the same Huff weights from where they stand, with replacement. A leg has no planned stop.
   - In both cases the fixture within the category is drawn by Huff over that category's fixtures. The attraction is 1, or the observed multiplier when that is turned on.
   - After the last step the shopper heads for the exit with the cheapest route.

   *Assumptions introduced here: the target counts (1 / 2 / 1 / 1), the shuffled order, nearest-first visiting, and Huff-drawn browsing legs.*
5. **Movement.** Routes are least-cost paths (A\*) on a 0.25 m walking grid, then straightened along lines of sight. Cost per metre:
   - 1 inside a marked (preferred) walkpath;
   - **1.5** on other floor (labelled assumption);
   - 3.0 inside a restricted walkpath (twice the off-path cost).

   Blocked walkpaths are walls. Walkers drift apart when closer than 0.7 m, and keep left when meeting head-on (Singapore). This is collision avoidance; it is an assumption with no effect on choices. There is no density slowdown yet (Seyfried et al. 2005, optional later).
6. **Passes and unplanned stops.** A fixture's **front** is every walkable cell within 0.6 m of it. Each time a shopper walks into a fixture's front, that is one **pass** and one **stop roll** with the mission's stop chance (× the fixture multiplier, if on). There is no roll:
   - for the fixture of the planned target being walked to (the shopper stops there anyway);
   - for a fixture already stopped at this trip;
   - after a timeout.

   The fixture at the end of a browsing leg does get a roll; that is how a leg becomes a stop. If the roll succeeds but the fixture already holds the shopper's crowd tolerance, the stop is **skipped and counted as a congestion skip**. Otherwise the shopper stops where they stand, then continues the same route.
7. **Planned stops.** At a planned target the shopper stands at the nearest free spot along the fixture's front, on a 0.5 m lattice. If the fixture already holds their tolerance, they skip it (congestion skip) and move on.
8. **Dwell.** Every stop, planned or unplanned, lasts `max(5 s, baseline × multiplier × R)`.
   - The baseline is per category, 30 s by default (an assumption; set on the Store Context page).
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

**Grids** (0.5 m, first replication):
- footfall: entries into the cell;
- dwell: seconds stopped in the cell;
- congestion: shopper-seconds in the cell while sharing a 1 m² cell with someone.

`meta` records:
- the engine version, scenario, layout version and seed;
- the mix and weights as used (after the variant);
- the full parameter set with statuses and notes;
- each category's dwell baseline;
- the fixture-attractiveness switch;
- the constants.

**Replications.** *Run full simulation* runs 20 seeds by default (the scenario seed and the 19 after it). The saved result is the first seed's full run, plus `ensemble`: the mean, min and max over all seeds of every KPI, fixture and category figure.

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

## 7. Context and AI suggestions

**Inputs:** location (MRT station, Singapore), store type, and the store's categories.

**Endpoint:** `POST /api/v1/context/suggest` (`backend/app/api/v1/context_suggest.py`).
- It calls Claude (`claude-opus-5-5`) with server-side refusal fallbacks and a strict JSON output schema.
- The key comes from `ANTHROPIC_API_KEY` in the backend's environment and never reaches the front end.
- The model is told to suggest **only** the mission mix and category weights, never speed, stop chance, dwell or tolerance.

**What comes back:**
- (a) a mix for the four missions with base, low and high;
- (b) per category:
  - a relative weight with low and high;
  - type (destination / impulse);
  - a short rationale;
  - sources (only ones the model is confident exist, else empty; the UI shows them as unverified);
  - confidence.

**Validation on the backend:**
- every requested category appears exactly once, spelled as requested; a missing one gets the mean weight and says so; extras are dropped;
- weights are normalised to 100;
- mix bases are integers summing to 100;
- every range is ordered (low ≤ base ≤ high).

**Fallback.** Any failure returns the documented defaults, labelled `default-fallback`, with the reason. Failures include no key, network, refusal, a cut-off answer and a malformed answer. The defaults are the 32/43/14/11 mix and equal weights, with ±25 % ranges as an assumption. The front end applies the same fallback if it cannot reach the backend.

**Storage.** *Apply* writes the weights (status `ai-suggested`, with range, type, rationale, sources and confidence) to the Store Context. It also writes the mix and its ranges to the active scenario. The full suggestion is saved on both, for reproducibility. The weights stay editable and should be replaced with measured counts.

**Variants.** A scenario's *Run inputs* choose **low**, **base** or **high**: the run uses that end of each range, renormalised to 100. Caveat: if every value moves by the same proportion, normalising cancels it out. Low and high differ only where the ranges are asymmetric.

## 8. Parameters

| Parameter | Value | Status | Source | How to calibrate |
|---|---|---|---|---|
| g per mission | 0.90 / 0.80 / 0.20 / 0.25 | assumption | Babin 1994 (axis) | Short exit survey |
| e per mission | 0.20 / 0.90 / 0.40 / 0.90 | assumption | Babin 1994 (axis) | Short exit survey |
| Distance decay λ | 0.20 / 0.10 / 0.03 / 0.15 | assumption | Huff 1963 (form) | Fit target choices to observed visits |
| Crowd tolerance | 3 / 6 / 5 / 8 people | assumption | Eroglu & Machleit 1990 (mechanism) | Skip events on video |
| Planned targets | 1 / 2 / 1 / 1 | assumption | — | Categories per basket, exit interviews |
| Share in groups | 0 / 0 / 0 / 100 % | assumption | — | Counts of group arrivals |
| Base speed | 1.0 m/s | assumption | Bohannon & Andrews 2011 (anchor) | Timed in-store walks |
| Speed factor | 0.85 + 0.3 g | assumption | — | Speeds per mission |
| Speed spread | ±10 % | assumption | Bohannon & Andrews 2011 | Observed speed variance |
| Group slowdown | 15 % | **sourced** | Zanlungo et al. 2014 | — (check the figure) |
| Stop chance | 0.30 − 0.28 g | assumption | Inman et al. 2004 (direction) | Passes vs stops on video |
| Dwell multiplier | 0.5 + 1.5 e | assumption | Babin 1994 (direction) | Dwell per mission |
| Minimum dwell | 5 s | assumption | — | Match the stop definition used in coding |
| Dwell spread | log-uniform ×[1/1.5, 1.5] | assumption | — | Observed dwell distribution |
| Category dwell baseline | 30 s each | assumption | — | Median stop time per category |
| Browsing legs | round-half-up(5 (1 − g)) | assumption | — | Path length or zones entered per trip |
| Off-walkpath cost | 1.5 | assumption | — | Observed path choice |
| Mission mix | 32 / 43 / 14 / 11 | weak proxy | Anić, Radas & Miller 2008 | Exit survey counts |
| Time step | 0.5 s | engine constant | — | — |
| Front reach, spot lattice | 0.6 m, 0.5 m | engine constants | — | — |
| Entrance wait, timeout, drain limit | 300 s, 2 h, 6 h | assumptions (safety) | — | — |
| Separation | 0.7 m radius, keep left | assumption (collision avoidance) | — | — |

## 9. Determinism

- All randomness comes from a seeded `mulberry32` generator. `Math.random` is never used in `src/sim/`, and a test enforces this.
- There are two streams: *arrivals* (demand) and *behaviour* (choices, rolls, dwell).
- Separation and the congestion metric read a start-of-step snapshot, so update order does not change crowding.
- Occupancy and standing spots take effect immediately, in id order. That is still fully deterministic.
- Running `step(n)` in chunks of any size gives the identical result. So the Web Worker can run replications and sensitivity variants in slices, with progress and cancel, and playback reaches the same result as a worker run.

## 10. Known simplifications and open questions

- **Open:** confirm the Huff form and the per-mission target counts against Michelle's logic.
- **Open:** check the Zanlungo et al. 2014 figure for the group slowdown, and the Anić, Radas & Miller 2008 reference behind the proxy mix (title, table).
- No density slowdown (Seyfried et al. 2005), no checkout queue, and no revisits of a fixture for an unplanned stop within a trip.
- A pass is counted per entry into a fixture's front cells. Walking along one long gondola is one pass; leaving its front and coming back is a second.
- Stops happen where the shopper stands. Standing spots for planned stops avoid each other, but nothing stops two unplanned stops sharing a cell.
- With fixture attractiveness off, every fixture of a category has the same stop chance per pass. Differences in stop rate between fixtures therefore come only from *who* passes (mission mix) and from the exclusions in §3.6, not from the fixture itself.
