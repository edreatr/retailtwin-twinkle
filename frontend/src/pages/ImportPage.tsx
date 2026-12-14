import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Download, FileUp, Hand, Info, LayoutTemplate, Maximize2, Minus, MousePointer2, PenLine, Pencil, DoorOpen, ShoppingCart, Route, Plus, RotateCcw, RotateCw, Ruler, Upload, X } from 'lucide-react';
import logoUrl from '../assets/twinkle-logo.png';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { enterWorkspace, originOf } from '../components/LandingTransition';
import { goto, WorkflowNav } from '../components/AppShell';
import { Button, Field, NumberInput, Segmented, cx } from '../components/ui';
import { layoutChecks } from '../domain/progress';
import { ZoningReview, rawPreview } from '../components/ZoningReview';
import { FloorPlanPreview } from '../components/FloorPlanPreview';
import { ZoneExample } from '../components/ZoneExample';
import { requestStep, setSetupReturn, takeZoningFile, useSetupReturn, type FlowStep } from '../editor/flowState';
import { LandingCanvas } from '../components/LandingCanvas';
import { Scene3D, view3d } from '../editor/Scene3D';
import { ZoomPan } from '../components/ZoomPan';
import { ArchPlan } from '../components/ArchPlan';
import { dist, findInvalidObjectIds } from '../domain/geometry';
import { INVALID_COLOR } from '../editor/highlightStyle';
import { extOf, formatFor, importSummary, importUnderlay, inspectSvg, planFromImport, type FormatInfo } from '../domain/importers';
import type { FloorPlan, ImportSourceType, Model3dRef, Underlay } from '../domain/types';
import { applyClientForm, readClientForm, type ClientFormRead } from '../api/clientFormActions';
import { importModel, mapRaw, parseFile, type ImportResult, type RawPrimitives } from '../api/importApi';
import { putModel, holdModel } from '../store/modelAssets';
import { useProject } from '../store/projectStore';
import { LogoLoader, useActivity } from '../components/Activity';

const MAX_BYTES = 25 * 1024 * 1024;
/** Matches the server's default (RETAILTWIN_MODEL_MAX_MB); the server has the final say. */
const MODEL_MAX_BYTES = 1024 * 1024 * 1024;
const UNDERLAY_MAX_PX = 4096;
const SVG_UNDERLAY_MAX_BYTES = 1024 * 1024;
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

type LandingPhase = 'idle' | 'dragging' | 'feeding' | 'processing' | 'review' | 'success' | 'transitioning' | 'error';

interface PreparedFile {
  name: string;
  size: number;
  format: FormatInfo;
  /** Source preview for the review box and two-point calibration. */
  dataUrl: string;
  /** Area the preview covers, in file units (calibration points use this frame). */
  frame: { x: number; y: number };
  widthPx: number;
  heightPx: number;
  /** Image kept under the plan (downscaled raster or small SVG); DXF/PDF need none. */
  underlay: { dataUrl: string; pxWidth: number; pxHeight: number } | null;
  raw: RawPrimitives;
  /** File-unit length that "Drawing width" measures: the plan's wall extent when known, else the parsed bounds. */
  widthUnits: number;
}

const readAs = (file: File, type: 'text' | 'dataUrl') => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
  type === 'text' ? reader.readAsText(file) : reader.readAsDataURL(file);
});

// Keeps raster underlays small enough for localStorage autosave (audit finding 4).
const downscale = (image: HTMLImageElement) => {
  const k = Math.min(1, UNDERLAY_MAX_PX / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * k);
  canvas.height = Math.round(image.naturalHeight * k);
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.imageSmoothingQuality = 'high';
  ctx?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { dataUrl: canvas.toDataURL('image/webp', 0.85), pxWidth: canvas.width, pxHeight: canvas.height };
};

const decodeImage = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('This drawing could not be decoded. Export it as SVG, PNG or JPG and try again.'));
  image.src = source;
});


/** The set-up steps after the start screen (step 0): the files, then an overview to confirm or edit. Store details and
 *  zone demand follow. */
const STEPS = ['Upload files', 'Overview', 'Store details'] as const;
/** The set-up page a reload returns to (sessionStorage, per browser tab). */
const SETUP_PAGE_KEY = 'retail-twin-setup-page';
type Step = 0 | 1 | 2 | 3;

/** Every file the floor-plan upload takes, 3D models and 2D drawings alike, on one line. */
const PLAN_FORMATS = ['SKP', 'DAE', 'GLB', 'OBJ', 'DXF', 'SVG', 'PNG', 'JPG', 'PDF'];
const PLAN_ACCEPT = '.skp,.dae,.glb,.gltf,.obj,.dxf,.svg,.png,.jpg,.jpeg,.pdf,.docx';
const ZONE_FORMATS = ['PDF', 'PNG', 'JPG', 'SVG', 'DXF'];
const ZONE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.svg,.dxf';


/** Saves an uploaded file back to the user's computer, so they can check what went in. */
function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Red over each fixture that overlaps something or sits outside the walls, as in Design (plan metres). */
function InvalidMarks({ objects }: { objects: FloorPlan['objects'] }) {
  return (
    <g pointerEvents="none" data-testid="invalid-marks">
      {objects.map((o) => (
        <rect key={o.id} x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth} transform={`translate(${o.x} ${o.y}) rotate(${o.rotation})`} fill={INVALID_COLOR} fillOpacity={0.22} stroke={INVALID_COLOR} strokeWidth={0.12} />
      ))}
    </g>
  );
}

