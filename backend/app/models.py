"""Wire contract for the import API (see docs/IMPORT.md). Source of truth for shared/geometry.schema.json.

Field names are camelCase to match the frontend TypeScript model (frontend/src/domain/types.ts).
"""
from typing import Literal, Optional

from pydantic import BaseModel, Field

Point = tuple[float, float]
SourceType = Literal["dxf", "svg", "pdf", "png"]
UnitName = Literal["m", "cm", "mm", "in", "ft", "px", "pt"]


class Source(BaseModel):
    type: SourceType
    fileName: str
    page: Optional[int] = None


class Units(BaseModel):
    name: Optional[UnitName] = None
    metresPerUnit: Optional[float] = None  # None = unknown
    paperMetresPerUnit: Optional[float] = None  # metres ON PAPER per unit (PDF pt, SVG pt/mm, raster px at a known DPI/sheet)


class Bounds(BaseModel):
    minX: float
    minY: float
    maxX: float
    maxY: float


class Primitive(BaseModel):
    id: str
    type: Literal["line", "polyline", "polygon", "arc", "circle", "text", "dimension"]
    layer: Optional[str] = None
    points: Optional[list[Point]] = None
    holes: Optional[list[list[Point]]] = None
    closed: Optional[bool] = None
    center: Optional[Point] = None
    radius: Optional[float] = None
    startAngle: Optional[float] = None  # degrees, in the y-down frame
    endAngle: Optional[float] = None
    text: Optional[str] = None
    fontSize: Optional[float] = None  # file units
    angle: Optional[float] = None  # text direction, degrees
    fill: Optional[str] = None
    stroke: Optional[str] = None
    strokeWidth: Optional[float] = None  # file units
    measurement: Optional[float] = None  # dimension value in file units (DXF)
    measurementM: Optional[float] = None  # dimension label parsed to metres (SVG/PDF)


class Raster(BaseModel):
    pxWidth: int
    pxHeight: int


class RawPrimitives(BaseModel):
    """Parser output. Coordinates in file units, y DOWN."""

    source: Source
    units: Units
    bounds: Bounds
    primitives: list[Primitive]
    raster: Optional[Raster] = None
    warnings: list[str] = Field(default_factory=list)


ObjectKind = Literal["wall", "door", "entrance", "exit", "window", "pillar", "shelf", "gondola", "fixture", "table", "counter"]


class XY(BaseModel):
    x: float
    y: float


class MeshRef(BaseModel):
    """The object's real geometry: a node in the plan's imported 3D model, and the size it had there (to scale on resize)."""

    node: str
    width: float
    depth: float
    height: float


class SourceRef(BaseModel):
    """Where an imported object came from in the original .skp, and where it stood then: what an export needs to move
    the same groups / components in that file. `paths` are group / component indexes per level ("g3/i12"); `wx`, `wy`
    the centre in the model's frame (metres, x east, y south); x, y, rotation its plan position at import."""

    paths: list[str]
    x: float
    y: float
    rotation: float
    wx: float
    wy: float


class FilledFrom(BaseModel):
    """Where one pre-filled value came from (round 11). Mirror of the frontend FilledFrom."""

    kind: Literal["zoning-plan", "client-form", "user"]
    file: Optional[str] = None
    page: Optional[int] = None
    field: Optional[str] = None
    label: Optional[str] = None
    raw: Optional[str] = None


class AreaCheck(BaseModel):
    drawnM2: float
    labelM2: float


class FloorPlanObject(BaseModel):
    """Mirror of the frontend FloorPlanObject: an oriented box in metres, +y south, rotation clockwise degrees."""

    id: str
    kind: ObjectKind
    name: str
    x: float
    y: float
    rotation: float
    width: float
    depth: float
    height: float
    locked: bool
    visible: bool = True
    permanent: bool
    provenance: Literal["imported"] = "imported"
    confidence: Optional[float] = None  # 0-1, < 0.6 = low
    skpSource: Optional[SourceRef] = None  # imported from a .skp: see SourceRef
    mesh: Optional[MeshRef] = None  # set for objects imported from a 3D model
    source: Optional[Literal["escalator"]] = None  # from an escalator: its landing entrance, or the wall over its run
    from_: Optional[dict[Literal["name", "kind"], FilledFrom]] = Field(default=None, alias="from")

    model_config = {"populate_by_name": True}


class Zone(BaseModel):
    """Bbox centre/size (x, y, width, depth) is always set; polygon (absolute metres) when not a plain rectangle."""

    id: str
    name: str
    categoryId: Optional[str] = None
    x: float
    y: float
    width: float
    depth: float
    polygon: Optional[list[XY]] = None
    confidence: Optional[float] = None
    description: Optional[str] = None
    suggestedCategory: Optional[str] = None  # name read from the file; never applied automatically (a plan alone)
    brands: Optional[list[str]] = None
    staffOnly: Optional[bool] = None
    areaCheck: Optional[AreaCheck] = None  # drawn area vs the GROSS label when > 5% apart
    from_: Optional[dict[Literal["name", "description", "brands", "staffOnly"], FilledFrom]] = Field(default=None, alias="from")

    model_config = {"populate_by_name": True}


ScaleSource = Literal["file-units", "dimension-text", "scale-bar", "scale-notation", "units-text", "assumed", "user"]


class ScaleCandidate(BaseModel):
    source: ScaleSource
    metresPerUnit: float
    confidence: float  # 0-1 weight of this piece of evidence
    evidence: str


class Scale(BaseModel):
    """The applied scale plus every candidate found (PLAN-4 §2.2). It is always applied; needsConfirmation only flags low confidence."""

    metresPerUnit: Optional[float] = None
    source: Optional[ScaleSource] = None
    needsConfirmation: bool
    evidence: Optional[str] = None
    confidence: Optional[float] = None
    note: Optional[str] = None  # disagreement or fallback warning, shown in the import hint line
    candidates: list[ScaleCandidate] = Field(default_factory=list)


class ImportedPlan(BaseModel):
    widthM: float  # never rounded
    depthM: float
    objects: list[FloorPlanObject]
    zones: list[Zone]


class ModelInfo(BaseModel):
    """Set when the import came from a 3D model (.skp, .dae, .glb, .gltf, .obj)."""

    format: Literal["skp", "dae", "glb", "gltf", "obj"]
    triangles: int
    backdropTriangles: int  # the building shell, drawn as-is in 3D
    floorLevel: float  # model height of the floor, metres
    summary: str


class ImportResult(BaseModel):
    scale: Scale
    origin: XY  # file units; plan (0,0) = top-left wall centreline
    floorPlan: ImportedPlan
    warnings: list[str] = Field(default_factory=list)
    model: Optional[ModelInfo] = None


class MapRequest(BaseModel):
    raw: RawPrimitives
    metresPerUnit: Optional[float] = Field(default=None, gt=0)
