# Shopper model

This page describes how the shopper simulation works. The engine is in `frontend/src/sim/` (pure TypeScript, no UI) and its tests are in `frontend/src/test/sim.test.ts`. Keep this page in step with the code; `ENGINE_VERSION` in `engine.ts` goes up whenever results would change.

> **All parameters are illustrative defaults, not observed data.** Mission mixes, mission parameters, category weights, affinities and every constant on this page are starting assumptions. None of them has been calibrated against real customer behaviour. Simulation output is model output from assumed parameters; it is not an observation of real shoppers. The Simulation page's "Simulated, not observed" notice relies on this.

## Inputs

| Input | Where it is set | Used for |
|---|---|---|
| Floor plan: walls, openings, fixtures, zones, walkpaths | Editor | Walkable grid, routes, browse spots, Attractiveness |
| Category weights (%) | Store Context, "Category demand" | Preference |
| Mission mix, mission parameters, base crowd level, day type, duration, start time, max concurrent, seed | Scenario | Arrivals and behaviour |
| MRT station / area type, opening hours | Store Context | Arrivals (volume, hourly pattern) and mission mix |
| Mission affinity (per mission, per category) | `DEFAULT_MISSION_AFFINITY` in `domain/missions.ts`, all 1.0 for now | Preference |

## Location, day type and time of day

How many shoppers arrive, when, and with which missions. The code is in `domain/demand.ts`. **Every multiplier is an illustrative assumption, not measured data.** Each area type and day type carries a written justification that the app shows next to the input. Public facts are cited where they support the reasoning; everything else is marked as a reasoned assumption. A scenario can switch all of this off ("Adjust for location, day and time"), and then gets flat arrivals and the mix exactly as set. In that case the engine takes its original code path and reproduces earlier results exactly.

**Area type.** Detected from the MRT station and overridable in Store Context.

| Area | Example stations | Shoppers × weekday / weekend | Mix tilt (quick, considered, exploratory, social) | Basis |
|---|---|---|---|---|
| Shopping belt | Orchard, Somerset, Dhoby Ghaut, Bugis, City Hall | 1.5 / 1.9 | 0.75, 1.15, 1.35, 1.25 | STB describes the Orchard–Somerset belt as Singapore's retail heart, a destination for tourists and locals. Destination and comparison shopping. Spending power is represented as more *considered* trips, because the model has no income dimension. |
| Regional centre | Tampines, Jurong East, Woodlands, Bishan | 1.3 / 1.6 | 0.95, 1.15, 1.0, 1.15 | URA designates Tampines, Jurong Lake District and Woodlands as regional centres (Bishan sub-regional): large hubs on MRT/bus interchanges. Family weekends. |
| Central Business District | Raffles Place, Tanjong Pagar, Downtown, Telok Ayer, Marina Bay | 1.2 / 0.5 | 1.5, 0.9, 0.75, 0.7 | Reasoned: office workforce, weekday lunch and after-work peaks, quiet weekends, short purposeful trips. |
| Tourist / leisure | HarbourFront, Bayfront, Chinatown, Clarke Quay, Little India, Changi Airport | 1.3 / 1.6 | 0.6, 0.9, 1.5, 1.4 | Reasoned: leisure visitors, steady afternoon and evening traffic. |
| Heartland town centre | Ang Mo Kio, Toa Payoh, Bedok, Sengkang, … | 0.9 / 1.15 | 1.3, 1.0, 0.8, 0.9 | Reasoned: residents' everyday, convenience-led shopping. |
| General | any other station, or none | 1.0 / 1.2 | none | No location effect. |

**Day type.** Weekday tilt (1.1, 1.0, 0.95, 0.85): visits fit around work and errands. Weekend tilt (0.85, 1.0, 1.15, 1.3): more leisure and family outings. The volume difference between weekdays and weekends comes from the area row above. A one-week run is Monday to Friday as weekdays plus Saturday and Sunday as weekend days, so the scenario's day type is ignored for weeks.

**Effective mix** = the scenario's mix × area tilt × day tilt, renormalised to 100%. The scenario's sliders set the *starting* mix; the Scenario page shows the adjusted mix (per day kind) above them.

