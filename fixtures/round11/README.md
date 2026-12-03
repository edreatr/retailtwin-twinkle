# Round 11 fixtures
- `S1_store.obj` / `.mtl`: a synthetic SketchUp-style OBJ (mm, Y up, `g MeshN <Group> Model`) of a 30 × 20 m store. It has 8 named fixtures and two escalators. `Escalator_01` (from L2) is found by name. `Group14` (to L4) is found only by its material, `Escalator_Stripes`.
- `S1_zoning.pdf`: the same store's zoning plan in the client's style. It is A3 at 1:100, with a grid in unitless mm, filled zones with red lease lines, "NAME / GROSS: N SQFT" labels, an escalator core with TO/FROM labels, an entrance triangle, a walkway and an area table. `S1_zoning_rot90.pdf` is the same plan turned 90° and moved on a portrait sheet. `S1_zoning_scan150dpi.png` is the upright plan as a scan.
- `S1.expected.json`: the truth, in plan metres, plus acceptance checks and today's baseline.
- `B0_client_form_blank.pdf`: the client form, a fillable PDF with 230 named fields. `client_form_fields.json` lists every field (name, label, kind, dropdown options) and is the form contract.
- `B5_S1_form.pdf` + `B5.expected.json`: the form filled for S1 (fictional values), for reader and autofill tests.

The client files (the client L3 zoning plan and forms B1–B3, B6, B7) are in the git-ignored `importing/round11/`. The full index is in `_dev-validation/test_case_r11/README.md`.