export function ImportPage() {
  const project = useProject((state) => state.project);
  const reduceMotion = useReducedMotion();
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<LandingPhase>('idle');
  const [showExample, setShowExample] = useState(false);
  const [showHowTo, setShowHowTo] = useState(false);
  /** 3D overview: drag turns the view, or with the hand on, moves it. */
  const [hand, setHand] = useState(false);
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [prepared, setPrepared] = useState<PreparedFile | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [scaleMode, setScaleMode] = useState<'drawing' | 'calibrate'>('drawing');
  const [drawingWidth, setDrawingWidth] = useState(NaN);
  const [knownDistance, setKnownDistance] = useState(5);
  const [points, setPoints] = useState<{ x: number; y: number }[]>([]);
  const [previewMode, setPreviewMode] = useState<'2d' | '3d'>('2d');
  /** A 3D model being reviewed: the backend's GLB (kept until confirm) and the plan read from it. */
  const [model, setModel] = useState<{ glb: ArrayBuffer; result: ImportResult; name: string; ext: string; asset: string } | null>(null);
  const [showZones, setShowZones] = useState(true);
  /** The zone layout (step 3, or dropped with a model), lined up in step 4 and accepted into zonedPlan. */
  const [zoningFile, setZoningFile] = useState<File | null>(null);
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [zonedPlan, setZonedPlan] = useState<FloorPlan | null>(null);
  const [zoningByHand, setZoningByHand] = useState(false);
  const [zoneError, setZoneError] = useState('');
  const acceptZoning = useCallback((fp: FloorPlan) => { setZonedPlan(fp); }, []);
  /** Where the user is in the guided flow: 0 is the start screen, 1–4 the steps. */
  const [step, setStep] = useState<Step>(0);
  // The overview opens in 3D; Plan (2D) is one click away.
  useEffect(() => { if (step === 2) setPreviewMode('3d'); }, [step]);
  const [form, setForm] = useState<{ file: File; read: ClientFormRead } | null>(null);
  const [formNote, setFormNote] = useState('');
  /** The plan last saved to the project from this page (Confirm, or an edit in Design). */
  const [committedPlan, setCommittedPlan] = useState<FloorPlan | null>(null);

  const busy = phase === 'feeding' || phase === 'processing' || phase === 'success' || phase === 'transitioning';
  useActivity(phase === 'feeding', `Uploading ${fileName || 'your file'}`);
  useActivity(phase === 'processing', model ? 'Reading the 3D model' : 'Reading the drawing');
  useActivity(phase === 'success' || phase === 'transitioning', 'Opening Design');
  const pixelsPerMeter = prepared && points.length === 2 && knownDistance > 0 ? dist(points[0], points[1]) / knownDistance : null;
  // The scale in use: the backend's automatic scale prefills the field (PLAN-4 decision 5); the user's width or Calibrate overrides it.
  const chosenMpu = scaleMode === 'calibrate' ? (pixelsPerMeter ? 1 / pixelsPerMeter : null) : drawingWidth > 0 && prepared ? drawingWidth / prepared.widthUnits : null;
  const mapped = !!result?.scale.metresPerUnit && !!chosenMpu && Math.abs(result.scale.metresPerUnit - chosenMpu) <= chosenMpu * 1e-6;
  const mappedHint = mapped && result ? importSummary(result, zonedPlan?.zones.length) : 'Reading drawing…';
  // Hint line: where the scale came from, the mapped summary, then any warning (disagreement or assumed scale) as its own sentence.
  const evidence = result?.scale.source === 'user' ? null : result?.scale.evidence;
  const scaleEvidence = evidence ? (/^[a-z]/.test(evidence) ? `Scale from ${evidence}` : evidence) : null;
  const scaleHint = `${[scaleEvidence, mappedHint].filter(Boolean).join(' · ')}${result?.scale.note ? `. ${result.scale.note}` : ''}`;
  const draftPlan = useMemo(() => {
    if (!prepared || !result) return null;
    const u = prepared.underlay;
    const underlay: Underlay | null = u && importUnderlay(result, { ...prepared.frame, w: prepared.widthPx }, u.dataUrl, prepared.name, u.pxWidth, u.pxHeight);
    return planFromImport(result, { name: prepared.name, type: prepared.format.ext as ImportSourceType, underlay });
  }, [prepared, result]);
  const modelPlan = useMemo(() => {
    if (!model) return null;
    const ref: Model3dRef = { asset: model.asset, fileName: model.name, format: model.result.model?.format ?? 'glb', triangles: model.result.model?.triangles ?? 0, showShell: true };
    return planFromImport(model.result, { name: model.name, type: model.ext as ImportSourceType, underlay: null, model3d: ref });
  }, [model]);
  /** The plan read from the file: the model's, or the drawing's at the chosen scale. */
  const basePlan = model ? modelPlan : draftPlan;
  const planReady = model ? !!modelPlan : mapped && !!draftPlan;
  /** Back from editing in Design: the overview shows the saved plan, and there is nothing left to import. */
  const returning = useSetupReturn((s) => s.active);
  /** Saved, and still the plan on screen: a changed file or zone layout is saved again. */
  const committed = !!committedPlan && committedPlan === (zonedPlan ?? basePlan);
  const saved = step === 2 && (!basePlan || committed);
  const shownPlan = (step >= 1 && step <= 2 && (zonedPlan || basePlan)) || project.floorPlan;
  const wallCount = shownPlan.objects.filter((object) => object.kind === 'wall').length;
  const fixtureCount = shownPlan.objects.filter((object) => ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(object.kind)).length;

  useEffect(() => {
    const preventFileNavigation = (event: globalThis.DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
    };
    document.addEventListener('dragover', preventFileNavigation);
    document.addEventListener('drop', preventFileNavigation);
    return () => {
      document.removeEventListener('dragover', preventFileNavigation);
      document.removeEventListener('drop', preventFileNavigation);
    };
  }, []);

  // The logo in the workflow bar: back to the start page.
  useEffect(() => {
    const home = () => setStep(0);
    window.addEventListener('rt:home', home);
    return () => window.removeEventListener('rt:home', home);
  }, []);

  // Back from Design (the way back from an edit): straight to the overview of the saved plan.
  useEffect(() => {
    if (returning) {
      // Back from editing in Design: the page it was opened from. The edit is over, so a later reload uses the
      // remembered set-up page below instead.
      const page = useSetupReturn.getState().page;
      setStep(2); // store details and zone demand moved to Set Up Simulation
      // The page is kept: React's development mode runs this twice, and the second run must land on the same page.
      setSetupReturn(false, page);
      return;
    }
    // A reload mid set-up comes back to the page it was on, once the plan is saved in the project.
    let page = 0;
    try { page = Number(sessionStorage.getItem(SETUP_PAGE_KEY)); } catch { /* storage unavailable */ }
    if (page >= 2 && page <= 4 && project.floorPlan.objects.length) setStep(2);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      if ((step === 2 && saved) || step >= 3) sessionStorage.setItem(SETUP_PAGE_KEY, String(step));
      else if (step <= 1) sessionStorage.removeItem(SETUP_PAGE_KEY);
    } catch { /* not kept: fine */ }
  }, [step, saved]);

  // A changed scale maps the parsed file again; it is not uploaded again.
  useEffect(() => {
    if (phase !== 'review' || !prepared || !chosenMpu || mapped) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      mapRaw(prepared.raw, chosenMpu).then((next) => { if (!stale) setResult(next); }, (reason: Error) => { if (!stale) fail(reason.message); });
    }, 350);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [phase, prepared, chosenMpu, mapped]);

  const clearFile = () => {
    setModel(null);
    setPlanFile(null);
    setZoningFile(null);
    setZonedPlan(null);
    setZoningByHand(false);
    setCommittedPlan(null);
    setForm(null);
    setFormNote('');
    setPrepared(null);
    setResult(null);
    setFileName('');
    setPoints([]);
    setError('');
    setPhase('idle');
  };

  /** The project card's arrow: open this store's overview ("Does your floor plan look right?"). */
  const openWorkspace = () => setStep(2);

  const useSample = (event: MouseEvent<HTMLElement>) => {
    if (!project.isDemo && project.floorPlan.objects.length && !window.confirm('Load the sample floor plan? Your current project will be replaced.')) return;
    enterWorkspace(() => {
      useProject.getState().loadSample();
      goto('editor');
    }, originOf(event.currentTarget));
  };

  const fail = (message: string) => {
    setError(message);
    setPhase('error');
  };

  const prepareFile = async (file: File) => {
    clearFile();
    setPlanFile(file);
    const extension = extOf(file.name);
    const format = formatFor(extension === 'jpeg' ? 'drawing.jpg' : file.name);
    if (!format) return fail(`“${extension || 'unknown'}” is not supported. Choose SKP, DAE, GLB, OBJ, DXF, SVG, PNG, JPG or PDF.`);
    if (!file.size) return fail('This file is empty. Choose another floor plan.');
    if (format.support === 'planned') return fail(`${format.label} is not supported yet. Choose a 2D floor plan.`);
    if (format.support === 'model') {
      if (file.size > MODEL_MAX_BYTES) return fail(`This model is ${(file.size / 1048576).toFixed(1)} MB. Maximum size is ${MODEL_MAX_BYTES / 1048576} MB.`);
      setFileName(file.name);
      setPhase('feeding');
      try {
        await wait(reduceMotion ? 0 : 460);
        setPhase('processing');
        const { glb, result: read } = await importModel(file);
        const asset = `model-${Date.now().toString(36)}`;
        holdModel(asset, glb); // the overview's 3D shows the real fixtures before the plan is saved
        setModel({ glb, result: read, name: file.name, ext: format.ext, asset });
        setPhase('review');
      } catch (reason) {
        fail((reason as Error).message || 'The model could not be read. Please try another file.');
      }
      return;
    }
    if (file.size > MAX_BYTES) return fail(`This file is ${(file.size / 1048576).toFixed(1)} MB. Maximum size is 25 MB.`);

    setFileName(file.name);
    setPhase('feeding');
    try {
      await wait(reduceMotion ? 0 : 460);
      setPhase('processing');
      let preview: Pick<PreparedFile, 'dataUrl' | 'frame' | 'widthPx' | 'heightPx' | 'underlay'> | null = null;
      if (format.ext === 'svg') {
        const info = inspectSvg(await readAs(file, 'text'));
        if (!info || info.w <= 0 || info.h <= 0) throw new Error('This SVG could not be parsed or has no drawing dimensions.');
        const dataUrl = await readAs(file, 'dataUrl');
        const image = await decodeImage(dataUrl);
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('This SVG has no visible drawing dimensions.');
        const underlay = file.size <= SVG_UNDERLAY_MAX_BYTES ? { dataUrl, pxWidth: info.w, pxHeight: info.h } : null;
        preview = { dataUrl, frame: { x: info.x, y: info.y }, widthPx: info.w, heightPx: info.h, underlay };
      } else if (format.ext === 'png' || format.ext === 'jpg') {
        const image = await decodeImage(await readAs(file, 'dataUrl'));
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Drawing dimensions could not be read.');
        const underlay = downscale(image);
        preview = { dataUrl: underlay.dataUrl, frame: { x: 0, y: 0 }, widthPx: image.naturalWidth, heightPx: image.naturalHeight, underlay };
      }
      const raw = await parseFile(file);
      const first = await mapRaw(raw);
      if (!preview) {
        const { minX, minY, maxX, maxY } = raw.bounds;
        if (!(maxX > minX && maxY > minY)) throw new Error('No drawing geometry was found in this file.');
        preview = { dataUrl: rawPreview(raw), frame: { x: minX, y: minY }, widthPx: maxX - minX, heightPx: maxY - minY, underlay: null };
      }
      const mpu = first.scale.metresPerUnit;
      const widthUnits = mpu && first.floorPlan.widthM > 0 ? first.floorPlan.widthM / mpu : raw.bounds.maxX - raw.bounds.minX;
      setPrepared({ name: file.name, size: file.size, format, raw, widthUnits, ...preview });
      setResult(first);
      setDrawingWidth(mpu ? widthUnits * mpu : NaN);
      setPoints([]);
      setScaleMode('drawing'); // never auto-switch to Calibrate: it stays an optional override
      setPhase('review');
    } catch (reason) {
      fail((reason as Error).message || 'The floor plan could not be prepared. Please try another file.');
    }
  };

  /** A file dropped next to a model: a client form (Word, or a PDF the form reader accepts) or else a zoning plan. */
  const addExtra = async (file: File) => {
    const ext = extOf(file.name);
    if (ext === 'docx' || ext === 'pdf') {
      const read = await readClientForm(file).catch((e: Error) => ({ formId: '', values: {}, reading: null, warnings: [], error: e.message }) as ClientFormRead);
      if (!read.error && read.formId) { setForm({ file, read }); setFormNote(read.warnings.join(' ')); return; }
      if (ext === 'docx' || read.formId) { setFormNote(read.error || 'This Word file is not the client form.'); return; }
    }
    const format = formatFor(ext === 'jpeg' ? 'drawing.jpg' : file.name);
    if (format?.support === 'model' || !format || format.support === 'planned') { setFormNote(`${file.name} can't be used as a zone layout. Use a PDF, PNG, SVG or DXF.`); return; }
    setZonedPlan(null);
    setZoningByHand(false);
    setZoningFile(file);
  };

  /** The model goes first; with a model already open, 2D files fill the zoning-plan and client-form slots. A 2D file alone keeps today's import. */
  const takeFiles = async (files: File[]) => {
    const isModel = (f: File) => formatFor(f.name)?.support === 'model';
    // An OBJ's .mtl companion is not needed: materials are read by name from the OBJ itself.
    const sorted = [...files].filter((f) => extOf(f.name) !== 'mtl').sort((a, b) => Number(isModel(b)) - Number(isModel(a)));
    if (!sorted.length) return;
    const withModel = isModel(sorted[0]);
    if (!withModel && model) { for (const f of sorted) await addExtra(f); return; }
    await prepareFile(sorted[0]);
    for (const f of sorted.slice(1)) await addExtra(f);
  };

  /** Back to step 1 with nothing chosen. */
  const restart = () => { clearFile(); setStep(1); };

  /** A zone layout chosen in step 3: any 2D drawing; it is lined up with the plan in step 4. */
  const takeZoning = (file: File | undefined) => {
    if (!file) return;
    const format = formatFor(extOf(file.name) === 'jpeg' ? 'drawing.jpg' : file.name);
    if (!format || format.support === 'model' || format.support === 'planned') { setZoneError(`${file.name} can't be used as a zone layout. Use a PDF, PNG, JPG, SVG or DXF.`); return; }
    setZoneError('');
    setZonedPlan(null);
    setZoningByHand(false);
    setZoningFile(file);
  };

  /** Saves the plan (with its zones once lined up) and the client form dropped with it; false if the user cancels. */
  const commitPlan = async (): Promise<boolean> => {
    if (committed || !basePlan) return true;
    if (!planReady) return false;
    const chosen = zonedPlan ?? basePlan;
    let plan = chosen;
    if (model) {
      const stored = await putModel(model.asset, model.glb);
      if (!stored) plan = { ...plan, source: { ...plan.source, notes: [...plan.source.notes, 'This browser could not store the 3D model, so its real shapes show until you reload; after that, objects use catalogue shapes.'] } };
    }
    // The first save starts a new project: nothing (store type, categories, notes, client form) carries over from the last one,
    // so the client form and the AI fill the store in from these files alone.
    if (!committedPlan) useProject.getState().newBlank();
    useProject.getState().replaceFloorPlan(plan);
    if (form) {
      // The form's notes (rows that matched nothing, a partial visit mix, close matches) show on the Scenario page,
      // as they do when the form is uploaded there.
      const review = applyClientForm(form.read, form.file.name);
      useProject.getState().setFormNotice({ error: '', review, where: 'setup' });
    }
    setCommittedPlan(chosen);
    return true;
  };

  /** Saves the plan and opens Design on the given step; editing keeps the way back to the overview. */
  const finish = async (event: MouseEvent<HTMLElement> | undefined, open: FlowStep, editing = false) => {
    const origin = event ? originOf(event.currentTarget) : undefined;
    if (!(await commitPlan())) return;
    setSetupReturn(editing, step === 3 ? 3 : 2, open);
    // A zone layout not yet lined up here goes on to Design, to be lined up on its Zones step.
    if (zoningFile && !zonedPlan) takeZoningFile(zoningFile);
    requestStep(open);
    setPhase('success');
    await wait(reduceMotion ? 40 : 360);
    setPhase('transitioning');
    enterWorkspace(() => goto('editor'), origin);
  };

  const dropFile = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (busy) return;
    const files = Array.from(event.dataTransfer.files);
    if (phase === 'dragging') setPhase('idle');
    if (!files.length) return;
    if (step >= 3) takeZoning(files[0]);
    else void takeFiles(files);
  };
  // Only an empty slot shows the drag state, so dragging over a plan being checked never loses it.
  const canDrag = !busy && (phase === 'idle' || phase === 'error' || phase === 'dragging');

  const prompt = phase === 'dragging' ? 'Release to upload' : phase === 'feeding' ? `Uploading ${fileName}…` : phase === 'processing' ? (fileName ? `Reading ${fileName}…` : 'Reading…') : 'Drop your floor plan here';
  const pickFile = () => { if (!busy) fileRef.current?.click(); };
  const fp = shownPlan;
  const enterStep = reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.23, 1, 0.32, 1] as const };
  const calibrating = step === 2 && !!prepared && scaleMode === 'calibrate';
  const planRead = phase === 'review' && !!basePlan;
  const zoneRef = useRef<HTMLInputElement>(null);
  const [zoneOver, setZoneOver] = useState(false);
  /** Take the floor plan away but keep a chosen zone layout and client info. */
  const removePlan = () => { const keep = zoningFile; const keepForm = form; clearFile(); setZoningFile(keep); setForm(keepForm); };
  const infoRef = useRef<HTMLInputElement>(null);
  const [infoOver, setInfoOver] = useState(false);
  const [infoBusy, setInfoBusy] = useState(false);
  const [infoError, setInfoError] = useState('');
  useActivity(infoBusy, 'Reading the client info');
  /** Client info chosen in step 1: read now, applied to the store when the plan is saved (commitPlan). */
  const takeInfo = async (file: File | undefined) => {
    if (!file) return;
    if (!['pdf', 'docx'].includes(extOf(file.name))) { setInfoError(`${file.name} can't be read as client info. Use a PDF or Word file.`); return; }
    setInfoError('');
    setFormNote('');
    setInfoBusy(true);
    try {
      const read = await readClientForm(file);
      if (read.error) { setInfoError(read.error); return; }
      setForm({ file, read });
      if (read.warnings.length) setFormNote(read.warnings.join(' '));
    } catch (e) {
      setInfoError((e as Error).message || 'The client info could not be read.');
    } finally {
      setInfoBusy(false);
    }
  };
  const zonesShown = zonedPlan?.zones ?? (saved ? project.floorPlan.zones : []);
  /** The store the overview shows: the saved plan, else the one being checked (with its zones once lined up). */
  const overviewPlan = saved ? project.floorPlan : zonedPlan ?? basePlan;
  /** Fixtures that overlap something or sit outside the walls: marked red on the plan, with a prompt to fix them. */
  const invalidIds = useMemo(() => (overviewPlan ? findInvalidObjectIds(overviewPlan.objects, overviewPlan.widthM, overviewPlan.depthM) : new Set<string>()), [overviewPlan]);
  const invalidMarks = overviewPlan && invalidIds.size > 0 && step === 2 ? <InvalidMarks objects={overviewPlan.objects.filter((o) => invalidIds.has(o.id))} /> : null;
  /** Wide screens show the plan and 3D side by side; narrower ones keep the Plan / 3D switch. */
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1200px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1200px)');
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const dual = false && wide;
  /** Whether the overview card has anything to show: the scale to check, a zone layout to line up or its result, or no zones yet. */
  /** The overview card holds only what needs doing: lining up a zone layout, or the note that there are no zones yet. */
  /** No zone layout and no zones drawn: Confirm waits until zones are added in Design. */
  const needsZones = !zoningFile && !zonesShown.length;
  // No zone layout uploaded and no zones yet: zones are a must, so the overview gives way to a "draw your zones" screen.
  const zoneGate = step === 2 && needsZones;
  /** Why "Looks correct" can't be pressed yet, said under it (no zones has its own screen). */
  const confirmWhy = step !== 2 || busy ? null
    : prepared && !committed && !mapped ? 'Set the drawing width to continue'
      : !saved && !planReady ? 'Still reading the plan…'
        : null;
  const overviewCard = !!zoningFile && !zonedPlan && !!basePlan;
  /** The plan's header: the file and its scale, before it is saved. */
  const planHead = !committed && (!!model || !!prepared);
  /** From Store details on, and on the overview once saved, the page shows the project's own plan. */
  const showSaved = saved || step >= 3;
  /** The plan drawing: with zones once there are some, red over any fixture that needs fixing. */
  const plan2d = (showSaved && project.floorPlan.zones.length) || (zonedPlan && !showSaved)
    ? <FloorPlanPreview fp={showSaved ? project.floorPlan : zonedPlan!} cats={project.context.categories} showZones paletteZones className="h-full w-full">{invalidMarks}</FloorPlanPreview>
    : basePlan || showSaved
      ? <ArchPlan fp={showSaved ? project.floorPlan : basePlan!} cats={project.context.categories} className="h-full w-full">{invalidMarks}</ArchPlan>
      : null;
  /** "Looks correct": save the plan and go on to Set Up Simulation (the store and zone demand come first there). */
  /** What the plan is missing (blocks) or should be checked (warns), shown in a pop-up instead of going on. */
  const [planIssues, setPlanIssues] = useState<ReturnType<typeof layoutChecks> | null>(null);
  const confirm = async (event?: MouseEvent<HTMLElement>, anyway = false) => {
    // Read where the click came from now: after the await, React has let go of the event's element.
    const origin = event?.currentTarget ? originOf(event.currentTarget) : undefined;
    if (!(await commitPlan())) return;
    const issues = layoutChecks(useProject.getState().project).filter((c) => (c.id === 'entrance' || c.id === 'checkout' || c.id === 'reach') && c.status !== 'pass');
    if (issues.length && !(anyway && issues.every((c) => c.status === 'warn'))) { setPlanIssues(issues); return; }
    setPlanIssues(null);
    toPersona(origin);
  };

  const toPersona = (origin?: { x: number; y: number }) => {
    setSetupReturn(false);
    try { sessionStorage.removeItem(SETUP_PAGE_KEY); } catch { /* fine */ }
    useProject.getState().markDesignDone();
    enterWorkspace(() => goto('scenario'), origin);
  };

  const back = (label: string, onClick: () => void) => (
    <button type="button" className="arch-back" disabled={busy} onClick={onClick}><ArrowLeft size={13} /> {label}</button>
  );

  return (
    <div
      className={cx('landing-screen arch', phase === 'dragging' && 'landing-is-dragging', step >= 1 && 'arch-flat')}
      onDragOver={(event) => { event.preventDefault(); if (canDrag && step <= 1) setPhase('dragging'); }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (!next || !(event.currentTarget as HTMLElement).contains(next as Node)) setPhase((current) => current === 'dragging' ? 'idle' : current);
      }}
      onDrop={dropFile}
    >
      <div className="arch-sheet" aria-hidden="true" />
      <header className="arch-bar">
        {/* The logo only on the start screen; on the steps the progress bar has the whole width. */}
        {step < 1 && (
          <a className="arch-brand" href="#/import" aria-label="Twinkle home">
            <img className="arch-brand-mark" src={logoUrl} alt="" />
            <span>Twinkle</span>
            <span className="arch-brand-tag">Retail Digital Twin</span>
          </a>
        )}
        {/* On the set-up steps the app's workflow tabs sit in the bar, with Set-up opened to show its own steps. The start
            screen keeps its plain header. */}
        {step >= 1
          ? <WorkflowNav setup={{ labels: [...STEPS], current: step, goTo: (n) => (n === 1 ? (committedPlan || saved ? undefined : () => setStep(1)) : n === 2 ? (step > 2 ? () => setStep(2) : undefined) : step === 2 && saved ? () => setStep(3) : undefined) }} />
          : <p className="arch-kicker arch-bar-kicker">Simulate shoppers &amp; generate new layouts, before you build</p>}
      </header>

      <input
        ref={fileRef}
        type="file"
        hidden
        accept={PLAN_ACCEPT}
        multiple
        aria-label="Choose a floor plan"
        onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; if (files.length) void takeFiles(files); }}
      />
      <input
        ref={zoneRef}
        type="file"
        hidden
        accept={ZONE_ACCEPT}
        aria-label="Choose a zone layout"
        onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; takeZoning(file); }}
      />

      <main className="arch-main">
        {/* The way back sits in the same place on every step: top left, under the header. */}
        {step >= 2 && (
          <div className="arch-backbar">
            {saved ? back('Back to upload', () => { setSetupReturn(false); restart(); }) : back('Back to upload', () => setStep(1))}
          </div>
        )}
        {/* The upload step is the upload options alone, centred: no preview beside them. */}
        <section className="arch-stage" data-solo={step === 1 ? '' : undefined} data-stack={step === 2 ? '' : undefined} data-focus={step === 3 ? '' : undefined}>
        <motion.section className="arch-panel" aria-label="Twinkle" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.3, ease: [0.23, 1, 0.32, 1] }}>
          {step === 0 && (
            <motion.div key="start" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-title">
                <span className="arch-title-red">Simulate your store.</span>
                <br /><span>Find a better layout before you build.</span>
              </h1>
              <p className="arch-lede">Import your floor plan, see how shoppers move through it, and generate a better layout, all before anything is built.</p>
              <div className="arch-actions">
                <Button type="button" variant="primary" className="arch-glass-dark h-10 px-4" disabled={busy} onClick={() => {
                  // Asked once, here: from now on Edit and Confirm only save the files uploaded in this set-up.
                  if (!project.isDemo && project.floorPlan.objects.length && !window.confirm('Start a new project? Your current project will be replaced once you save the new floor plan.')) return;
                  setError(''); setPhase('idle'); setSetupReturn(false); setStep(1);
                }}>Start a new project <ArrowRight size={14} /></Button>
                <Button type="button" className="arch-glass-light h-10 px-4" disabled={busy} onClick={useSample}><LayoutTemplate size={15} /> Explore sample</Button>
              </div>
              <p className="arch-start-note">
                We’ll guide you through it step by step.
              </p>
            </motion.div>
          )}


          {step === 1 && (
            <motion.div key="upload" className="arch-step arch-up" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-step-title">Import your store files</h1>
              <p className="arch-step-lede">Upload the floor plan you want to simulate.<br />Add a zone layout to label its areas, and client info to help set your shopper mix.</p>

              {/* The three files as cards, each with a small drawing of what it is. Drop a file on a card or choose one. */}
              <div className="uc">
                <div className={cx('uc-card', planRead && 'is-done', phase === 'dragging' && 'is-over')} onDragOver={(event) => { event.preventDefault(); if (canDrag) setPhase('dragging'); }} onDrop={dropFile}>
                  <div className="uc-art" data-tint="blue"><PlanArt /></div>
                  <strong>Floor plan <em data-kind="req">Required</em></strong>
                  <p>{busy ? prompt : <>The store you want to simulate.<br />SketchUp, CAD, PDF or image.</>}</p>
                  {planRead ? (
                    <span className="uc-file">
                      <Check size={12} strokeWidth={3} /><span className="truncate">{model?.name ?? prepared?.name}</span>
                      {planFile && <button type="button" aria-label="Download the floor plan" title="Download" onClick={() => downloadFile(planFile)}><Download size={12} /></button>}
                      <button type="button" aria-label="Remove the floor plan" title="Remove" onClick={removePlan}><X size={12} /></button>
                    </span>
                  ) : (
                    <button type="button" className="uc-pick" disabled={busy} onClick={pickFile} title={PLAN_FORMATS.join(' · ')}>{busy ? <LogoLoader size="sm" /> : <Upload size={14} />} Choose file</button>
                  )}
                  {phase === 'feeding' && <motion.div className="landing-file-flight" initial={reduceMotion ? { opacity: 0 } : { x: -45, y: 20, scale: 1, opacity: 0 }} animate={reduceMotion ? { opacity: 0 } : { x: 0, y: 38, scale: 0.2, opacity: [0, 1, 1, 0] }} transition={reduceMotion ? { duration: 0.1 } : { duration: 0.52, ease: [0.23, 1, 0.32, 1] }}><FileUp size={16} /><span>{fileName}</span></motion.div>}
                </div>

                <div
                  className={cx('uc-card', zoningFile && 'is-done', zoneOver && 'is-over')}
                  onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); setZoneOver(true); }}
                  onDragLeave={() => setZoneOver(false)}
                  onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setZoneOver(false); takeZoning(event.dataTransfer.files?.[0]); }}
                >
                  <div className="uc-art" data-tint="sand"><ZonesArt /></div>
                  <strong>Zone layout <em>Optional</em></strong>
                  <p>Names each area, so we know what sells where. <button type="button" className="uc-link" onClick={() => setShowExample((v) => !v)}>Example</button></p>
                  {zoningFile ? (
                    <span className="uc-file">
                      <Check size={12} strokeWidth={3} /><span className="truncate">{zoningFile.name}</span>
                      <button type="button" aria-label="Download the zone layout" title="Download" onClick={() => downloadFile(zoningFile)}><Download size={12} /></button>
                      <button type="button" aria-label="Remove the zone layout" title="Remove" onClick={() => { setZoningFile(null); setZonedPlan(null); }}><X size={12} /></button>
                    </span>
                  ) : (
                    <button type="button" className="uc-pick" onClick={() => zoneRef.current?.click()} title={ZONE_FORMATS.join(' · ')}><Upload size={14} /> Choose file</button>
                  )}
                </div>

                <div
                  className={cx('uc-card', form && 'is-done', infoOver && 'is-over')}
                  onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); setInfoOver(true); }}
                  onDragLeave={() => setInfoOver(false)}
                  onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setInfoOver(false); if (!infoBusy) void takeInfo(event.dataTransfer.files?.[0]); }}
                >
                  <div className="uc-art" data-tint="peach"><ClientArt /></div>
                  <strong>Client info <em>Optional</em></strong>
                  <p>{infoBusy ? 'Reading… a brief can take a minute.' : 'A client form or brief that helps shape your shopper mix.'}</p>
                  {form ? (
                    <span className="uc-file">
                      <Check size={12} strokeWidth={3} /><span className="truncate">{form.file.name}</span>
                      <button type="button" aria-label="Download the client info" title="Download" onClick={() => downloadFile(form.file)}><Download size={12} /></button>
                      <button type="button" aria-label="Remove the client info" title="Remove" onClick={() => { setForm(null); setFormNote(''); }}><X size={12} /></button>
                    </span>
                  ) : (
                    <button type="button" className="uc-pick" disabled={infoBusy} onClick={() => infoRef.current?.click()} title="PDF · Word">{infoBusy ? <LogoLoader size="sm" /> : <Upload size={14} />} {infoBusy ? 'Reading…' : 'Choose file'}</button>
                  )}
                </div>
              </div>
              {showExample && createPortal(
                <div className="uc-modal" role="dialog" aria-modal="true" aria-label="Zone layout example" onClick={() => setShowExample(false)} onKeyDown={(event) => { if (event.key === 'Escape') setShowExample(false); }}>
                  <motion.div className="uc-modal-card" onClick={(event) => event.stopPropagation()} initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
                    <div className="uc-modal-head">
                      <div>
                        <strong>What a zone layout looks like</strong>
                        <p>Your floor plan with each area outlined and named. We use the names to know what sells where.</p>
                      </div>
                      <button type="button" autoFocus aria-label="Close" onClick={() => setShowExample(false)}><X size={16} /></button>
                    </div>
                    <ZoneExample />
                  </motion.div>
                </div>,
                document.body,
              )}
              {zoneError && <p className="landing-scale-hint arch-step-error" role="alert"><Info size={12} /> {zoneError}</p>}
              <input ref={infoRef} type="file" hidden accept=".pdf,.docx" aria-label="Choose the client info" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void takeInfo(file); }} />
              {infoError && <p className="landing-scale-hint arch-step-error" role="alert"><Info size={12} /> {infoError}</p>}
              {formNote && <p className="landing-scale-hint mt-1"><Info size={12} /> {formNote}</p>}

              <div className="uc-foot">
                {back('Back', () => { clearFile(); setStep(0); })}
                <button type="button" className="uc-next" disabled={!planRead || busy || infoBusy} onClick={() => setStep(2)}>Continue <ArrowRight size={15} /></button>
              </div>
            </motion.div>
          )}

          {step === 2 && (
            zoneGate ? (
            <motion.div key="nozones" className="arch-step nz" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <div className="nz-art"><DrawZonesArt /></div>
              <span className="nz-tag">No zone layout uploaded</span>
              <h1 className="arch-step-title">Draw your zones</h1>
              <p className="arch-step-lede">Outline each area on your plan so we know what sells where. <button type="button" className="uc-link" onClick={() => setShowHowTo(true)}>How to draw zones</button></p>
              <button type="button" className="nz-go" disabled={busy || (!saved && !planReady)} onClick={(event) => void finish(event, 'zones', true)}><Pencil size={15} /> Start drawing</button>
              <div className="nz-alt">
                <span className="nz-alt-icon"><Upload size={17} /></span>
                <div><strong>Already have a zone layout?</strong><p>Upload it instead of drawing.</p></div>
                <button type="button" onClick={() => zoneRef.current?.click()} title={ZONE_FORMATS.join(' · ')}>Upload zone layout</button>
              </div>
              {zoneError && <p className="landing-scale-hint arch-step-error" role="alert"><Info size={12} /> {zoneError}</p>}
              {showHowTo && createPortal(
                <div className="uc-modal" role="dialog" aria-modal="true" aria-label="How to draw zones" onClick={() => setShowHowTo(false)} onKeyDown={(event) => { if (event.key === 'Escape') setShowHowTo(false); }}>
                  <motion.div className="uc-modal-card nz-how" onClick={(event) => event.stopPropagation()} initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
                    <div className="uc-modal-head">
                      <div>
                        <strong>How to draw zones</strong>
                        <p>A zone is one sales area, such as Skincare or Tills. Shoppers only stop at fixtures inside a zone.</p>
                      </div>
                      <button type="button" autoFocus aria-label="Close" onClick={() => setShowHowTo(false)}><X size={16} /></button>
                    </div>
                    <ol className="nz-steps">
                      <li><span className="nz-num">1</span><div className="nz-pic"><HowShapeArt /></div><strong>Pick a shape</strong><p>Rectangle, ellipse or a free shape for odd corners.</p></li>
                      <li><span className="nz-num">2</span><div className="nz-pic"><HowDragArt /></div><strong>Drag over the area</strong><p>Cover every fixture that belongs to it.</p></li>
                      <li><span className="nz-num">3</span><div className="nz-pic"><HowNameArt /></div><strong>Name it</strong><p>Type a name like Skincare in the list on the left.</p></li>
                    </ol>
                    <p className="nz-how-foot"><MousePointer2 size={13} /> Fixtures left outside every zone look faded, and shoppers walk past them.</p>
                  </motion.div>
                </div>,
                document.body,
              )}
            </motion.div>
            ) : (
            <motion.div key="overview" className="arch-step ov-step" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-step-title">Does your floor plan look right?</h1>
              {overviewCard && <div className="arch-step-card">
                {zoningFile && !zonedPlan && basePlan && <ZoningReview auto byHand={zoningByHand} key={`${zoningFile.name}:${zoningByHand}`} plan={basePlan} file={zoningFile} cats={project.context.categories} onAccept={acceptZoning} onCancel={() => { setZoningFile(null); setZoningByHand(false); }} />}
              </div>}
            </motion.div>
            )
          )}

          {error && step <= 1 && <div className="landing-error arch-error" role="alert" aria-live="assertive"><Info size={15} /><div><p>{error}</p><button type="button" className="landing-retry" onClick={() => { clearFile(); fileRef.current?.click(); }}>Choose another file</button></div></div>}
        </motion.section>

        {step !== 1 && step !== 3 && !zoneGate && <motion.section className="arch-view" aria-label={step >= 2 ? 'Overview of your store' : 'Interactive store layout preview'} initial={reduceMotion ? false : { opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.42, delay: 0.05, ease: [0.23, 1, 0.32, 1] }}>
          {/* The plan's header on the overview: the file and its scale. */}
          {step === 2 && planHead && !!prepared && (
            <div className="arch-plan-head">
              {prepared && !committed && (
                <>
                  <div className="arch-plan-head-file">
                    <div className="landing-review-heading"><span><FileUp size={14} /> {prepared.name}</span></div>
                    <Segmented size="sm" value={scaleMode} onChange={(value) => setScaleMode(value)} options={[{ value: 'drawing', label: 'From drawing' }, { value: 'calibrate', label: 'Calibrate' }]} />
                  </div>
                  {scaleMode === 'calibrate' ? (
                    <div className="landing-scale-row">
                      <Field label="Known distance" className="w-36"><NumberInput value={knownDistance} min={0.1} step={0.1} suffix="m" onChange={setKnownDistance} /></Field>
                      <span className="landing-scale-hint">{points.length < 2 ? <><Ruler size={13} /> Click two points on the drawing ({points.length}/2)</> : `${pixelsPerMeter!.toFixed(1)} px/m · ${mappedHint}`}</span>
                    </div>
                  ) : (
                    <div className="landing-scale-row">
                      <Field label="Drawing width" className="w-36"><NumberInput value={drawingWidth} min={0.1} step={0.1} suffix="m" onChange={setDrawingWidth} /></Field>
                      <span className="landing-scale-hint">{chosenMpu ? scaleHint : 'Enter the drawing width or use Calibrate.'}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {step === 0 ? (
            <LandingCanvas fp={fp} cats={project.context.categories} mode={previewMode} onMode={setPreviewMode} showZones={showZones} onZones={setShowZones} />
          ) : (
            <div className="arch-preview" data-testid="model-review-preview">
              {/* The overview can be turned into 3D (not while calibrating: that needs the drawing itself). */}
              {step === 2 && invalidIds.size > 0 && previewMode === '2d' && (
                <span className="ov-chip" role="status" title="Overlapping something or outside the walls. Fix them in Edit design.">{invalidIds.size} fixture{invalidIds.size === 1 ? '' : 's'} to check</span>
              )}
              {step === 2 && !calibrating && overviewPlan && (
                <div className="ov-seg" role="group" aria-label="Overview view">
                  <button type="button" aria-pressed={previewMode === '2d'} onClick={() => setPreviewMode('2d')}>2D</button>
                  <button type="button" aria-pressed={previewMode === '3d'} onClick={() => setPreviewMode('3d')}>3D</button>
                </div>
              )}
              {step === 2 && !calibrating && overviewPlan && previewMode === '3d' ? (
                <div className="arch-3d">
                  <Scene3D plan={overviewPlan} readOnly paletteZones dragPan={hand} />
                  <div className="zp-tools ov-3d-tools">
                    <button type="button" aria-label="Move the view (hand)" aria-pressed={hand} title={hand ? 'Hand on: drag moves the view. Click to turn instead.' : 'Drag turns the view. Click for the hand to move it.'} onClick={() => setHand((h) => !h)}><Hand size={14} /></button>
                    <button type="button" aria-label="Turn left" title="Turn left" onClick={() => view3d('left')}><RotateCcw size={14} /></button>
                    <button type="button" aria-label="Turn right" title="Turn right" onClick={() => view3d('right')}><RotateCw size={14} /></button>
                    <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => view3d('in')}><Plus size={14} /></button>
                    <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => view3d('out')}><Minus size={14} /></button>
                    <button type="button" aria-label="See the whole store" title="See the whole store" onClick={() => view3d('fit')}><Maximize2 size={13} /></button>
                  </div>
                </div>
              ) : calibrating && prepared ? (
                <div className="arch-calib">
                  <img
                    src={prepared.dataUrl}
                    alt={`Preview of ${prepared.name}`}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      const x = (event.clientX - rect.left) / rect.width * prepared.widthPx;
                      const y = (event.clientY - rect.top) / rect.height * prepared.heightPx;
                      if (x < 0 || y < 0 || x > prepared.widthPx || y > prepared.heightPx) return;
                      setPoints((previous) => previous.length >= 2 ? [{ x, y }] : [...previous, { x, y }]);
                    }}
                  />
                  {points.length > 0 && (
                    <svg viewBox={`0 0 ${prepared.widthPx} ${prepared.heightPx}`} preserveAspectRatio="none" aria-hidden="true">
                      {points.length === 2 && <line x1={points[0].x} y1={points[0].y} x2={points[1].x} y2={points[1].y} />}
                      {points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r={prepared.widthPx / 160} />)}
                    </svg>
                  )}
                </div>
              ) : dual ? (
                <div className="arch-dual">
                  <div className="arch-dual-2d">{plan2d}</div>
                  <div className="arch-dual-3d" aria-label="3D view"><span className="arch-dual-tag">3D</span><div className="arch-3d"><Scene3D plan={overviewPlan!} readOnly /></div></div>
                </div>
              ) : step === 2 && plan2d ? (
                <ZoomPan className="ov-zoom">{plan2d}</ZoomPan>
              ) : plan2d ?? (
                <span className="landing-scale-hint"><LogoLoader size="xs" /> Reading the drawing…</span>
              )}
            </div>
          )}
          {step === 0 && <footer className="arch-titleblock">
            <div className="arch-tb-wide"><span>Project</span><strong>{fp.name}</strong></div>
            <div><span>Footprint</span><strong>{fp.widthM.toFixed(0)} × {fp.depthM.toFixed(0)} m</strong></div>
            <div><span>Fixtures</span><strong>{fixtureCount}</strong></div>
            <div><span>Walls</span><strong>{wallCount}</strong></div>
            <div><span>Zones</span><strong>{fp.zones.length}</strong></div>
            <button type="button" className="arch-tb-open" aria-label="Open the floor plan overview" title="Open the floor plan overview" onClick={openWorkspace}><ArrowUpRight size={16} /></button>
          </footer>}
        </motion.section>}
        {step === 2 && !zoneGate && (<>
          <div className="ov-actions">
            <button type="button" className="ov-edit" disabled={busy || (!saved && !planReady)} title="Fix walls, doors and fixtures that came in wrong" onClick={(event) => void finish(event, 'layout', true)}><PenLine size={14} /> Edit floor plan</button>
            <button type="button" className="ov-edit" data-nudge={needsZones ? '' : undefined} disabled={busy || (!saved && !planReady)} title="Draw or adjust the zones and what each one sells" onClick={(event) => void finish(event, 'zones', true)}><LayoutTemplate size={14} /> Edit zones</button>
            {prepared && !committed
              ? <button type="button" className="ov-ok" disabled={!mapped || !draftPlan || needsZones} title={needsZones ? 'Add zones first' : undefined} onClick={(event) => void confirm(event)}><Check size={15} strokeWidth={2.6} /> Looks correct</button>
              : <button type="button" className="ov-ok" disabled={busy || (!saved && !planReady) || needsZones} title={needsZones ? 'Add zones first' : undefined} onClick={(event) => void confirm(event)}><Check size={15} strokeWidth={2.6} /> Looks correct</button>}
          </div>
          {confirmWhy && <p className="arch-confirm-why ov-why" role="status">{confirmWhy}</p>}
          {planIssues && createPortal(
            <div className="uc-modal" role="dialog" aria-modal="true" aria-label="Your floor plan needs a few things" onClick={() => setPlanIssues(null)} onKeyDown={(event) => { if (event.key === 'Escape') setPlanIssues(null); }}>
              <motion.div className="uc-modal-card pi" onClick={(event) => event.stopPropagation()} initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
                <div className="uc-modal-head">
                  <div>
                    <strong>{planIssues.some((c) => c.status === 'fail') ? 'Your floor plan is missing something' : 'Check your floor plan'}</strong>
                    <p>{planIssues.some((c) => c.status === 'fail') ? 'Shoppers need these to walk through the store. Add them in the editor, then come back.' : 'You can carry on, but the simulation may not be what you expect.'}</p>
                  </div>
                  <button type="button" autoFocus aria-label="Close" onClick={() => setPlanIssues(null)}><X size={16} /></button>
                </div>
                <ul className="pi-list">
                  {planIssues.map((c) => (
                    <li key={c.id} data-status={c.status}>
                      <span className="pi-icon" aria-hidden>{c.id === 'entrance' ? <DoorOpen size={18} /> : c.id === 'checkout' ? <ShoppingCart size={18} /> : <Route size={18} />}</span>
                      <div>
                        <strong>{c.id === 'entrance' ? 'No entrance / exit' : c.id === 'checkout' ? 'No checkout counter' : 'Some zones can’t be reached'}</strong>
                        <p>{c.id === 'entrance' ? 'Shoppers come in and leave through it.' : c.id === 'checkout' ? 'Shoppers who buy walk to one before they leave.' : c.detail}</p>
                      </div>
                      <em>{c.status === 'fail' ? 'Required' : 'Check'}</em>
                    </li>
                  ))}
                </ul>
                <div className="pi-actions">
                  {planIssues.every((c) => c.status === 'warn') && <button type="button" className="ov-edit" onClick={(event) => void confirm(event, true)}>Continue anyway</button>}
                  <button type="button" className="ov-ok" onClick={(event) => { setPlanIssues(null); void finish(event, 'layout', true); }}><PenLine size={14} /> Edit floor plan</button>
                </div>
              </motion.div>
            </div>,
            document.body,
          )}
        </>)}
        </section>

        {error && <div className="sr-only" role="status" aria-live="polite">{error}</div>}
        <span className="sr-only" role="status" aria-live="polite">{phase === 'processing' ? `Preparing ${fileName}` : phase === 'success' ? 'Floor plan prepared' : ''}</span>
      </main>
    </div>
  );
}