**Time of day.** Opening hours come from Store Context (default 10:00–22:00, typical for Singapore malls). Arrivals follow an hourly shape that is normalised to average 1 over the open hours, so the base crowd level means "average arrivals per open hour at a general location":
- *Retail weekday*: lunch bump and an evening peak (18:00–20:00).
- *Retail weekend*: a broad afternoon peak.
- *Office weekday* (CBD): sharp 12:00–14:00 lunch peak and an after-work peak.
- *Leisure* (tourist): steady through the afternoon and evening.

Expected arrivals in hour *h* = base crowd level × area volume (day kind) × shape(*h*).

**Run window.** "Full day" runs from opening to closing. "1 hour", "Several hours" and "Custom" start at the chosen time and continue into the next opening if they run past closing. "One week" runs every open hour from Monday to Sunday. Closed hours are skipped, so the simulated time is the open hours back to back.

**In the engine.** Arrivals are a Poisson process with piecewise-constant hourly rates. When an exponential draw runs past the end of the hour, the draw restarts at the hour boundary with the next hour's rate; this is valid because the exponential distribution is memoryless. Each arrival's mission is drawn from the mix of the hour it arrives in. All of these draws use the arrivals random stream, so two layouts compared with the same seed still get the same shoppers. The result records the area, window, hourly expected arrivals and mixes (`meta.params.demand`), and is flagged as out of date when the location, opening hours, day type or time window change.

## Space

- **Walkable grid**: 0.25 m cells (`domain/navgrid.ts`). Walls, pillars, windows and fixtures are obstacles, enlarged by a 0.2 m shopper radius. Doors, entrances and exits cut through their walls. Blocked walkpaths are obstacles.
- **Walking cost**: a step costs its length (1 cell, or √2 diagonally) times the mean of the two cells' multipliers: 0.7 inside a *preferred* walkpath, 2.0 inside a *restricted* one, 1.0 elsewhere. Diagonal steps may not cut a blocked corner.
- **Distance fields**: one Dijkstra field per category (to its nearest browse spot) and one per exit. A field answers "how far is this from here?" for every cell at once. The destination choice uses them for the travel term, and A\* uses them as a lower bound to speed up its search.
- **Routes**: A\* on the grid to the exact goal cell, then **straightened**: from each waypoint the shopper heads for the farthest later point on the route still in direct line of sight. Shoppers walk straight lines and turn only where the layout makes them, instead of zig-zagging through cell centres. A line-of-sight check traces every grid cell the segment crosses, so a straightened route never cuts through an obstacle.
- **Browse spots**: every walkable cell within 0.6 m of a category's fixtures, thinned to a 0.5 m lattice. The sample store has 31–56 per category. If a category has no fixtures, any walkable cell in its zones is used.
- **Entrances and exits**: an arriving shopper steps in at a random point across the entrance's width. A leaving shopper heads for the exit with the cheapest route and aims for a random point across its width. If the plan has no exit, entrances are used. If no exit can be reached, the shopper leaves by their own entrance.

## Destination choice

When a shopper enters, and each time they finish browsing a category, they choose their next category:

```
U(c) = β·ln Pref(c) + α·Attr(c) + δ·Disc(c) − γ·Travel(c) − η·Cong(c)
P(c) = exp(U(c) / T) / Σₖ exp(U(k) / T)        over categories not yet visited this trip
```

α, β, γ, δ, η and the temperature T (default 1) are per-mission parameters set on the Scenario page.

### The terms

| Term | Meaning | Definition | Range |
|---|---|---|---|
| **Pref(c)** | What the shopper *wants* | Category weight share × `missionAffinity[mission][c]`, renormalised to sum to 1 over categories. While affinity is 1 everywhere, Pref is just the weight share. | share, 0–1 |
| **Attr(c)** | How strongly the *layout* pulls shoppers towards c | `raw(c) = frontageShare(c) + 0.25 × visible(c)`, `Attr = raw / max raw`. Frontage per fixture: wall shelf and counter = width, gondola = 2 × width (double-sided), display and table = width + depth. `visible(c)` = one of c's zones lies within 3 m of an entrance, or within a preferred walkpath's corridor. If no zone contains any fixture, Attr is 1 for every category. See `sim/attractiveness.ts`. | 0–1 |
| **Disc(c)** | Pull of the unfamiliar | `exploration × (1 − Pref(c) / max Pref)`. The categories this mission wants least count as the most unfamiliar. Visited categories are not candidates at all (no revisits). | 0–1 |
| **Travel(c)** | Effort to get there | `1 − exp(−d / distanceTolerance)`, where d is the walking cost from the shopper's cell to c's nearest browse spot. It is 0.63 at the tolerance distance and approaches 1 beyond it. Unreachable = 1. | 0–1 |
| **Cong(c)** | Crowding at the destination | `min(1, density / 0.5)`, where density = shoppers standing in c's zones divided by the walkable floor of those zones (shoppers/m²), **measured at the start of the step**. | 0–1 |

