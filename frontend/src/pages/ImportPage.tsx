import { ArrowDownToLine, ArrowRight, ArrowUpRight, Box, CheckCircle2, FilePlus2, FileUp, Info, LayoutTemplate, Ruler, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { enterWorkspace, originOf } from '../components/LandingTransition';
import { Mascot, type MascotMood } from '../components/Mascot';
import { LandingBackdrop } from '../components/LandingBackdrop';
import { goto } from '../components/AppShell';
import { Field, NumberInput, Segmented, cx } from '../components/ui';
import { SourceChip } from '../components/SourceChip';
import { ZoningOptionalCard, ZoningReview, rawPreview, zoningCardVisible } from '../components/ZoningReview';
import { FloorPlanPreview, reviewZoneColour } from '../components/FloorPlanPreview';
import { Scene3D } from '../editor/Scene3D';
import { dist } from '../domain/geometry';
import { extOf, formatFor, importSummary, importUnderlay, inspectSvg, planFromImport, type FormatInfo } from '../domain/importers';
import type { FloorPlan, ImportSourceType, Model3dRef, Underlay } from '../domain/types';
import { applyClientForm, readClientForm, type ClientFormRead } from '../api/clientFormActions';
import { importModel, mapRaw, parseFile, type ImportResult, type RawPrimitives } from '../api/importApi';
import { putModel } from '../store/modelAssets';
import { useProject } from '../store/projectStore';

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


/** The three files the start-up page reads, in the order to drop them. */
const IMPORT_FILES = [
  { name: '3D model', use: '', formats: ['SKP', 'DAE', 'GLB', 'OBJ'] },
  { name: 'Zoning plan', use: 'Zones & entrances', formats: ['PDF'] },
  { name: 'Client form', use: 'Fills the Scenario tab', formats: ['PDF'] },
];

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
  /** Optional extras dropped with a model: a zoning plan (reviewed, then accepted into zonedPlan) and a client form (applied after import). */
  const [zoningFile, setZoningFile] = useState<File | null>(null);
  const [zonedPlan, setZonedPlan] = useState<FloorPlan | null>(null);
  const [skipZoning, setSkipZoning] = useState(false);
  const [zoningFit, setZoningFit] = useState<number | null>(null);
  const [zoningByHand, setZoningByHand] = useState(false);
  const modelReview = useRef<HTMLElement>(null);
  // The review sits below the hero: bring it into view when a model is read, and again when a zoning plan joins it.
  useEffect(() => {
    const el = modelReview.current;
    if (phase !== 'review' || !model || !el) return;
    // The card grows when the zoning plan's result arrives: keep its foot (Confirm) on screen each time it changes size.
    const show = () => el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: el.offsetHeight > window.innerHeight ? 'start' : 'end' });
    show();
    if (typeof ResizeObserver === 'undefined') return;
    let h = el.offsetHeight;
    const ro = new ResizeObserver(() => { if (el.offsetHeight !== h) { h = el.offsetHeight; show(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [phase, model, zoningFile, zonedPlan, reduceMotion]);
  const acceptZoning = useCallback((fp: FloorPlan, fit: number | null) => { setZonedPlan(fp); setZoningFit(fit); }, []);
  const [form, setForm] = useState<{ file: File; read: ClientFormRead } | null>(null);
  const [formNote, setFormNote] = useState('');

  const busy = phase === 'feeding' || phase === 'processing' || phase === 'success' || phase === 'transitioning';
  const mood: MascotMood = phase === 'dragging' ? 'noticing' : phase === 'feeding' ? 'feeding' : phase === 'success' || phase === 'transitioning' ? 'happy' : phase === 'error' ? 'confused' : 'idle';
  const pixelsPerMeter = prepared && points.length === 2 && knownDistance > 0 ? dist(points[0], points[1]) / knownDistance : null;
  // The scale in use: the backend's automatic scale prefills the field (PLAN-4 decision 5); the user's width or Calibrate overrides it.
  const chosenMpu = scaleMode === 'calibrate' ? (pixelsPerMeter ? 1 / pixelsPerMeter : null) : drawingWidth > 0 && prepared ? drawingWidth / prepared.widthUnits : null;
  const mapped = !!result?.scale.metresPerUnit && !!chosenMpu && Math.abs(result.scale.metresPerUnit - chosenMpu) <= chosenMpu * 1e-6;
  const mappedHint = mapped && result ? importSummary(result) : 'Reading drawing…';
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
  const wallCount = project.floorPlan.objects.filter((object) => object.kind === 'wall').length;
  const fixtureCount = project.floorPlan.objects.filter((object) => ['shelf', 'gondola', 'fixture', 'table', 'counter'].includes(object.kind)).length;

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
    setZoningFile(null);
    setZonedPlan(null);
    setZoningByHand(false);
    setSkipZoning(false);
    setForm(null);
    setFormNote('');
    setPrepared(null);
    setResult(null);
    setFileName('');
    setPoints([]);
    setError('');
    setPhase('idle');
  };

  const startBlank = (event: MouseEvent<HTMLElement>) => {
    if (!project.isDemo && project.floorPlan.objects.length && !window.confirm('Start a blank project? Your current floor plan will be replaced.')) return;
    // Mutate the store only once the screen is covered, so the preview doesn't visibly blank out mid-transition.
    enterWorkspace(() => {
      const store = useProject.getState();
      store.newBlank();
      store.patchFloorPlan({ source: { type: 'blank', fileName: null, status: 'confirmed', scaleConfirmed: true, notes: ['Blank canvas — add walls and fixtures in Design.'] } });
      goto('editor');
    }, originOf(event.currentTarget));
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
      if (ext === 'docx') { setFormNote(read.error || 'This Word file is not the client form.'); return; }
    }
    const format = formatFor(ext === 'jpeg' ? 'drawing.jpg' : file.name);
    if (format?.support === 'model' || !format || format.support === 'planned') { setFormNote(`${file.name} can't be used as a zoning plan. Use a PDF, PNG, SVG or DXF.`); return; }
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
    if (withModel) for (const f of sorted.slice(1)) await addExtra(f);
  };

  const confirmImport = async (event: MouseEvent<HTMLElement>) => {
    if (!prepared || !draftPlan || !mapped) return;
    const origin = originOf(event.currentTarget);
    if (!project.isDemo && project.floorPlan.objects.length && !window.confirm('Importing this drawing replaces the current layout. Continue?')) return;
    useProject.getState().replaceFloorPlan(draftPlan);

    setPhase('success');
    await wait(reduceMotion ? 40 : 360);
    setPhase('transitioning');
    enterWorkspace(() => goto('editor'), origin);
  };

  const confirmModel = async (event: MouseEvent<HTMLElement>) => {
    if (!model || !modelPlan) return;
    const origin = originOf(event.currentTarget);
    if (!project.isDemo && project.floorPlan.objects.length && !window.confirm('Importing this model replaces the current layout. Continue?')) return;
    const stored = await putModel(model.asset, model.glb);
    const base = zonedPlan ?? modelPlan;
    const plan = stored ? base : { ...base, source: { ...base.source, notes: [...base.source.notes, 'This browser could not store the 3D model, so its real shapes show until you reload; after that, objects use catalogue shapes.'] } };
    useProject.getState().replaceFloorPlan(plan);
    if (form) {
      // The form's notes (rows that matched nothing, a partial visit mix, close matches) show on the Scenario page,
      // as they do when the form is uploaded there.
      const review = applyClientForm(form.read, form.file.name);
      if (review.warnings.length || review.unmatched.length) useProject.getState().setFormNotice({ error: '', review });
    }
    setPhase('success');
    await wait(reduceMotion ? 40 : 360);
    setPhase('transitioning');
    enterWorkspace(() => goto('editor'), origin);
  };

  const dropFile = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (busy) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length) void takeFiles(files);
    else setPhase('idle');
  };

  // Mouse-only 3D tilt for the preview panel; touch and pen skip it so scrolling stays untouched.
  const tiltMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    const style = event.currentTarget.style;
    style.setProperty('--tilt-x', `${((0.5 - py) * 6).toFixed(2)}deg`);
    style.setProperty('--tilt-y', `${((px - 0.5) * 8).toFixed(2)}deg`);
    style.setProperty('--sheen-x', `${(px * 100).toFixed(1)}%`);
    style.setProperty('--sheen-y', `${(py * 100).toFixed(1)}%`);
  };
  const tiltReset = (event: PointerEvent<HTMLDivElement>) => {
    const style = event.currentTarget.style;
    style.setProperty('--tilt-x', '0deg');
    style.setProperty('--tilt-y', '0deg');
  };

  const prompt = phase === 'dragging' ? 'Ooh — drop it right here!' : phase === 'feeding' ? 'Nom nom… taking a look' : phase === 'processing' ? 'Reading drawing…' : phase === 'review' ? (model ? 'Check what was found, then confirm.' : 'Check the scale, then confirm.') : phase === 'success' ? 'Floor plan ready!' : phase === 'transitioning' ? 'Opening Design…' : 'Import your store files';
  const promptHint = phase === 'dragging' ? 'Let go anywhere on the page' : phase === 'idle' || phase === 'error' ? 'Drop the three files here together, or click to browse' : '';

  return (
    <div
      className={cx('landing-screen', phase === 'dragging' && 'landing-is-dragging')}
      onDragOver={(event) => { event.preventDefault(); if (!busy) setPhase('dragging'); }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (!next || !(event.currentTarget as HTMLElement).contains(next as Node)) setPhase((current) => current === 'dragging' ? 'idle' : current);
      }}
      onDrop={dropFile}
    >
      <LandingBackdrop />
      <header className="landing-header studio-header">
        <a className="landing-brand" href="#/import" aria-label="Retail Twin home">
          <span className="landing-brand-mark"><Box size={15} /></span>
          <span>Retail Twin</span>
          <span className="landing-brand-caption">DIGITAL TWIN STUDIO</span>
        </a>
      </header>

      <input ref={fileRef} type="file" hidden accept=".skp,.dae,.glb,.gltf,.obj,.dxf,.svg,.png,.jpg,.jpeg,.pdf,.docx" multiple aria-label="Choose a floor plan" onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; if (files.length) void takeFiles(files); }} />

      <main className="studio-main">
        <motion.section className="studio-copy" aria-label="Retail Twin studio" initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.32, ease: [0.23, 1, 0.32, 1] }}>
          <div className="studio-eyebrow"><span className="studio-eyebrow-dot" /> RETAIL SPACE PLANNING, REIMAGINED</div>
          <h1 className="studio-title">Design the store.<br /><span>See how it works.</span></h1>
          <p className="studio-description">Shape a floor plan, set shopper context, and explore how a retail space could perform before it’s built.</p>

          <div className="studio-actions">
            <button type="button" className="studio-primary" disabled={busy} onClick={useSample}>
              <LayoutTemplate size={16} /> Explore sample <ArrowRight size={15} />
            </button>
            <button type="button" className="studio-secondary" disabled={busy} onClick={startBlank}><FilePlus2 size={15} /> Start with a blank store</button>
          </div>

          <div
            className="studio-upload-strip studio-dropzone"
            data-phase={phase}
            role="group"
            aria-label="Import a floor plan"
            onClick={(event) => { if (!busy && !(event.target as HTMLElement).closest('button')) fileRef.current?.click(); }}
            onDragOver={(event) => { event.preventDefault(); if (!busy) setPhase('dragging'); }}
            onDrop={dropFile}
          >
            <button type="button" className="studio-mascot-button" aria-label="Choose a floor plan file" disabled={busy} onClick={() => fileRef.current?.click()}><Mascot mood={mood} /></button>
            <div className="studio-upload-copy">
              <strong>{prompt}</strong>
              {promptHint && <span>{promptHint}</span>}
              <ol className="studio-file-list" aria-label="Files to upload">
                {IMPORT_FILES.map((item, index) => (
                  <li key={item.name}>
                    <span className="studio-file-step">{index + 1}</span>
                    <b>{item.name}</b>
                    <em>{item.use}</em>
                    <span className="studio-format-chips"><i>{item.formats.join(' · ')}</i></span>
                  </li>
                ))}
              </ol>
              <span className="studio-file-note">A 2D plan alone (DXF, SVG, PNG, JPG or PDF) also works.</span>
            </div>
            <button type="button" className="studio-browse-icon studio-drop-arrow" aria-label="Browse floor plan files" disabled={busy} onClick={() => fileRef.current?.click()}>{phase === 'processing' ? <span className="landing-spinner" /> : <ArrowDownToLine size={17} />}</button>
            {phase === 'feeding' && <motion.div className="landing-file-flight" initial={reduceMotion ? { opacity: 0 } : { x: -45, y: 20, scale: 1, opacity: 0 }} animate={reduceMotion ? { opacity: 0 } : { x: 0, y: 38, scale: 0.2, opacity: [0, 1, 1, 0] }} transition={reduceMotion ? { duration: 0.1 } : { duration: 0.52, ease: [0.23, 1, 0.32, 1] }}><FileUp size={16} /><span>{fileName}</span></motion.div>}
          </div>

          <div className="studio-capabilities">
            <span>01 <b>Shape a space</b></span><i />
            <span>02 <b>Model the context</b></span><i />
            <span>03 <b>Explore outcomes</b></span>
          </div>

          {error && <div className="landing-error" role="alert" aria-live="assertive"><Info size={15} /><div><p>{error}</p><button type="button" className="landing-retry" onClick={() => { clearFile(); fileRef.current?.click(); }}>Choose another file</button></div></div>}
        </motion.section>

        <div
          className="studio-tilt"
          onPointerMove={reduceMotion ? undefined : tiltMove}
          onPointerLeave={reduceMotion ? undefined : tiltReset}
        >
        <div className="studio-tilt-inner">
        <motion.section className="studio-preview soft-panel" aria-label="Interactive store layout preview" initial={reduceMotion ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.38, delay: 0.06, ease: [0.23, 1, 0.32, 1] }}>
          <header className="studio-preview-header">
            <div><span className="studio-preview-kicker">LIVE STORE TWIN</span><strong>{project.floorPlan.name}</strong></div>
            <div className="studio-preview-views" role="group" aria-label="Preview view">
              <button type="button" aria-pressed={previewMode === '2d'} onClick={() => setPreviewMode('2d')}>2D plan</button>
              <button type="button" aria-pressed={previewMode === '3d'} onClick={() => setPreviewMode('3d')}>3D view</button>
            </div>
          </header>
          <div className={cx('studio-preview-viewport', previewMode === '3d' && 'studio-preview-viewport-3d')}>
            {previewMode === '2d' ? <FloorPlanPreview fp={project.floorPlan} cats={project.context.categories} showZones={showZones} showPaths className="studio-floorplan-svg" /> : <Scene3D />}
            <div className="studio-preview-tools">
              <button type="button" className={cx(showZones && 'is-active')} aria-pressed={showZones} onClick={() => setShowZones((active) => !active)}>Category zones</button>
              <span className="studio-preview-live"><i /> Spatial preview</span>
            </div>
          </div>
          <footer className="studio-preview-footer">
            <div className="studio-plan-size"><span>STORE FOOTPRINT</span><strong>{project.floorPlan.widthM.toFixed(0)} <small>×</small> {project.floorPlan.depthM.toFixed(0)} <small>m</small></strong></div>
            <div className="studio-plan-stat"><span>Fixtures</span><strong>{fixtureCount}</strong></div>
            <div className="studio-plan-stat"><span>Wall segments</span><strong>{wallCount}</strong></div>
            <div className="studio-plan-stat"><span>Zones</span><strong>{project.floorPlan.zones.length}</strong></div>
            <button type="button" className="studio-preview-open" aria-label="Open Design workspace" onClick={openWorkspace}><ArrowUpRight size={17} /></button>
          </footer>
        </motion.section>
        <div className="studio-sheen" aria-hidden="true" />
        </div>
        </div>

        {error && <div className="sr-only" role="status" aria-live="polite">{error}</div>}

        {phase === 'review' && model && modelPlan && (
            <motion.section ref={modelReview} className="landing-review soft-panel studio-review" aria-label="Review imported 3D model" initial={reduceMotion ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
              <div className="landing-review-preview soft-inset" data-testid="model-review-preview" style={zonedPlan ? { minHeight: 460 } : undefined}>
                <FloorPlanPreview fp={zonedPlan ?? modelPlan} cats={project.context.categories} paletteZones={!!zonedPlan} />
              </div>
              <div className="landing-review-controls">
                <div className="landing-review-heading"><span><FileUp size={14} /> {model.name}</span><button type="button" aria-label="Discard selected file" onClick={clearFile}><X size={15} /></button></div>
                <p className="landing-scale-hint">
                  {importSummary(model.result)} · {model.result.floorPlan.widthM.toFixed(1)} × {model.result.floorPlan.depthM.toFixed(1)} m · {(model.result.model?.triangles ?? 0).toLocaleString()} triangles
                </p>
                <p className="landing-scale-hint">{model.result.model?.summary} Real 3D shapes are kept; items marked “(check)” were guessed from their size.</p>
                {model.result.warnings.filter((w) => !(zonedPlan && /as the entrance/i.test(w))).map((w) => <p key={w} className="landing-scale-hint"><Info size={12} /> {w}</p>)}{zonedPlan && <p className="landing-scale-hint"><Info size={12} /> Entrances come from the zoning plan; other openings on the shopfront stay closed doors. Check in Design.</p>}
                {zonedPlan && <p className="landing-scale-hint flex-wrap" data-testid="zoning-summary"><SourceChip from={zonedPlan.zones[0]?.from?.name} /> {zonedPlan.zones.length} zones from {zoningFile?.name}{zoningByHand && ' · lined up by hand'}{zoningFit != null && ` · fit error ${zoningFit.toFixed(2)} m`} <span className="whitespace-nowrap"><button type="button" className="underline" onClick={() => { setZonedPlan(null); setZoningByHand(true); }}>Line up by hand</button> · <button type="button" className="underline" onClick={() => { setZonedPlan(null); setZoningFile(null); setZoningByHand(false); setSkipZoning(true); }}>Remove</button></span></p>}
                {zonedPlan && (
                  <ol className="grid w-full grid-cols-2 gap-x-3 gap-y-0.5 text-[11.5px] text-ink-2" aria-label="Zones from the zoning plan" data-testid="zone-key">
                    {zonedPlan.zones.map((z, i) => (
                      <li key={z.id} className="flex min-w-0 items-center gap-1.5">
                        <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9.5px] font-bold text-white" style={{ background: reviewZoneColour(i) }}>{i + 1}</span>
                        <span className="truncate">{z.name}{z.staffOnly ? ' · staff only' : ''}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {zoningFile && !zonedPlan && <ZoningReview auto byHand={zoningByHand} key={`${zoningFile.name}:${zoningByHand}`} plan={modelPlan} file={zoningFile} cats={project.context.categories} onAccept={acceptZoning} onCancel={() => { setZoningFile(null); setZoningByHand(false); }} />}
                {zoningCardVisible({ model: true, plan: !!(zoningFile || zonedPlan), skipped: skipZoning }) && <ZoningOptionalCard onAdd={() => fileRef.current?.click()} onSkip={() => setSkipZoning(true)} />}
                {form && <p className="landing-scale-hint"><SourceChip from={{ kind: 'client-form', file: form.file.name }} /> {form.file.name} fills in the scenario after import <button type="button" className="underline" onClick={() => setForm(null)}>Remove</button></p>}
                {formNote && <p className="landing-scale-hint"><Info size={12} /> {formNote}</p>}
                {zoningFile && !zonedPlan && <p className="landing-scale-hint" data-testid="confirm-blocked"><Info size={12} /> Line the zoning plan up first, or remove it.</p>}
                <button type="button" className="soft-button landing-confirm" disabled={!!zoningFile && !zonedPlan} onClick={(event) => void confirmModel(event)}><CheckCircle2 size={14} /> Confirm &amp; open Design <ArrowRight size={14} /></button>
              </div>
            </motion.section>
        )}
        {phase === 'review' && prepared && (
            <motion.section className="landing-review soft-panel studio-review" aria-label="Review and scale floor plan" initial={reduceMotion ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
              <div className="landing-review-preview soft-inset">
                {scaleMode === 'drawing' && draftPlan ? <FloorPlanPreview fp={draftPlan} cats={project.context.categories} /> : <img
                  src={prepared.dataUrl}
                  alt={`Preview of ${prepared.name}`}
                  onClick={(event) => {
                    if (scaleMode !== 'calibrate') return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    const scale = Math.min(rect.width / prepared.widthPx, rect.height / prepared.heightPx);
                    const offsetX = (rect.width - prepared.widthPx * scale) / 2;
                    const offsetY = (rect.height - prepared.heightPx * scale) / 2;
                    const x = (event.clientX - rect.left - offsetX) / scale;
                    const y = (event.clientY - rect.top - offsetY) / scale;
                    if (x < 0 || y < 0 || x > prepared.widthPx || y > prepared.heightPx) return;
                    setPoints((previous) => previous.length >= 2 ? [{ x, y }] : [...previous, { x, y }]);
                  }}
                  className={cx(scaleMode === 'calibrate' && 'cursor-crosshair')}
                />}
                {scaleMode === 'calibrate' && points.length > 0 && (
                  <svg viewBox={`0 0 ${prepared.widthPx} ${prepared.heightPx}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                    {points.length === 2 && <line x1={points[0].x} y1={points[0].y} x2={points[1].x} y2={points[1].y} />}
                    {points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r={prepared.widthPx / 160} />)}
                  </svg>
                )}
              </div>
              <div className="landing-review-controls">
                <div className="landing-review-heading"><span><FileUp size={14} /> {prepared.name}</span><button type="button" aria-label="Discard selected file" onClick={clearFile}><X size={15} /></button></div>
                <Segmented size="sm" value={scaleMode} onChange={(value) => setScaleMode(value)} options={[{ value: 'drawing', label: 'From drawing' }, { value: 'calibrate', label: 'Calibrate' }]} />
                {scaleMode === 'calibrate' ? (
                  <div className="landing-scale-row">
                    <Field label="Known distance" className="w-36"><NumberInput value={knownDistance} min={0.1} step={0.1} suffix="m" onChange={setKnownDistance} /></Field>
                    <span className="landing-scale-hint">{points.length < 2 ? <><Ruler size={13} /> Select two points ({points.length}/2)</> : `${pixelsPerMeter!.toFixed(1)} px/m · ${mappedHint}`}</span>
                  </div>
                ) : (
                  <div className="landing-scale-row">
                    <Field label="Drawing width" className="w-36"><NumberInput value={drawingWidth} min={0.1} step={0.1} suffix="m" onChange={setDrawingWidth} /></Field>
                    <span className="landing-scale-hint">{chosenMpu ? scaleHint : 'Enter the drawing width or use Calibrate.'}</span>
                  </div>
                )}
                <button type="button" className="soft-button landing-confirm" disabled={!mapped || !draftPlan} onClick={(event) => void confirmImport(event)}><CheckCircle2 size={14} /> Confirm &amp; open Design <ArrowRight size={14} /></button>
              </div>
            </motion.section>
        )}
        <span className="sr-only" role="status" aria-live="polite">{phase === 'processing' ? `Preparing ${fileName}` : phase === 'success' ? 'Floor plan prepared' : ''}</span>
      </main>
    </div>
  );
}