/* Small drawings for the upload cards, in the page's indigo with soft fills. */
const INK = '#3d5a9c';
function PlanArt() {
  return (
    <svg viewBox="0 0 150 90" width={150} height={90} aria-hidden>
      <rect x={10} y={8} width={130} height={74} rx={6} fill="#fff" stroke={INK} strokeWidth={3} />
      {[26, 40, 54].map((x) => <rect key={x} x={x} y={20} width={7} height={34} rx={2} fill="#c6d2ea" />)}
      <rect x={86} y={20} width={40} height={10} rx={3} fill="#c6d2ea" />
      <circle cx={114} cy={58} r={10} fill="#c6d2ea" />
      <line x1={22} y1={68} x2={48} y2={68} stroke={INK} strokeWidth={3} strokeLinecap="round" />
      <rect x={62} y={78} width={24} height={8} fill="#e9eef7" />
      <path d="M62 82 A 20 20 0 0 1 82 64" fill="none" stroke="#93a7cf" strokeWidth={1.5} strokeDasharray="3 3" />
    </svg>
  );
}
function ZonesArt() {
  return (
    <svg viewBox="0 0 150 90" width={150} height={90} aria-hidden>
      <rect x={10} y={6} width={130} height={78} rx={6} fill="#fff" stroke={INK} strokeWidth={3} />
      <rect x={18} y={14} width={56} height={34} rx={4} fill="#f8d6c2" />
      <rect x={80} y={14} width={52} height={22} rx={4} fill="#d4ebd9" />
      <rect x={18} y={54} width={56} height={22} rx={4} fill="#fae3a6" />
      <rect x={80} y={42} width={52} height={34} rx={4} fill="#d3ddf0" />
      <line x1={24} y1={22} x2={40} y2={22} stroke="#d0763f" strokeWidth={3} strokeLinecap="round" />
      <line x1={86} y1={22} x2={102} y2={22} stroke="#3f8a55" strokeWidth={3} strokeLinecap="round" />
      <line x1={24} y1={66} x2={38} y2={66} stroke="#a3791b" strokeWidth={3} strokeLinecap="round" />
      <line x1={88} y1={54} x2={108} y2={54} stroke={INK} strokeWidth={3} strokeLinecap="round" />
    </svg>
  );
}
function ClientArt() {
  return (
    <svg viewBox="0 0 150 90" width={150} height={90} aria-hidden>
      <rect x={20} y={10} width={44} height={74} rx={5} fill="#fff" stroke={INK} strokeWidth={3} />
      <rect x={32} y={5} width={20} height={10} rx={3} fill={INK} />
      {[28, 38, 48, 58].map((y, k) => <line key={y} x1={29} y1={y} x2={k === 3 ? 46 : 55} y2={y} stroke="#c6d2ea" strokeWidth={3} strokeLinecap="round" />)}
      <circle cx={92} cy={46} r={7} fill="#f6d3bd" />
      <circle cx={108} cy={38} r={8} fill="#f8e2a4" />
      <circle cx={124} cy={46} r={6} fill="#d4ebd9" />
      <path d="M80 72 a12 12 0 0 1 24 0 z" fill="#e08a5a" />
      <path d="M95 72 a13 13 0 0 1 26 0 z" fill={INK} />
      <path d="M114 72 a10 10 0 0 1 20 0 z" fill="#4f9a66" />
    </svg>
  );
}