### Why Pref enters as a logarithm

Pref is a share, not a 0–1 score. Entered as `β·ln Pref`, the softmax gives `P(c) ∝ Pref(c)^β · exp(other terms)`:

- With β = 1, T = 1 and the other weights at 0, a category at 40% draws exactly 40% of destination choices. The weights mean what the Store Context page says they mean.
- If Pref entered linearly as a 0–1 number, a 40% vs 10% weight would differ in utility by only 0.3·β. After the softmax that is about a 1.35× difference instead of 4×, so the weights would barely matter.
- A category with weight 0 is never a destination (ln 0 = −∞).

Every other term is normalised to 0–1, so α, γ, δ and η are directly comparable: each is the most that term can change the utility.

### Why Attractiveness and Preference are separate

If both came from the category weight, `α·w + β·w = (α + β)·w`: β would add nothing α couldn't, and the layout could never change the outcome. Keeping them apart gives each its own source of information:

- **Preference** comes from *demand* (Store Context weights × mission affinity) and does not depend on the plan.
- **Attractiveness** comes from the *layout* (frontage and visibility) and does not depend on the weights.

As a result, adding fixtures to a category or moving it next to the entrance in the editor changes its share of visits, with demand held fixed. The test "more frontage raises attractiveness and visit share" checks this.

## Trip

| Item | Rule |
|---|---|
| Arrivals | Poisson process at `arrivalsPerHour` while simulated time < duration. Each arrival gets a mission (drawn from the mission mix), an entrance (uniform) and a trip size of `1 + Poisson(categoriesMean − 1)`, capped at the number of categories with non-zero Preference. |
| Entrance queue | When `maxConcurrent` shoppers are inside, new arrivals wait in a first-come queue. Anyone who has waited longer than their mission's `queueToleranceSec` (300 s if unset) **balks**: leaves without entering. |
| Walking | Speed = `walkingSpeed × pace × max(0.35, 1 / (1 + 0.25 × others))`. *pace* is the shopper's own factor, uniform in [0.85, 1.15] and fixed for the trip. *others* = other shoppers in the same 1 m² cell **at the start of the step**. |
| Personal space while walking | A walker drifts away from anyone within 0.7 m: push ∝ (0.7 − distance) / 0.7, up to 0.6 m/s and at most 0.12 m per step. When meeting another walker head-on, both also drift to their **left** (Singapore keeps left). Positions come from the start-of-step snapshot. A nudge is kept only if it lands on walkable floor with a clear line to the next waypoint, so nobody is pushed into a wall or off their route. |
| Choosing a spot | A shopper **claims** a browse spot. A spot is free if it is at least **0.75 m** from every spot claimed by someone else, in any category. Among free spots, nearer ones are likelier (weight 1 / (1 + distance)). |
| Shelf full | If the chosen category has no free spot, the shopper chooses another category (**crowded skip**). Only when every wanted category is full do they squeeze in at their first choice, at the spot farthest from the others. |
| Browsing | Dwell per visit is uniform in [0.5, 1.5] × the mission's `dwellMeanSec`, split over **1 + Poisson(0.7) stops** (at most 3). After each stop the shopper moves to a free spot within 3 m along the same category's fixtures, or stays put if none is free. The visit counts once, after the last stop. |
| Unreachable category | If the chosen category has no walkable route from where the shopper stands, it counts as a **route failure** and the shopper chooses again without it. If nothing reachable is left, the shopper heads for the exit. |
| Timeout | After `3 × expected trip time` in the store, the shopper stops choosing and heads for the exit (**timeout**). Expected trip time = `categoriesMean × dwellMeanSec + (categoriesMean + 1) × distanceTolerance / walkingSpeed`. |
| Leaving | The shopper walks to the nearest exit. The run ends once arrivals have stopped and the store is empty. A safety limit removes anyone still inside 6 h after arrivals stop and counts them as **stuck**; this should always be 0. |

