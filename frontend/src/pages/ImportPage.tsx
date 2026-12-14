import { ArrowLeft, ArrowRight, ArrowUpRight, Box, Check, Clock, Download, FileText, FileUp, Info, LayoutTemplate, Maximize2, PenLine, Ruler, Sparkles, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { enterWorkspace, originOf } from '../components/LandingTransition';
import { goto, WorkflowNav } from '../components/AppShell';
import { Button, Field, NumberInput, Segmented, cx } from '../components/ui';
import { STORE_TYPE_QUESTION, StoreTypeFields } from '../components/StoreTypePicker';
import { isCheckoutCategory, isCheckoutZone } from '../domain/checkoutArea';
import { DemandActions, ZonePull } from '../editor/StoreCategories';
import { estimateChecked } from '../domain/categoryEstimate';
import { patchZone } from '../editor/actions';
import { runCategoryEstimate } from '../editor/useCategoryEstimate';
import { designProgress } from '../domain/progress';
import { ZoningReview, rawPreview } from '../components/ZoningReview';
import { ZoomablePlan, type PlanView } from '../components/ZoomablePlan';
import { FloorPlanPreview, reviewZoneColour } from '../components/FloorPlanPreview';
import { ZoneExample } from '../components/ZoneExample';
import { FormZoneMatch } from '../components/FormZoneMatch';
import { requestStep, setSetupReturn, takeZoningFile, useSetupReturn, type FlowStep } from '../editor/flowState';
import { LandingCanvas } from '../components/LandingCanvas';
import { Scene3D } from '../editor/Scene3D';
import { ArchPlan } from '../components/ArchPlan';
import { dist, findInvalidObjectIds } from '../domain/geometry';
import { INVALID_COLOR } from '../editor/highlightStyle';
import { extOf, formatFor, importSummary, importUnderlay, inspectSvg, planFromImport, type FormatInfo } from '../domain/importers';
import type { FilledFrom, FloorPlan, ImportSourceType, Model3dRef, Underlay, Zone } from '../domain/types';
import { applyClientForm, readClientForm, type ClientFormRead } from '../api/clientFormActions';
import { importModel, mapRaw, parseFile, type ImportResult, type RawPrimitives } from '../api/importApi';
import { isPersonaNote, unmatchedText } from '../domain/clientForm';
import { putModel } from '../store/modelAssets';
import { useProject } from '../store/projectStore';
import { PixelLoader, useActivity } from '../components/Activity';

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

/** What reading the client info filled in, and what is left to do, in one line for Store details. */
function formSummary(read: ClientFormRead, name: string, review: ReturnType<typeof applyClientForm>): string {
  const here = review.unmatched.filter((u) => u.kind !== 'mrt').length + review.warnings.filter((w) => !isPersonaNote(w)).length;
  const persona = review.warnings.filter(isPersonaNote).length;
  return `${read.formId === 'plain-document-ai' ? `Read by the AI from ${name}. Check each value against the brief.` : `Filled in from ${name}.`}${here ? ` ${here} thing${here === 1 ? '' : 's'} to check below.` : ''}${persona ? ` ${persona} note${persona === 1 ? '' : 's'} for the Persona page.` : ''}`;
}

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

  // Back from Design (the way back from an edit): straight to the overview of the saved plan.
  useEffect(() => {
    if (returning) {
      // Back from editing in Design: the page it was opened from. The edit is over, so a later reload uses the
      // remembered set-up page below instead.
      const page = useSetupReturn.getState().page;
      setStep(page === 3 || page === 4 ? 3 : 2); // 4 was Zone demand, now part of store details
      // The page is kept: React's development mode runs this twice, and the second run must land on the same page.
      setSetupReturn(false, page);
      return;
    }
    // A reload mid set-up comes back to the page it was on, once the plan is saved in the project.
    let page = 0;
    try { page = Number(sessionStorage.getItem(SETUP_PAGE_KEY)); } catch { /* storage unavailable */ }
    if (page >= 2 && page <= 4 && project.floorPlan.objects.length) setStep(Math.min(page, 3) as Step);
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

  const openWorkspace = (event: MouseEvent<HTMLElement>) => enterWorkspace(() => goto('editor'), originOf(event.currentTarget));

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
        setModel({ glb, result: read, name: file.name, ext: format.ext, asset: `model-${Date.now().toString(36)}` });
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
      setFormMsg({ tone: 'ok', text: '', read: form.read, name: form.file.name });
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

  const dropFile = (event: DragEvent<HTMLDivElement>) => {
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
  /** Whether the overview card has anything to show: the scale to check, a zone layout to line up or its result, or no zones yet. */
  /** The overview card holds only what needs doing: lining up a zone layout, or the note that there are no zones yet. */
  /** No zone layout and no zones drawn: Confirm waits until zones are added in Design. */
  const needsZones = !zoningFile && !zonesShown.length;
  const overviewCard = !!zoningFile && !zonedPlan && !!basePlan;
  /** The plan's header: the file and its scale, before it is saved. */
  const planHead = !committed && (!!model || !!prepared);
  /** From Store details on, and on the overview once saved, the page shows the project's own plan. */
  const showSaved = saved || step >= 3;
  /** The plan drawing: with zones once there are some, red over any fixture that needs fixing. */
  const plan2dFp = (showSaved && project.floorPlan.zones.length) || (zonedPlan && !showSaved)
    ? { fp: showSaved ? project.floorPlan : zonedPlan!, zoned: true }
    : basePlan || showSaved
      ? { fp: showSaved ? project.floorPlan : basePlan!, zoned: false }
      : null;
  /** The plan drawing at a zoom (the whole plan when none is given). */
  const renderPlan2d = (view?: PlanView) => !plan2dFp ? null : plan2dFp.zoned
    ? <FloorPlanPreview fp={plan2dFp.fp} cats={project.context.categories} showZones paletteZones view={view} className="h-full w-full">{invalidMarks}</FloorPlanPreview>
    : <ArchPlan fp={plan2dFp.fp} cats={project.context.categories} view={view} className="h-full w-full">{invalidMarks}</ArchPlan>;
  /** The overview's Plan / 3D switch. */
  const viewSwitch = (
    <div className="arch-seg" role="group" aria-label="Overview view">
      <button type="button" aria-pressed={previewMode === '2d'} onClick={() => setPreviewMode('2d')}>Plan</button>
      <button type="button" aria-pressed={previewMode === '3d'} onClick={() => setPreviewMode('3d')}>3D</button>
    </div>
  );
  /** Why Confirm can't be pressed yet, said under it (none while it can). */
  const confirmWhy = step !== 2 || busy ? null
    : needsZones ? 'Add zones to continue'
      : prepared && !committed && !mapped ? 'Set the drawing width to continue'
        : !saved && !planReady ? 'Still reading the plan…'
          : null;
  const progress = designProgress(project);
  const ctx = project.context;
  const confirm = async () => { if (await commitPlan()) setStep(3); };

  // Store details: the client form, read and applied here as on the Persona page.
  const formRef = useRef<HTMLInputElement>(null);
  const [formBusy, setFormBusy] = useState(false);
  /** What reading the form came to: an error, or the form read (its summary counts what is still left to check, live). */
  const [formMsg, setFormMsg] = useState<{ tone: 'ok' | 'warn'; text: string; read?: ClientFormRead; name?: string } | null>(null);
  useActivity(formBusy, 'Reading the client form');
  /** Store details: the zone row under the pointer (lit on the mini-map), and the full-size plan overlay. */
  const [hoverZone, setHoverZone] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  useEffect(() => {
    if (!planOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPlanOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [planOpen]);
  const fillFromForm = async (file: File | undefined) => {
    if (!file) return;
    setFormBusy(true);
    setFormMsg(null);
    try {
      const read = await readClientForm(file);
      if (read.error) { setFormMsg({ tone: 'warn', text: read.error }); return; }
      const review = applyClientForm(read, file.name);
      useProject.getState().setFormNotice({ error: '', review, where: 'setup' });
      setFormMsg({ tone: 'ok', text: '', read, name: file.name });
    } catch (e) {
      setFormMsg({ tone: 'warn', text: (e as Error).message || 'The form could not be read.' });
    } finally {
      setFormBusy(false);
    }
  };
  const formFile = ctx.clientForm?.file;
  const formReview = useProject((s) => s.formNotice.review);
  /** The form's notes that belong here: rows that matched nothing on the plan, and notes about zones or the file. */
  const setupLeft = formReview?.unmatched.filter((u) => u.kind === 'zone' || u.kind === 'entrance') ?? [];
  const setupNotes = formReview?.warnings.filter((w) => !isPersonaNote(w)) ?? [];
  const setReview = (review: NonNullable<typeof formReview>) => useProject.getState().setFormNotice({ review });
  const isForm = (f: FilledFrom | undefined) => f?.kind === 'client-form';
  /** A zone's pull under its row; zones sharing a name share one pull, shown on the first of them. */
  const pullCat = (z: Zone) => {
    const cat = ctx.categories.find((c) => c.id === z.categoryId);
    if (!cat) return null;
    // A checkout area is where shoppers pay, not why they come: it has no pull (as in Design).
    if (isCheckoutCategory(cat) || isCheckoutZone(z)) return <p className="arch-zone-src"><span>Checkout area: where shoppers pay, so no pull to set</span></p>;
    const zones = project.floorPlan.zones.filter((x) => x.categoryId === cat.id);
    if (zones[0].id !== z.id) return <p className="arch-zone-src"><span>Pull: same as {zones[0].name} (zone {project.floorPlan.zones.indexOf(zones[0]) + 1})</span></p>;
    return <ZonePull cat={cat} zones={zones} />;
  };
  const formTip = (f: FilledFrom) => [f.file, f.page ? `p.${f.page}` : null, f.label].filter(Boolean).join(' · ');
  const zonesFromForm = project.floorPlan.zones.filter((z) => isForm(z.from?.description) || isForm(z.from?.brands) || isForm(z.from?.staffOnly)).length;
  /** Under each zone, once a form is in: what the form filled (to check), or that the form said nothing about it (to fill). */
  const zoneSource = (z: Zone) => {
    if (!formFile) return null;
    const f = z.from ?? {};
    const by = [f.description, f.brands, f.staffOnly].find(isForm);
    if (by) {
      const brands = isForm(f.brands) && z.brands?.length ? ` · brands: ${z.brands.join(', ')}` : '';
      return <p className="arch-zone-src is-form" title={formTip(by)}><Check size={11} strokeWidth={3} /> <span>{isForm(f.staffOnly) && !isForm(f.description) ? 'Staff only, from the client form' : 'From the client form, check it'}{brands}</span></p>;
    }
    if (z.staffOnly || z.description?.trim()) return null; // the designer's own words
    return <p className="arch-zone-src is-todo"><Info size={11} /> <span>Not in the client form yet: add what is sold here</span></p>;
  };
  /** What still stops Generate demand, in words. */
  const detailsTodo = [!progress.storeType && 'choose the store type', !progress.zoneCount ? 'add zones' : progress.untoldZones.length > 0 && `name or describe ${progress.untoldZones.length} zone${progress.untoldZones.length === 1 ? '' : 's'}`].filter(Boolean);
  /** Demand asked for on this visit (or already confirmed): each zone then shows its pull, and Continue to Persona replaces Generate. */
  const [demandAsked, setDemandAsked] = useState(false);
  const demandShown = demandAsked || estimateChecked(ctx);
  const generate = () => { setDemandAsked(true); void runCategoryEstimate(); };
  const toPersona = (event: MouseEvent<HTMLElement>) => {
    const origin = originOf(event.currentTarget);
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
      className={cx('landing-screen arch', phase === 'dragging' && 'landing-is-dragging')}
      onDragOver={(event) => { event.preventDefault(); if (canDrag && step <= 1) setPhase('dragging'); }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (!next || !(event.currentTarget as HTMLElement).contains(next as Node)) setPhase((current) => current === 'dragging' ? 'idle' : current);
      }}
      onDrop={dropFile}
    >
      <div className="arch-sheet" aria-hidden="true" />
      <header className="arch-bar">
        <a className="arch-brand" href="#/import" aria-label="Retail Twin home">
          <span className="arch-brand-mark"><Box size={15} /></span>
          <span>Retail Twin</span>
          <span className="arch-brand-tag">Studio</span>
        </a>
        {/* On the set-up steps the app's workflow tabs sit in the bar, with Set-up opened to show its own steps. The start
            screen keeps its plain header. */}
        {step >= 1
          ? <WorkflowNav setup={{ labels: [...STEPS], current: step, goTo: (n) => (n === 1 ? (committedPlan || saved ? undefined : () => setStep(1)) : n === 2 ? (step > 2 ? () => setStep(2) : undefined) : step === 2 && saved ? () => setStep(3) : undefined) }} />
          : <p className="arch-kicker arch-bar-kicker">Retail layout planning &amp; shopper simulation</p>}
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
        {step >= 1 && (
          <div className="arch-backbar">
            {step === 1 ? back('Back', () => { clearFile(); setStep(0); })
              : step === 2 ? (saved ? back('Upload different files', () => { setSetupReturn(false); restart(); }) : back('Back to upload', () => setStep(1)))
              : back('Back to the overview', () => setStep(2))}
          </div>
        )}
        {/* The upload step is the upload options alone, centred: no preview beside them. */}
        <section className="arch-stage" data-solo={step === 1 ? '' : undefined} data-stack={step === 2 ? '' : undefined} data-focus={step === 3 ? '' : undefined}>
        <motion.section className="arch-panel" aria-label="Retail Twin studio" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.3, ease: [0.23, 1, 0.32, 1] }}>
          {step === 0 && (
            <motion.div key="start" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-title">
                <span className="arch-title-red">Plan the store.</span>
                <br /><span>Test it before it’s built.</span>
              </h1>
              <p className="arch-lede">Import your floor plan and models and simulate how shoppers move through your space.</p>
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
            <motion.div key="upload" className="arch-step" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-step-title">Upload your files</h1>
              <p className="arch-step-lede">Your floor plan, plus a zone layout and client info if you have them.</p>

              {/* 1 · The floor plan: the glass folder until a file is read, then the file on one line. */}
              {planRead ? (
                <div className="arch-file-done">
                  <span className="arch-file-done-icon"><Check size={14} strokeWidth={3} /></span>
                  <span className="min-w-0 flex-1"><b>Floor plan</b><span className="truncate">{model?.name ?? prepared?.name}</span></span>
                  {planFile && <button type="button" aria-label="Download the floor plan" title="Download" onClick={() => downloadFile(planFile)}><Download size={14} /></button>}
                  <button type="button" aria-label="Remove the floor plan" title="Remove" onClick={removePlan}><X size={14} /></button>
                </div>
              ) : (
                <div className="arch-import-wrap">
                  <span className="arch-folder-back" aria-hidden="true" />
                  <div
                    className="arch-import"
                    data-phase={phase}
                    role="group"
                    aria-label="Choose a floor plan"
                    onClick={(event) => { if (!(event.target as HTMLElement).closest('button')) pickFile(); }}
                    onDragOver={(event) => { event.preventDefault(); if (canDrag) setPhase('dragging'); }}
                    onDrop={dropFile}
                  >
                    <div className="arch-import-head">
                      <span className="arch-import-icon" aria-hidden="true">{busy ? <PixelLoader size="md" /> : <Upload size={17} />}</span>
                      <div className="arch-import-copy">
                        <strong>{prompt}</strong>
                        {!busy && <span>Required · or click to browse</span>}
                      </div>
                      <Button type="button" aria-label="Choose a floor plan" disabled={busy} onClick={pickFile}><Upload size={13} /> Choose file</Button>
                    </div>
                    <p className="arch-formats"><span>3D model or 2D drawing</span><code>{PLAN_FORMATS.join(' · ')}</code></p>
                    {phase === 'feeding' && <motion.div className="landing-file-flight" initial={reduceMotion ? { opacity: 0 } : { x: -45, y: 20, scale: 1, opacity: 0 }} animate={reduceMotion ? { opacity: 0 } : { x: 0, y: 38, scale: 0.2, opacity: [0, 1, 1, 0] }} transition={reduceMotion ? { duration: 0.1 } : { duration: 0.52, ease: [0.23, 1, 0.32, 1] }}><FileUp size={16} /><span>{fileName}</span></motion.div>}
                  </div>
                </div>
              )}

              {/* 2 · The zone layout: optional, with what it is. */}
              {zoningFile ? (
                <div className="arch-file-done">
                  <span className="arch-file-done-icon"><Check size={14} strokeWidth={3} /></span>
                  <span className="min-w-0 flex-1"><b>Zone layout</b><span className="truncate">{zoningFile.name}</span></span>
                  <button type="button" aria-label="Download the zone layout" title="Download" onClick={() => downloadFile(zoningFile)}><Download size={14} /></button>
                  <button type="button" aria-label="Remove the zone layout" title="Remove" onClick={() => { setZoningFile(null); setZonedPlan(null); }}><X size={14} /></button>
                </div>
              ) : (
                <div
                  className={cx('arch-zone-slot', zoneOver && 'is-over')}
                  role="group"
                  aria-label="Choose a zone layout"
                  onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); setZoneOver(true); }}
                  onDragLeave={() => setZoneOver(false)}
                  onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setZoneOver(false); takeZoning(event.dataTransfer.files?.[0]); }}
                >
                  <div className="arch-zone-slot-head">
                    <div className="min-w-0 flex-1">
                      <strong>Zone layout <span className="arch-optional">Optional</span><span className="arch-saves"><Clock size={10} strokeWidth={2.5} /> Saves time</span></strong>
                      <span>Your plan with each area marked and named.</span>
                    </div>
                    <Button type="button" onClick={() => zoneRef.current?.click()}><Upload size={13} /> Choose file</Button>
                  </div>
                  <details className="arch-zone-what">
                    <summary>What does one look like?</summary>
                    <ZoneExample className="mt-2" />
                  </details>
                  <p className="arch-formats arch-zone-formats"><span>No zone layout? Draw zones in Design.</span><code>{ZONE_FORMATS.join(' · ')}</code></p>
                </div>
              )}
              {zoneError && <p className="landing-scale-hint arch-step-error" role="alert"><Info size={12} /> {zoneError}</p>}

              {/* 3 · Client info: optional; read now, it fills in the store details once the plan is saved. */}
              {form ? (
                <div className="arch-file-done">
                  <span className="arch-file-done-icon"><Check size={14} strokeWidth={3} /></span>
                  <span className="min-w-0 flex-1"><b>Client info</b><span className="truncate">{form.file.name}</span></span>
                  <button type="button" aria-label="Download the client info" title="Download" onClick={() => downloadFile(form.file)}><Download size={14} /></button>
                  <button type="button" aria-label="Remove the client info" title="Remove" onClick={() => { setForm(null); setFormNote(''); }}><X size={14} /></button>
                </div>
              ) : (
                <div
                  className={cx('arch-zone-slot', infoOver && 'is-over')}
                  role="group"
                  aria-label="Choose the client info"
                  onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); setInfoOver(true); }}
                  onDragLeave={() => setInfoOver(false)}
                  onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setInfoOver(false); if (!infoBusy) void takeInfo(event.dataTransfer.files?.[0]); }}
                >
                  <div className="arch-zone-slot-head">
                    <div className="min-w-0 flex-1">
                      <strong>Client info <span className="arch-optional">Optional</span><span className="arch-saves"><Clock size={10} strokeWidth={2.5} /> Saves time</span></strong>
                      <span>{infoBusy ? 'Reading… a brief can take a minute.' : 'A client form or brief. Fills in the store details for you.'}</span>
                    </div>
                    <Button type="button" disabled={infoBusy} onClick={() => infoRef.current?.click()}>{infoBusy ? <><PixelLoader size="sm" /> Reading…</> : <><Upload size={13} /> Choose file</>}</Button>
                  </div>
                  <p className="arch-formats arch-zone-formats"><span>No client info? Type the details later.</span><code>PDF · WORD</code></p>
                </div>
              )}
              <input ref={infoRef} type="file" hidden accept=".pdf,.docx" aria-label="Choose the client info" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void takeInfo(file); }} />
              {infoError && <p className="landing-scale-hint arch-step-error" role="alert"><Info size={12} /> {infoError}</p>}
              {formNote && <p className="landing-scale-hint mt-1"><Info size={12} /> {formNote}</p>}

              <div className="arch-actions">
                <Button type="button" variant="primary" className="arch-glass-dark h-10 px-4" disabled={!planRead || busy || infoBusy} onClick={() => setStep(2)}>Continue <ArrowRight size={14} /></Button>
              </div>
            </motion.div>
          )}

          {step === 2 && (
            <motion.div key="overview" className="arch-step" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-step-title">Overview</h1>
              <p className="arch-step-lede">Here’s your store{zonesShown.length ? ' with its zones' : ''}. If it looks right, confirm. If not, edit the floor plan or the zones.</p>
              {/* One notice for what needs doing: zones to add (needed to continue) and fixtures to fix (marked red). */}
              {(invalidIds.size > 0 || needsZones) && (
                <p className="arch-invalid-note" data-tone={invalidIds.size > 0 ? undefined : 'info'} role="status">
                  <Info size={13} />
                  {needsZones && <>No zones yet: <button type="button" className="arch-link" disabled={busy || (!saved && !planReady)} onClick={(event) => void finish(event, 'zones', true)}>Edit zones</button> to draw them, or go back and add a zone layout, to continue.</>}
                  {needsZones && invalidIds.size > 0 && ' '}
                  {invalidIds.size > 0 && <>{needsZones ? 'Also, ' : ''}{invalidIds.size} fixture{invalidIds.size === 1 ? '' : 's'} overlap{invalidIds.size === 1 ? 's' : ''} something or sit{invalidIds.size === 1 ? 's' : ''} outside the walls, marked in red.{' '}
                  <button type="button" className="arch-link" disabled={busy || (!saved && !planReady)} onClick={(event) => void finish(event, 'layout', true)}>Edit floor plan</button> to fix {invalidIds.size === 1 ? 'it' : 'them'}.</>}
                </p>
              )}
              {overviewCard && <div className="arch-step-card">
                {zoningFile && !zonedPlan && basePlan && <ZoningReview auto byHand={zoningByHand} key={`${zoningFile.name}:${zoningByHand}`} plan={basePlan} file={zoningFile} cats={project.context.categories} onAccept={acceptZoning} onCancel={() => { setZoningFile(null); setZoningByHand(false); }} />}
              </div>}
              <div className="arch-actions">
                <Button type="button" className="arch-glass-light h-10 px-4" data-nudge={invalidIds.size > 0 && !needsZones ? '' : undefined} disabled={busy || (!saved && !planReady)} onClick={(event) => void finish(event, 'layout', true)}><PenLine size={14} /> Edit floor plan</Button>
                <Button type="button" className="arch-glass-light h-10 px-4" data-nudge={needsZones ? '' : undefined} disabled={busy || (!saved && !planReady)} onClick={(event) => void finish(event, 'zones', true)}><PenLine size={14} /> Edit zones</Button>
                {prepared && !committed
                  ? <Button type="button" variant="primary" className="arch-glass-dark h-10 px-4" disabled={!mapped || !draftPlan || needsZones} title={needsZones ? 'Add zones first' : undefined} onClick={() => void confirm()}>Confirm <ArrowRight size={14} /></Button>
                  : <Button type="button" variant="primary" className="arch-glass-dark h-10 px-4" disabled={busy || (!saved && !planReady) || needsZones} title={needsZones ? 'Add zones first' : undefined} onClick={() => void confirm()}>Confirm <ArrowRight size={14} /></Button>}
              </div>
              {confirmWhy && <p className="arch-confirm-why" role="status">{confirmWhy}</p>}
            </motion.div>
          )}

          {step === 3 && (
            <motion.div key="details" className="arch-step" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
              <h1 className="arch-step-title">Tell us about the store</h1>
              <p className="arch-step-lede">The more the AI knows about the store, the better it can estimate how each zone draws shoppers, and who they are on the Persona page.</p>

              {/* The highlighted shortcut: the client's form fills in most of this page. */}
              <section className="arch-form-cta" aria-labelledby="form-cta">
                <span className="arch-form-cta-icon" aria-hidden="true">{formBusy ? <PixelLoader size="sm" /> : <FileText size={18} />}</span>
                <div className="min-w-0 flex-1">
                  <h2 id="form-cta">Have the client’s form? Start here.</h2>
                  <p>Upload it (PDF or Word) and we’ll fill in the store type, zones, brands and shoppers as far as we can. You can check and change everything.</p>
                  {formFile && !formMsg && <p className="arch-form-cta-done"><Check size={12} strokeWidth={3} /> Filled in from {formFile}</p>}
                  {formMsg && <p className={cx('arch-form-cta-done', formMsg.tone === 'warn' && 'is-warn')}>{formMsg.tone === 'ok' ? <Check size={12} strokeWidth={3} /> : <Info size={12} />} {formMsg.read && formReview ? formSummary(formMsg.read, formMsg.name ?? '', formReview) : formMsg.text}</p>}
                </div>
                <Button type="button" variant="primary" className="arch-glass-dark shrink-0" disabled={formBusy} onClick={() => formRef.current?.click()}><Upload size={13} /> {formFile ? 'Upload again' : 'Upload client form'}</Button>
                <input ref={formRef} type="file" hidden accept=".pdf,.docx" aria-label="Choose the client form" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void fillFromForm(file); }} />
              </section>


              <div className="arch-step-card arch-details">
                <label className="arch-field-label" htmlFor="setup-store-type">{STORE_TYPE_QUESTION}</label>
                <StoreTypeFields selectId="setup-store-type" stacked />
                {formFile && (isForm(ctx.from?.retailType) || isForm(ctx.from?.customStoreType)
                  ? <p className="arch-zone-src is-form" title={formTip((ctx.from?.retailType ?? ctx.from?.customStoreType)!)}><Check size={11} strokeWidth={3} /> <span>From the client form, check it</span></p>
                  : !progress.storeType && <p className="arch-zone-src is-todo"><Info size={11} /> <span>Not in the client form: choose one</span></p>)}

                <label className="arch-field-label mt-2" htmlFor="setup-notes">Anything else the AI should know?</label>
                <textarea
                  id="setup-notes"
                  className="soft-control w-full resize-y px-2.5 py-2 text-[12.5px] leading-snug placeholder:text-faint"
                  rows={4}
                  maxLength={1500}
                  value={ctx.categoryNotes ?? ''}
                  placeholder="e.g. Carries Dior, Chanel and local indie brands. Mid-to-premium, near Orchard MRT. Mostly women aged 25–40, busiest after work and at weekends."
                  onChange={(event) => useProject.getState().patchContext({ categoryNotes: event.target.value })}
                />
                {formFile && isForm(ctx.from?.categoryNotes) && <p className="arch-zone-src is-form" title={formTip(ctx.from!.categoryNotes!)}><Check size={11} strokeWidth={3} /> <span>Summarised from the client brief, check it</span></p>}
                <p className="arch-field-hint">Brands carried, the kind of store, where it is, who shops there. Used for zone demand and the shopper mix.</p>
              </div>

              {/* The zones, with a small plan beside them: the numbers match, and the zone under the pointer lights up. */}
              <div className="arch-zones-wrap">
                {project.floorPlan.zones.length > 0 && (
                  <aside className="arch-minimap" aria-label="Plan of the zones">
                    <div className="arch-minimap-card">
                      <FloorPlanPreview fp={project.floorPlan} cats={project.context.categories} showZones paletteZones numbersOnly highlight={hoverZone} className="block h-auto w-full" />
                      <button type="button" className="arch-link" onClick={() => setPlanOpen(true)}><Maximize2 size={11} /> View plan</button>
                    </div>
                  </aside>
                )}
                {/* Everything the form said that needs a look here: zones and entrances it names that are not on the plan,
                    and notes about zones or the file. Each goes once it is answered. */}
                {formReview && (setupLeft.length > 0 || setupNotes.length > 0) && (
                  <section className="arch-form-left" aria-label="Check the client form">
                    <p className="arch-form-left-title"><Info size={12} /> Check the client form</p>
                    {setupLeft.filter((u) => u.kind === 'zone').map((u) => <FormZoneMatch key={`zone-${u.row}`} u={u} review={formReview} setReview={setReview} className="flex flex-wrap items-center gap-2" />)}
                    {setupLeft.filter((u) => u.kind === 'entrance').map((u) => (
                      <div key={`entrance-${u.row}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>{unmatchedText(u)}</span>
                        <button type="button" className="arch-link" onClick={(event) => void finish(event, 'layout', true)}>Fix in Design</button>
                        <button type="button" className="arch-link" onClick={() => setReview({ ...formReview, unmatched: formReview.unmatched.filter((x) => x !== u) })}>Leave it</button>
                      </div>
                    ))}
                    {setupNotes.length > 0 && (
                      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                        <ul className="list-disc pl-4">{setupNotes.map((w) => <li key={w}>{w}</li>)}</ul>
                        <button type="button" className="arch-link" onClick={() => setReview({ ...formReview, warnings: formReview.warnings.filter(isPersonaNote) })}>Got it</button>
                      </div>
                    )}
                  </section>
                )}
                <div className="arch-step-card arch-details">
                  <span className="arch-field-label">What is sold in each zone?</span>
                {demandShown && <p className="arch-field-hint -mt-1"><b>Pull</b> is how strongly a zone draws shoppers in this type of store: 1 rarely visited, 10 the main reason people come. The AI estimated each from the zone’s name and description; adjust any that look wrong, then confirm.</p>}
                {formFile && project.floorPlan.zones.length > 0 && <p className="arch-field-hint -mt-1">{zonesFromForm ? `${zonesFromForm} of ${project.floorPlan.zones.length} zones filled in from the client form. Check them${zonesFromForm < project.floorPlan.zones.length ? ', and fill in the rest' : ''}.` : 'The client form does not describe these zones, so fill them in here.'}</p>}
                {project.floorPlan.zones.length === 0 ? (
                  <div className="arch-no-zones">
                    <p><Info size={12} /> This plan has no zones yet. Demand is estimated zone by zone, so add them first: upload a zone layout or draw them on the plan.</p>
                    <Button type="button" className="arch-glass-light h-9 px-3" onClick={(event) => void finish(event, 'zones', true)}><PenLine size={13} /> Add zones</Button>
                  </div>
                ) : (
                  <ul className="arch-zone-list">
                    {project.floorPlan.zones.map((z, i) => (
                      <li key={z.id} data-hot={hoverZone === z.id ? '' : undefined} onMouseEnter={() => setHoverZone(z.id)} onMouseLeave={() => setHoverZone(null)} onFocus={() => setHoverZone(z.id)} onBlur={() => setHoverZone(null)}>
                        <span className="arch-zone-n" style={{ background: reviewZoneColour(i) }}>{i + 1}</span>
                        <div className="min-w-0 flex-1">
                          <input className="arch-zone-name" value={z.name} aria-label="Zone name" onChange={(event) => patchZone(z.id, { name: event.target.value })} />
                          <textarea
                            className="soft-control mt-1 w-full resize-none px-2 py-1.5 text-[12px] leading-snug placeholder:text-faint"
                            rows={2}
                            maxLength={600}
                            value={z.description ?? ''}
                            aria-label={`What is sold in ${z.name}`}
                            placeholder={z.staffOnly ? 'Staff only: no need to describe' : 'e.g. serums, moisturisers, sun care'}
                            onChange={(event) => patchZone(z.id, { description: event.target.value })}
                          />
                          {zoneSource(z)}
                          {demandShown && pullCat(z)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              </div>

              {demandShown ? (
                <>
                  <div className="arch-step-card arch-details"><DemandActions /></div>
                  <div className="arch-actions">
                    <Button type="button" variant="primary" className="arch-glass-dark h-10 px-4" disabled={!progress.ready} onClick={toPersona}>Continue to Persona <ArrowRight size={14} /></Button>
                  </div>
                {!progress.ready && (
                  <p className="landing-scale-hint mt-2"><Info size={12} /> {!progress.checkout
                    ? <>Add a checkout counter to the plan to continue: shoppers who buy walk to one before they leave. <button type="button" className="arch-link" onClick={(event) => void finish(event, 'layout', true)}>Add a checkout</button></>
                    : !progress.demand ? 'Confirm the zone demand above to continue.'
                    : !progress.storeType ? 'Choose the store type above to continue.'
                    : 'Name or describe every zone above to continue.'}</p>
                )}
                </>
              ) : (
                <>
                  <div className="arch-actions">
                    <Button type="button" variant="primary" className="arch-glass-dark h-10 px-4" disabled={detailsTodo.length > 0} onClick={generate}><Sparkles size={14} /> Generate demand</Button>
                  </div>
                  {detailsTodo.length > 0 && <p className="landing-scale-hint mt-2"><Info size={12} /> To generate demand, {detailsTodo.join(' and ')}.{!progress.zoneCount && <> <button type="button" className="arch-link" onClick={(event) => void finish(event, 'zones', true)}>Add zones</button></>}</p>}
                </>
              )}
            </motion.div>
          )}

          {error && step <= 1 && <div className="landing-error arch-error" role="alert" aria-live="assertive"><Info size={15} /><div><p>{error}</p><button type="button" className="landing-retry" onClick={() => { clearFile(); fileRef.current?.click(); }}>Choose another file</button></div></div>}
        </motion.section>

        {step !== 1 && step !== 3 && <motion.section className="arch-view" aria-label={step >= 2 ? 'Overview of your store' : 'Interactive store layout preview'} initial={reduceMotion ? false : { opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.42, delay: 0.05, ease: [0.23, 1, 0.32, 1] }}>
          {/* The plan's header on the overview: the file and its scale. */}
          {step === 2 && planHead && (
            <div className="arch-plan-head">
              {model && !committed && (
                <>
                  <div className="arch-plan-head-file">
                    <div className="landing-review-heading"><span><FileUp size={14} /> {model.name}</span></div>
                  </div>
                  <p className="landing-scale-hint">{importSummary(model.result, zonedPlan?.zones.length)} · {model.result.floorPlan.widthM.toFixed(1)} × {model.result.floorPlan.depthM.toFixed(1)} m</p>
                </>
              )}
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
              {step === 2 && !calibrating && overviewPlan && previewMode === '3d' ? (
                <>
                  <div className="arch-3d"><Scene3D plan={overviewPlan} readOnly /></div>
                  <div className="arch-toolbar">{viewSwitch}</div>
                </>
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
              ) : plan2dFp ? (
                <ZoomablePlan
                  widthM={plan2dFp.fp.widthM}
                  depthM={plan2dFp.fp.depthM}
                  resetKey={`${plan2dFp.fp.id}:${plan2dFp.zoned}`}
                  render={renderPlan2d}
                  lead={step === 2 && overviewPlan ? viewSwitch : undefined}
                />
              ) : (
                <span className="landing-scale-hint"><PixelLoader size="xs" /> Reading the drawing…</span>
              )}
            </div>
          )}
          <footer className="arch-titleblock">
            <div className="arch-tb-wide"><span>Project</span><strong>{fp.name}</strong></div>
            <div><span>Footprint</span><strong>{fp.widthM.toFixed(0)} × {fp.depthM.toFixed(0)} m</strong></div>
            <div><span>Fixtures</span><strong>{fixtureCount}</strong></div>
            <div><span>Walls</span><strong>{wallCount}</strong></div>
            <div><span>Zones</span><strong>{fp.zones.length}</strong></div>
            {step === 0 && <button type="button" className="arch-tb-open" aria-label="Open Design workspace" onClick={openWorkspace}><ArrowUpRight size={16} /></button>}
          </footer>
        </motion.section>}
        </section>

        {planOpen && step === 3 && (
          <div className="arch-plan-overlay" role="dialog" aria-modal="true" aria-label="Plan of the zones" onClick={() => setPlanOpen(false)}>
            <div className="arch-plan-overlay-card" onClick={(event) => event.stopPropagation()}>
              <button type="button" className="arch-plan-overlay-x" aria-label="Close the plan" autoFocus onClick={() => setPlanOpen(false)}><X size={16} /></button>
              <FloorPlanPreview fp={project.floorPlan} cats={project.context.categories} showZones paletteZones className="h-full w-full" />
            </div>
          </div>
        )}

        {error && <div className="sr-only" role="status" aria-live="polite">{error}</div>}
        <span className="sr-only" role="status" aria-live="polite">{phase === 'processing' ? `Preparing ${fileName}` : phase === 'success' ? 'Floor plan prepared' : ''}</span>
      </main>
    </div>
  );
}