/** The "draw your zones" picture: a plan with two named areas and a third being drawn. */
function DrawZonesArt() {
  return (
    <svg viewBox="0 0 360 240" aria-hidden>
      <path d="M70 40 H250 V30 H290 V200 H180 M160 200 H70 Z" fill="#fff" stroke="#1f2430" strokeWidth="3" strokeLinejoin="round" />
      <rect x="86" y="54" width="104" height="72" rx="6" fill="#fdd9c4" />
      <rect x="98" y="64" width="38" height="6" rx="3" fill="#e08a5e" />
      <rect x="206" y="46" width="68" height="58" rx="6" fill="#cfe9da" />
      <rect x="216" y="56" width="30" height="6" rx="3" fill="#3f9a63" />
      {[96, 122, 148].map((x) => <rect key={x} x={x} y="142" width="16" height="38" rx="3" fill="#f1efea" stroke="#c9c6bf" strokeWidth="1.4" />)}
      <rect x="196" y="118" width="82" height="66" rx="2" fill="#eef0fb" stroke="#3d5a9c" strokeWidth="2.2" strokeDasharray="6 4" />
      <circle cx="226" cy="150" r="13" fill="#fff" stroke="#8b9bd6" strokeWidth="1.6" />
      <rect x="248" y="140" width="22" height="10" rx="3" fill="#fff" stroke="#8b9bd6" strokeWidth="1.6" />
      {[[196, 118], [278, 118], [196, 184]].map(([x, y]) => <rect key={`${x}${y}`} x={x - 5} y={y - 5} width="10" height="10" rx="2.5" fill="#fff" stroke="#3d5a9c" strokeWidth="2" />)}
      <path d="M276 182 l0 26 l7 -7 l6 12 l5 -2.5 l-6 -12 l10 0 Z" fill="#1f2430" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M44 74 l3 7 l7 1 l-5 5 l1 7 l-6 -4 l-6 4 l1 -7 l-5 -5 l7 -1 Z" fill="#f2d16b" opacity="0.8" />
      <circle cx="316" cy="70" r="5" fill="#dfe3f5" /><circle cx="48" cy="170" r="4" fill="#cfe9da" />
    </svg>
  );
}