## Unplanned stops (exposure)

Planned visits come from the destination choice above. **Unplanned stops** come from what shoppers *see* while walking, on the way to a visit and on the way out. Parameters are in `DEFAULT_IMPULSE` and `DEFAULT_MISSION_IMPULSE` (`domain/missions.ts`). **They are illustrative defaults, not calibrated against observed behaviour.**

**Exposure.** Each step, a walking shopper sees a browse spot if all three hold:
- it is within the view distance (3 m);
- there is a clear line of sight to it (the same check as route straightening, so gondolas and walls hide what is behind them);
- it is within ±60° of the walking direction.

For each category, the closest visible spot gives a proximity weight `w = 1 − distance / 3`. Exposure accumulates as `dt × Attractiveness × w` per step, so slower walkers build up more exposure per metre. What is visible from each walkable cell is precomputed once at simulation start, because the layout is fixed during a run (60–70 ms on the sample store).

**Stopping.** A hazard rate keeps results independent of the time step:

```
λ(c) = baseRate × exploration(mission) × Attractiveness(c) × w(c) × novelty(c)       [per second]
P(an unplanned stop this step) = 1 − exp(−Σ λ(c) · dt);   the category is then drawn ∝ λ(c)
```

| Item | Rule |
|---|---|
| Base rate | 0.5 per second at full exploration, attractiveness, proximity and novelty. 0 turns unplanned stops off, and the engine then reproduces engine 0.2.0's results exactly (a test checks this against stored 0.2.0 fingerprints). |
| Novelty | 1 for categories not yet seen this trip; 0.3 for categories already visited, or already stopped at unplanned. |
| Excluded | The category the shopper is walking to, and for 20 s the category whose visit they have just finished (no re-stop on the way out of a shelf). |
| Where | A free visible spot of that category, respecting the 0.75 m personal-space rule, chosen ∝ proximity. If none is free, there is no stop: this counts as **exposed, shelf busy** and starts the cooldown. |
| When not | Not between stops of a visit, not after a timeout, not within 20 s after the previous unplanned stop or shelf-busy event, and not beyond the mission's cap per trip: Quick Trip 1, Considered 1, Exploratory 3, Social 2. |
| Dwell | Uniform in [0.2, 0.3] × the mission's `dwellMeanSec`. |
| Conversion | When an unplanned stop ends, it becomes a full visit with probability `conversion × Pref(c) / max Pref` (conversion = 15% for every mission by default). A full visit has normal dwell and multi-stop browsing, and the category counts as visited. A category already visited cannot convert (no revisits), and a category with weight 0 never converts. A converted visit does not use up any of the shopper's planned categories: afterwards they resume their plan. It does count towards their maximum time. |
| Resuming | After an unplanned stop (or a converted visit), the shopper continues to their planned category at a newly chosen free spot, or to the exit. If the planned category has filled up meanwhile, they choose again. |

**Why the cooldown does not follow planned visits.** In a compact store most walks between planned visits take under 20 s (about 9 s for 10 m). A cooldown after *every* stop would rule out almost all unplanned stops: in the first version only 20 happened in a 12-hour day of 1,085 shoppers. The cooldown applies after unplanned stops; after a planned visit, only that category is excluded for 20 s.

### State machine

```
arrive ──► waiting ──(room inside)──► moving ──(at browse spot)──► browsing ──(dwell over)──► choose
              │                          ▲                                                   │
              └─(waited too long)─► balked└──────────────(next category)─────────────────────┤
                                                                                              │
                                     exiting ◄──(trip complete / nothing reachable / timeout)─┘
                                        │
                                        └──(at exit)──► finished
```

An **unplanned stop** can interrupt *moving* (towards a visit) or *exiting*: the shopper walks to the stop, browses briefly, and then either converts it into a full visit (back to *browsing*) or resumes their plan.

A future **queueing** state (checkout at counters tagged as tills, using `queueToleranceSec`) will go between *choose* and *exiting*: `startExit` is the single place a shopper's trip ends, so the till visit can be inserted there.

## Time step and determinism

- Fixed time step **0.5 s**. Every step runs in this order:
  1. Take a snapshot of positions (density grid, shoppers per category).
  2. Add new arrivals.
  3. Update shoppers inside, in id order.
  4. Admit from the entrance queue, then balk anyone who has waited too long.
- All randomness comes from a seeded `mulberry32` generator, passed in explicitly. `Math.random` is never used in `src/sim/` (a test enforces this). There are two streams derived from the seed: **arrivals** (times, missions, entrances, trip sizes) and **behaviour** (choices, browse spots, dwell). Because demand comes from its own stream, the same seed brings the same shoppers through the door on two different layouts, so layouts are compared on matched demand.
- Congestion, slowdown and walker separation read only the start-of-step snapshot, so the order in which shoppers are updated does not change crowding effects. Browse-spot claims are the exception: they take effect immediately and are processed in id order, so when two shoppers want the same spot in the same step, the lower id wins. This is still fully deterministic.
- All state lives inside the simulation object. Running `step(n)` in chunks of any size gives a result identical to one uninterrupted run, which lets a Web Worker run it in slices with progress updates and cancel.

## Running in the app

- **Run full simulation** sends the input to a Web Worker (`sim/worker.ts`, loop in `sim/runner.ts`). The worker steps the engine in chunks of 5,000 steps and posts progress after each chunk, so a Cancel message can stop it between chunks. Because results don't depend on chunk size, chunking never changes them.
- **Play** steps the same engine on the main thread with `requestAnimationFrame`. `StepClock` (`sim/clock.ts`) turns real time × speed into whole engine steps and carries leftover time to the next frame, with each frame capped at 100 ms of real time. Playback therefore reaches exactly the same result as a worker run with the same seed.
- Either way, the finished `SimulationResult` is saved in `project.results`. A re-run with the same engine, scenario, layout version and seed replaces the earlier one, and the latest 10 are kept. `staleReasons` (`domain/results.ts`) compares a result's `meta` with the current project to mark it out of date.
- Scenarios that are not deterministic get a random seed outside the engine, and a new one on Reset. The seed is always recorded in the result.

## Results

`SimulationResult` (in `domain/types.ts`) contains:

- **counts**: arrived, entered, balked, finished, in store, waiting, route failures, crowded skips, unplanned stops, conversions, shelf-busy events, timeouts and stuck. `balked + finished + inStore + waiting + stuck = arrived` holds after every step.
- **Per mission**: arrivals, balks, timeouts, mean time in store, mean categories visited, unplanned stops (total and per shopper) and conversions.
- **Per category**:
  - planned results: visits (planned + converted), reach (% of entered shoppers who visited it), mean dwell per visit, share of visits and route failures;
  - exposure results: shoppers exposed (each counted once), exposure-seconds (× Attractiveness × proximity), unplanned stops, **stop rate** = stops / exposed shoppers, conversions, **conversion rate** = conversions / stops, and shelf-busy events;
  - planned and unplanned dwell, kept separate.
- **Peak concurrent shoppers**.
- **Grids at 0.5 m**:
  - *footfall*: entries into the cell.
  - *dwell*: browsing seconds in the cell.
  - *congestion*: shopper-seconds spent in the cell while sharing a 1 m² cell with at least one other shopper;
  - *exposure*: exposure accumulated by walkers standing in the cell (summed over categories).
- **meta**: engine version, scenario id and name, layout version, seed, time step, simulated time, and the full parameter set used (mission mix, mission parameters with temperature, affinity, category weights, attractiveness per category, impulse parameters per mission, constants). This shows what produced a saved result, and lets the app flag the result as out of date when `layoutVersion` changes.

## Known simplifications

- Personal space is soft. Browsing shoppers keep 0.75 m apart while free spots remain, and walkers drift apart, but there is no hard collision handling: in very dense moments two walkers can still briefly overlap.
- Routes are near-optimal on the grid (with walkpath preferences), then straightened. Shoppers don't wander; any browsing on the way comes only from exposure-driven unplanned stops.
- Exposure uses the browse spots visible from the shopper's grid cell (precomputed from cell centres), then filters them by actual distance and walking direction.
- Browse spots are claimed, not physically occupied. A shopper on the way to a spot already holds it.
- No revisits within a trip, and no checkout queue yet.
- Multiple-visit trips choose without replacement, so visit shares are flatter than the weights when shoppers visit several categories. The weight-matching test uses one visit per trip for that reason.