function HowShapeArt() {
  return (
    <svg viewBox="0 0 120 70" aria-hidden>
      <rect x="10" y="20" width="30" height="30" rx="3" fill="#eef0fb" stroke="#3d5a9c" strokeWidth="2" />
      <ellipse cx="60" cy="35" rx="15" ry="15" fill="#fff" stroke="#b9c2dc" strokeWidth="2" />
      <path d="M86 50 L84 24 L100 18 L112 34 L104 52 Z" fill="#fff" stroke="#b9c2dc" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function HowDragArt() {
  return (
    <svg viewBox="0 0 120 70" aria-hidden>
      {[28, 44, 60].map((x) => <rect key={x} x={x} y="22" width="10" height="26" rx="2" fill="#f1efea" stroke="#c9c6bf" strokeWidth="1.2" />)}
      <rect x="18" y="12" width="66" height="46" rx="2" fill="#3d5a9c" fillOpacity="0.08" stroke="#3d5a9c" strokeWidth="2" strokeDasharray="5 3" />
      <path d="M82 56 l0 16 l4.5 -4.5 l4 8 l3.2 -1.6 l-4 -8 l6.3 0 Z" fill="#1f2430" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" transform="translate(0 -10)" />
    </svg>
  );
}

function HowNameArt() {
  return (
    <svg viewBox="0 0 120 70" aria-hidden>
      <rect x="10" y="20" width="100" height="30" rx="7" fill="#fff" stroke="#3d5a9c" strokeWidth="1.8" />
      <rect x="20" y="31" width="8" height="8" rx="2" fill="#e08a5e" />
      <text x="36" y="39.5" fontSize="11" fontWeight="600" fill="#1f2430" fontFamily="Inter, system-ui, sans-serif">Skincare</text>
      <rect x="84" y="28" width="1.6" height="14" fill="#3d5a9c" />
    </svg>
  );
}




